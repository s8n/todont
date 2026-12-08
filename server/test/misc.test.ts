import { afterEach, describe, expect, it, vi } from 'vitest';
import { newId, todoistExportToChanges, zonedToUtc } from '@todont/shared';
import { E, api, json, makeUser, put, rows, syncOps } from './helpers';
import { encryptPush, getVapid } from '../src/webpush';
import { b64url, fromB64url } from '../src/db';
import { runReminders } from '../src/reminders';
import * as workers from 'cloudflare:workers';
import { calendarFeed, rrule } from '../src/ics';
import { cleanUp, writeBackup } from '../src/housekeeping';
import { tokenFromAddress } from '../src/email';

afterEach(() => vi.unstubAllGlobals());

const enc = new TextEncoder();
function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}
async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, len: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, len * 8));
}

/** A push receiver, as a browser or UnifiedPush app would be (RFC 8291). */
async function makeReceiver() {
  const pair = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair;
  const pub = new Uint8Array((await crypto.subtle.exportKey('raw', pair.publicKey)) as ArrayBuffer);
  const auth = crypto.getRandomValues(new Uint8Array(16));
  return {
    target: { endpoint: 'https://push.example/abc', p256dh: b64url(pub), auth: b64url(auth) },
    async decrypt(body: Uint8Array): Promise<string> {
      const salt = body.slice(0, 16);
      const idLen = body[20]!;
      const asPub = body.slice(21, 21 + idLen);
      const cipher = body.slice(21 + idLen);
      const asKey = await crypto.subtle.importKey('raw', asPub, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
      const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: asKey } as any, pair.privateKey, 256));
      const ikm = await hkdf(auth, shared, concat(enc.encode('WebPush: info\0'), pub, asPub), 32);
      const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
      const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
      const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['decrypt']);
      const plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, key, cipher));
      return new TextDecoder().decode(plain.slice(0, plain.lastIndexOf(2)));
    },
  };
}

describe('push', () => {
  it('encrypts so that the subscriber can read it', async () => {
    const r = await makeReceiver();
    const body = await encryptPush(r.target, enc.encode('{"hello":"wörld"}'));
    expect(new DataView(body.buffer).getUint32(16)).toBe(4096);
    expect(await r.decrypt(body)).toBe('{"hello":"wörld"}');
  });

  it('sends due reminders once, signed with VAPID, and prunes dead subscriptions', async () => {
    const u = await makeUser('ave');
    const r = await makeReceiver();
    const sent: { url: string; headers: Headers; body: Uint8Array }[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      sent.push({ url, headers: new Headers(init.headers), body: new Uint8Array(init.body as ArrayBuffer) });
      return new Response(null, { status: url.includes('gone') ? 410 : 201 });
    });
    await json(u, 'POST', '/api/push', { kind: 'unifiedpush', ...r.target });
    await json(u, 'POST', '/api/push', { kind: 'webpush', ...r.target, endpoint: 'https://push.example/gone' });
    expect((await api(u, 'POST', '/api/push', { endpoint: 'http://insecure.example', p256dh: 'x', auth: 'y' })).status).toBe(400);

    const now = zonedToUtc('2027-02-01', '14:30', 'Europe/Berlin');
    const [t, rem, timed] = [newId(), newId(), newId()];
    await syncOps(
      u,
      put('settings', u.id, { data: { timezone: 'Europe/Berlin' } }),
      put('tasks', t, { projectId: u.inboxId, title: '[dentist](https://example.com)', dueDate: '2027-02-01', dueTime: '15:00' }),
      put('reminders', rem, { taskId: t, kind: 'before', minutesBefore: 30 }),
      // No reminder row: the automatic reminder fires when it is due.
      put('tasks', timed, { projectId: u.inboxId, title: 'call mum', dueDate: '2027-02-01', dueTime: '14:30' }),
    );
    await E.DB.prepare("INSERT INTO meta (key, value) VALUES ('reminderTick', ?1) ON CONFLICT (key) DO UPDATE SET value = excluded.value").bind(now - 60_000).run();
    const out = await runReminders(E, now);
    expect(out.sent).toBe(2);
    const messages = await Promise.all(sent.filter((s) => !s.url.includes('gone')).map((s) => r.decrypt(s.body).then((x) => JSON.parse(x))));
    expect(messages.map((m) => m.title).sort()).toEqual(['call mum', 'dentist']);
    expect(messages.find((m) => m.title === 'dentist')).toMatchObject({ type: 'reminder', taskId: t, body: 'Due today 15:00' });
    const h = sent[0]!.headers;
    expect(h.get('content-encoding')).toBe('aes128gcm');
    expect(h.get('authorization')).toMatch(/^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=[\w-]+$/);
    const jwt = h.get('authorization')!.split('t=')[1]!.split(',')[0]!;
    expect(JSON.parse(new TextDecoder().decode(fromB64url(jwt.split('.')[1]!))).aud).toBe('https://push.example');
    expect(h.get('authorization')).toContain((await getVapid(E)).publicKey);
    expect(await rows('SELECT endpoint FROM push_endpoints WHERE userId = ?1', u.id)).toEqual([{ endpoint: r.target.endpoint }]);

    // The next tick has nothing to send, and the client sees the reminder as fired.
    sent.length = 0;
    expect((await runReminders(E, now + 60_000)).sent).toBe(0);
    expect((await syncOps(u)).changes.reminders![0]!.firedAt).toBe(now);
    // Completed tasks do not remind.
    const later = newId();
    await syncOps(u, put('tasks', later, { projectId: u.inboxId, title: 'done already', dueDate: '2027-02-01', dueTime: '14:40', completedAt: 5 }));
    expect((await runReminders(E, now + 10 * 60_000)).sent).toBe(0);
  });
});

describe('Todoist export import', () => {
  it('imports a converted export through the ordinary import', async () => {
    const u = await makeUser('ave');
    const header = 'TYPE,CONTENT,DESCRIPTION,ICON,IS_COLLAPSED,PRIORITY,INDENT,AUTHOR,RESPONSIBLE,DATE,DATE_LANG,TIMEZONE,DURATION,DURATION_UNIT,DEADLINE,DEADLINE_LANG,REMINDER_TYPE,REMINDER_OFFSET,REMINDER_DATE,REMINDER_DATE_LANG';
    const { data } = todoistExportToChanges(
      [
        { name: 'recipes [6Vxf].csv', text: `${header}\nmeta,view_style=list,,,,,,,,,,,,,,,,,,\ntask,lasagna,[Easy Lasagna](https://x.example),,,4,1,ave (1),,,,,,,,,,,,\ntask,450g of mozz,,,,4,2,ave (1),,,,,,,,,,,,\n` },
        { name: 'Inbox [6HQ2].csv', text: `${header}\ntask,call mum @family,,,,1,1,ave (1),,,,,,,,,,,,\n` },
      ],
      '2026-12-08',
    );
    const res = await json(u, 'POST', '/api/import', { format: 'todont-export', version: 1, data });
    expect(res.imported).toMatchObject({ projects: 1, tasks: 3 });
    const recipes = await json(u, 'GET', '/api/v1/projects/recipes');
    expect(recipes.tasks[0]).toMatchObject({ title: 'lasagna', description: '[Easy Lasagna](https://x.example)' });
    expect(recipes.tasks[0].subtasks[0].title).toBe('450g of mozz');
    // The export's Inbox lands in the account's own inbox.
    expect((await json(u, 'GET', '/api/v1/projects/inbox')).tasks[0]).toMatchObject({ title: 'call mum', labels: ['family'], priority: 1 });
    expect((await api(u, 'POST', '/api/import/todoist', { token: 'x' })).status).toBe(404);
  });
});

describe('event notifications', () => {
  it('tells the right people, by their own choices', async () => {
    const ave = await makeUser('ave');
    const kiwi = await makeUser('kiwi');
    const dx = await makeUser('dx');
    const sent: { to: string; msg: any }[] = [];
    const receivers = new Map<string, Awaited<ReturnType<typeof makeReceiver>>>();
    for (const u of [ave, kiwi, dx]) {
      const r = await makeReceiver();
      r.target.endpoint = `https://push.example/${u.id}`;
      receivers.set(r.target.endpoint, r);
      await json(u, 'POST', '/api/push', { kind: 'webpush', ...r.target });
    }
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      const r = receivers.get(url)!;
      sent.push({ to: url.split('/').pop()!, msg: JSON.parse(await r.decrypt(new Uint8Array(init.body as ArrayBuffer))) });
      return new Response(null, { status: 201 });
    });
    const titlesFor = (u: { id: string }) => sent.filter((x) => x.to === u.id).map((x) => x.msg.title);
    const { notifyEvents } = await import('../src/notify');
    const { applyOps } = await import('../src/sync/engine');
    const act = async (u: typeof ave, ...ops: any[]) => {
      const r = await applyOps(E, u.id, ops.map((op, i) => ({ mid: i + 1, op })));
      expect(r.rejected).toEqual([]);
      return notifyEvents(E, u.id, r.activity);
    };

    const [p, t] = [newId(), newId()];
    await act(ave, put('projects', p, { name: 'hamburg list' }));
    for (const u of [kiwi, dx]) await json(ave, 'POST', `/api/projects/${p}/members`, { userId: u.id });
    // Being added is itself announced, in the background.
    await new Promise((r) => setTimeout(r, 50));
    expect(titlesFor(dx)).toContain(`${ave.name} added you to hamburg list`);
    sent.length = 0;

    // Assigning tells the assignee, not the bystander, and never the actor.
    await act(ave, put('tasks', t, { projectId: p, title: 'green tea', assigneeId: kiwi.id }));
    expect(titlesFor(kiwi)).toEqual([`${ave.name} assigned you "green tea"`]);
    expect(titlesFor(dx)).toEqual([]);
    expect(titlesFor(ave)).toEqual([]);
    expect(sent[0]!.msg).toMatchObject({ type: 'event', event: 'task.assigned', taskId: t, projectId: p, body: 'hamburg list' });

    // Completing tells the creator; a comment tells creator and assignee.
    sent.length = 0;
    await act(kiwi, { op: 'complete', table: 'tasks', id: t, at: 5, today: '2026-12-08' });
    expect(titlesFor(ave)).toEqual([`${kiwi.name} completed "green tea"`]);
    expect(titlesFor(dx)).toEqual([]);
    sent.length = 0;
    await act(dx, put('comments', newId(), { taskId: t, content: 'which brand?' }));
    expect(titlesFor(ave)).toEqual([`${dx.name} commented on "green tea"`]);
    expect(titlesFor(kiwi)).toEqual([`${dx.name} commented on "green tea"`]);

    // Switching a kind off in settings stops it; the per-project switch adds task-added notices.
    sent.length = 0;
    await act(ave, put('settings', ave.id, { data: { notify: { comments: false } } }));
    await act(dx, put('members', `${p}:${dx.id}`, { notifyAdded: true }));
    await act(kiwi, put('comments', newId(), { taskId: t, content: 'the usual' }), put('tasks', newId(), { projectId: p, title: 'popcorn' }));
    expect(titlesFor(ave)).toEqual([]);
    expect(titlesFor(dx)).toEqual([`${kiwi.name} commented on "green tea"`, `${kiwi.name} added "popcorn"`]);

    // Membership changes reach the person concerned and the others.
    sent.length = 0;
    await json(ave, 'DELETE', `/api/projects/${p}/members/${dx.id}`);
    await new Promise((r) => setTimeout(r, 50));
    expect(titlesFor(dx)).toEqual([`${ave.name} removed you from hamburg list`]);
    expect(titlesFor(kiwi)).toEqual([`${ave.name} removed ${dx.name} from hamburg list`]);
  });
});

describe('account pictures', () => {
  it('stores a small picture and shows it to other accounts', async () => {
    const ave = await makeUser('ave');
    const kiwi = await makeUser('kiwi');
    const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));
    const send = (body: BodyInit, type: string) =>
      (workers.exports as any).default.fetch(new Request('https://todont.test/api/me/avatar', { method: 'PUT', headers: { Authorization: `Bearer ${ave.token}`, 'Content-Type': type }, body }));
    expect((await send('<svg/>', 'image/svg+xml')).status).toBe(415);
    expect((await send(new Uint8Array(300_000), 'image/png')).status).toBe(413);
    const ok = await send(png, 'image/png');
    expect(ok.status).toBe(200);
    const { avatarAt } = (await ok.json()) as { avatarAt: number };
    const seen = await syncOps(kiwi);
    expect(seen.changes.users!.find((u) => u.id === ave.id)!.avatarAt).toBe(avatarAt);
    const got = await api(kiwi, 'GET', `/api/users/${ave.id}/avatar?v=${avatarAt}`);
    expect(got.headers.get('content-type')).toBe('image/png');
    expect(new Uint8Array(await got.arrayBuffer())).toEqual(png);
    expect((await api(null, 'GET', `/api/users/${ave.id}/avatar`)).status).toBe(401);
    await json(ave, 'DELETE', '/api/me/avatar');
    expect((await api(kiwi, 'GET', `/api/users/${ave.id}/avatar`)).status).toBe(404);
    expect((await syncOps(kiwi)).changes.users!.find((u) => u.id === ave.id)!.avatarAt).toBeNull();
  });
});

describe('export and import', () => {
  it('round-trips an account into another one', async () => {
    const a = await makeUser('ave');
    const { id } = await json(a, 'POST', '/api/v1/projects', { name: 'game backlog', color: 'grape', sections: ['pc'] });
    await json(a, 'POST', '/api/v1/tasks', { tasks: [
      { title: 'outer wilds', project: 'game backlog', section: 'pc', labels: ['cozy'], due: 'every sat', subtasks: ['dlc'] },
      { title: 'inbox thing' },
    ] });
    await syncOps(a, put('filters', newId(), { name: 'cozy', query: '@cozy' }), put('labels', newId(), { name: 'cozy', color: 'teal' }));
    const file = await json(a, 'GET', '/api/export');
    expect(file).toMatchObject({ format: 'todont-export', version: 1 });
    expect(file.data.projects.some((p: any) => p.id === id)).toBe(true);

    const b = await makeUser('kiwi');
    expect((await api(b, 'POST', '/api/import', { format: 'something else' })).status).toBe(422);
    const res = await json(b, 'POST', '/api/import', file);
    expect(res.imported).toEqual({ projects: 1, sections: 1, tasks: 3, labels: 1, filters: 1, comments: 0 });
    const tree = await json(b, 'GET', '/api/v1/projects/game%20backlog');
    expect(tree.id).not.toBe(id);
    expect(tree.sections[0].tasks[0]).toMatchObject({ title: 'outer wilds', labels: ['cozy'], recurring: 'every sat' });
    expect(tree.sections[0].tasks[0].subtasks[0].title).toBe('dlc');
    expect((await json(b, 'GET', '/api/v1/projects/inbox')).tasks[0].title).toBe('inbox thing');
    // One project on its own works as a template: sections and open tasks, nothing else.
    const tpl = await json(a, 'GET', `/api/export?project=${id}`);
    expect(tpl.data.projects).toHaveLength(1);
    expect(tpl.data.tasks.map((t: any) => t.title).sort()).toEqual(['dlc', 'outer wilds']);
    expect(tpl.data.labels).toBeUndefined();
    expect((await json(b, 'POST', '/api/import', tpl)).imported).toMatchObject({ projects: 1, sections: 1, tasks: 2 });
    expect((await api(b, 'GET', `/api/export?project=${id}`)).status).toBe(404);
    // The original account is untouched by the import.
    expect((await json(a, 'GET', '/api/v1/projects')).projects).toHaveLength(2);
  });
});

describe('calendar feed', () => {
  it('serves dated tasks to whoever has the secret link', async () => {
    const u = await makeUser('ave');
    await json(u, 'POST', '/api/v1/tasks', { tasks: [
      { title: '[dentist](https://x.example), bring; card', due: '2027-03-04 15:30', durationMin: 45 },
      { title: 'water plants', due: 'every mon, thu' },
      { title: 'no date' },
    ] });
    const web = await (await import('../src/auth/session')).createSession(E, u.id, 'web');
    const feed = await api(null, 'POST', '/api/calendar-feed', {}, { Cookie: `__Host-todont_session=${web.token}`, Origin: 'https://todont.test' });
    const { path } = (await feed.json()) as any;
    const res = await api(null, 'GET', path);
    expect(res.headers.get('content-type')).toContain('text/calendar');
    const ics = await res.text();
    expect(ics).toContain(String.raw`SUMMARY:dentist\, bring\; card`);
    expect(ics).toContain('DTSTART:20270304T153000');
    expect(ics).toContain('DTEND:20270304T161500');
    expect(ics).toContain('RRULE:FREQ=WEEKLY;BYDAY=MO,TH');
    expect(ics).not.toContain('no date');
    expect(ics.split('BEGIN:VEVENT').length - 1).toBe(2);
    expect((await calendarFeed(E, 'wrong')).status).toBe(404);
    // The feed token opens the feed and nothing else.
    const token = path.slice('/cal/'.length, -'.ics'.length);
    expect((await api(null, 'GET', '/api/me', undefined, { Authorization: `Bearer ${token}` })).status).toBe(401);
    expect(rrule({ freq: 'month', interval: 2, monthDay: -1, text: '' })).toBe('FREQ=MONTHLY;INTERVAL=2;BYMONTHDAY=-1');
    expect(rrule({ freq: 'day', interval: 1, fromCompletion: true, text: '' })).toBeNull();
  });
});

describe('housekeeping', () => {
  it('purges old tombstones and makes stale clients start over', async () => {
    const u = await makeUser('ave');
    const [keep, gone] = [newId(), newId()];
    await syncOps(u, put('tasks', keep, { projectId: u.inboxId, title: 'keep' }), put('tasks', gone, { projectId: u.inboxId, title: 'gone' }));
    const before = u.since;
    await syncOps(u, { op: 'del', table: 'tasks', id: gone });
    await E.DB.prepare('UPDATE tasks SET deletedAt = 1000 WHERE id = ?1').bind(gone).run();
    await cleanUp(E);
    expect(await rows('SELECT id FROM tasks WHERE id = ?1', gone)).toEqual([]);
    expect(await rows('SELECT id FROM tasks WHERE id = ?1', keep)).toHaveLength(1);
    // A client that never heard of the deletion is told to reset; an up-to-date one is not.
    expect((await syncOps(u)).reset).toBe(false);
    u.since = before;
    const r = await syncOps(u);
    expect(r.reset).toBe(true);
    expect(r.changes.tasks!.map((t) => t.title)).toEqual(['keep']);
    await E.DB.prepare("UPDATE meta SET value = 0 WHERE key = 'floor'").run();
  });

  it('writes a restorable backup to R2', async () => {
    const admin = await makeUser('root', true);
    await json(admin, 'POST', '/api/v1/tasks', { title: 'in the backup' });
    const key = await writeBackup(E);
    const obj = await E.FILES!.get(key!);
    const text = await new Response(obj!.body!.pipeThrough(new DecompressionStream('gzip'))).text();
    const dump = JSON.parse(text);
    expect(dump.format).toBe('todont-backup');
    expect(dump.tables.tasks.some((t: any) => t.title === 'in the backup')).toBe(true);
    expect(dump.tables.users.length).toBeGreaterThan(0);
    // Challenges and one-time codes are not worth keeping.
    expect(dump.tables.challenges).toBeUndefined();
    const web = await (await import('../src/auth/session')).createSession(E, admin.id, 'web');
    const list = await api(null, 'GET', '/api/admin/backups', undefined, { Cookie: `__Host-todont_session=${web.token}` });
    expect(((await list.json()) as any).backups.length).toBeGreaterThan(0);
    expect((await api(await makeUser('pleb'), 'GET', '/api/admin/backups')).status).toBe(403);
  });
});

describe('email to task', () => {
  it('reads the token out of the address', () => {
    const t = 'tdm_' + 'a'.repeat(24);
    expect(tokenFromAddress(`add+${t}@todo.example`)).toBe(t);
    expect(tokenFromAddress(`${t}@todo.example`)).toBe(t);
    expect(tokenFromAddress('add+nope@todo.example')).toBeNull();
    expect(tokenFromAddress('someone@todo.example')).toBeNull();
  });
});
