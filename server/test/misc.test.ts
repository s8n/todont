import { afterEach, describe, expect, it, vi } from 'vitest';
import { newId, zonedToUtc } from '@todont/shared';
import { E, api, json, makeUser, put, rows, syncOps } from './helpers';
import { encryptPush, getVapid } from '../src/webpush';
import { b64url, fromB64url } from '../src/db';
import { runReminders } from '../src/reminders';
import { convertDue, todoistToChanges } from '../src/api/transfer';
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

describe('Todoist import', () => {
  it('converts due dates', () => {
    expect(convertDue(null)).toEqual({ dueDate: null, dueTime: null, recurrence: null });
    expect(convertDue({ date: '2026-12-24' })).toEqual({ dueDate: '2026-12-24', dueTime: null, recurrence: null });
    expect(convertDue({ date: '2026-12-24T17:30:00.000000' })).toMatchObject({ dueDate: '2026-12-24', dueTime: '17:30' });
    expect(convertDue({ date: '2026-12-24T16:30:00.000000Z', timezone: 'Europe/Berlin' })).toMatchObject({ dueDate: '2026-12-24', dueTime: '17:30' });
    expect(convertDue({ date: '2026-12-07', string: 'every mon', is_recurring: true }).recurrence).toMatchObject({ freq: 'week', weekdays: [0] });
    expect(convertDue({ date: '2026-12-07', string: 'jeden Montag', is_recurring: true }).recurrence).toBeNull();
  });

  it('imports an account through the API', async () => {
    const u = await makeUser('ave');
    const sync = {
      projects: [
        { id: 'P0', name: 'Inbox', inbox_project: true, color: 'grey', child_order: 0 },
        { id: 'P1', name: 'recipes', color: 'berry_red', view_style: 'list', child_order: 2, is_favorite: true },
        { id: 'P2', name: 'why 2025', color: 'mint_green', view_style: 'board', child_order: 1 },
        { id: 'P3', name: 'gone', is_deleted: true },
      ],
      sections: [{ id: 'S1', project_id: 'P2', name: 'things to pack', section_order: 1 }, { id: 'S2', project_id: 'P2', name: 'old', is_archived: true }],
      items: [
        { id: 'T1', project_id: 'P1', content: 'lasagna', description: '[Easy Lasagna](https://x.example)', priority: 4, child_order: 1, labels: ['food'], added_at: '2025-01-02T03:04:05Z' },
        { id: 'T2', project_id: 'P1', parent_id: 'T1', content: '450g of mozz', priority: 1, child_order: 1 },
        { id: 'T3', project_id: 'P2', section_id: 'S1', content: 'clothes pegs', priority: 1, child_order: 1 },
        { id: 'T4', project_id: 'P0', content: 'water plants', priority: 2, child_order: 1, due: { date: '2026-12-10', string: 'every 3 days', is_recurring: true } },
        { id: 'T5', project_id: 'P0', content: 'odd one', priority: 1, child_order: 2, due: { date: '2026-12-10', string: 'every 2nd workday', is_recurring: true }, duration: { amount: 45, unit: 'minute' }, deadline: { date: '2026-12-31' } },
        { id: 'T6', project_id: 'P0', content: 'deleted', is_deleted: true },
      ],
      labels: [{ id: 'L1', name: 'food', color: 'orange', item_order: 1 }],
      filters: [{ id: 'F1', name: 'urgent', query: 'p1 & today', color: 'red', item_order: 1 }],
      notes: [{ id: 'N1', item_id: 'T1', content: 'tasty', posted_at: '2025-02-03T04:05:06Z' }, { id: 'N2', item_id: 'T3', content: '', file_attachment: { file_name: 'list.pdf', file_url: 'https://files.example/list.pdf' } }],
      project_notes: [{ id: 'N3', project_id: 'P2', content: 'tickets booked' }],
    };
    const completed = { items: [{ id: 'T9', project_id: 'P1', content: 'cowboy pie', priority: 1, checked: true, completed_at: '2026-11-01T10:00:00Z' }], next_cursor: null };
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      calls.push(`${init?.method ?? 'GET'} ${url.split('?')[0]}`);
      if (new Headers(init?.headers).get('authorization') !== 'Bearer good') return new Response('no', { status: 401 });
      if (url.endsWith('/sync')) return Response.json(sync);
      // Only the newest window has anything in it.
      return Response.json(calls.filter((c) => c.includes('completed')).length === 1 ? completed : { items: [] });
    });
    expect((await api(u, 'POST', '/api/import/todoist', { token: 'bad' })).status).toBe(422);
    const res = await json(u, 'POST', '/api/import/todoist', { token: 'good', completedMonths: 6 });
    expect(res).toEqual({
      imported: { projects: 2, sections: 1, tasks: 6, labels: 1, filters: 1, comments: 3 },
      completedHistoryComplete: true,
      unreadRecurrences: 1,
    });
    expect(calls.filter((c) => c.includes('completed'))).toHaveLength(2);

    const names = (await json(u, 'GET', '/api/v1/projects')).projects.map((p: any) => [p.name, p.view, !!p.favorite]);
    expect(names).toEqual([['Inbox', 'list', false], ['why 2025', 'board', false], ['recipes', 'list', true]]);
    const recipes = await json(u, 'GET', '/api/v1/projects/recipes?completed=1');
    const lasagna = recipes.tasks.find((t: any) => t.title === 'lasagna');
    // Todoist's priority 4 is our p1.
    expect(lasagna).toMatchObject({ priority: 1, labels: ['food'], description: '[Easy Lasagna](https://x.example)', comments: 1 });
    expect(lasagna.subtasks[0]).toMatchObject({ title: '450g of mozz', priority: 4 });
    expect(recipes.tasks.find((t: any) => t.title === 'cowboy pie').completed).toBe(true);
    const camp = await json(u, 'GET', '/api/v1/projects/why%202025');
    expect(camp.sections).toHaveLength(1);
    expect(camp.sections[0].tasks[0].title).toBe('clothes pegs');
    const inbox = await json(u, 'GET', '/api/v1/projects/inbox');
    expect(inbox.tasks.map((t: any) => [t.title, t.recurring ?? null, t.durationMin ?? null, t.deadline ?? null])).toEqual([
      ['water plants', 'every 3 days', null, null],
      ['odd one (every 2nd workday)', null, 45, '2026-12-31'],
    ]);
    const stored = await rows<{ content: string }>("SELECT content FROM comments WHERE content LIKE '%list.pdf%'");
    expect(stored[0]!.content).toBe('[list.pdf](https://files.example/list.pdf)');
    void todoistToChanges;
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
    const feed = await api(null, 'POST', '/api/calendar-feed', {}, { Cookie: `todont_session=${web.token}`, Origin: 'https://todont.test' });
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
    const list = await api(null, 'GET', '/api/admin/backups', undefined, { Cookie: `todont_session=${web.token}` });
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
