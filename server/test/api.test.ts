import { afterEach, describe, expect, it, vi } from 'vitest';
import { newId } from '@todont/shared';
import { E, api, json, makeUser, put, rows, syncOps } from './helpers';

afterEach(() => vi.unstubAllGlobals());

describe('REST API', () => {
  it('adds, lists, moves, duplicates and completes tasks by name', async () => {
    const u = await makeUser('ave');
    const recipes = (await json(u, 'POST', '/api/v1/projects', { name: 'recipes', sections: ['mains', 'desserts'] })).id;
    await json(u, 'POST', '/api/v1/projects', { name: 'shopping list' });
    const { ids } = await json(u, 'POST', '/api/v1/tasks', {
      title: 'lasagna', project: 'recipes', section: 'mains', description: 'see the book',
      subtasks: ['450g of mozz', { title: '450g of "meat"', description: 'ideally: seitan' }, '1 onion'],
    });
    const tree = await json(u, 'GET', '/api/v1/projects/recipes');
    expect(tree.id).toBe(recipes);
    expect(tree.sections.map((s: any) => s.name)).toEqual(['mains', 'desserts']);
    expect(tree.sections[0].tasks[0].subtasks.map((s: any) => s.title)).toEqual(['450g of mozz', '450g of "meat"', '1 onion']);

    // The feature the project exists for: copy a recipe into the shopping list.
    const dup = await json(u, 'POST', `/api/v1/tasks/${ids[0]}/duplicate`, { project: 'shopping list' });
    expect(dup.ids).toHaveLength(1);
    let shop = await json(u, 'GET', '/api/v1/projects/shopping%20list');
    expect(shop.tasks[0]).toMatchObject({ title: 'lasagna', description: 'see the book' });
    expect(shop.tasks[0].subtasks).toHaveLength(3);
    const flat = await json(u, 'POST', `/api/v1/tasks/${ids[0]}/duplicate`, { project: 'shopping list', subtasksOnly: true });
    expect(flat.ids).toHaveLength(3);
    shop = await json(u, 'GET', '/api/v1/projects/shopping%20list');
    expect(shop.tasks.map((t: any) => t.title)).toEqual(['lasagna', '450g of mozz', '450g of "meat"', '1 onion']);
    // The recipe is still where it was.
    expect((await json(u, 'GET', '/api/v1/tasks?project=recipes')).tasks).toHaveLength(4);

    await json(u, 'POST', `/api/v1/tasks/${dup.ids[0]}/complete`);
    expect((await json(u, 'GET', '/api/v1/tasks?project=shopping%20list')).tasks).toHaveLength(3);
    await json(u, 'POST', `/api/v1/tasks/${ids[0]}/move`, { project: 'shopping list' });
    expect((await json(u, 'GET', '/api/v1/tasks?project=recipes')).tasks).toHaveLength(0);
    expect((await api(u, 'GET', '/api/v1/projects/nope')).status).toBe(404);
  });

  it('reads Quick Add text and date phrases', async () => {
    const u = await makeUser('ave');
    await syncOps(u, put('settings', u.id, { data: { timezone: 'Europe/Berlin' } }));
    await json(u, 'POST', '/api/v1/projects', { name: 'home' });
    const { ids } = await json(u, 'POST', '/api/v1/tasks', { tasks: [
      { title: 'water plants every 3 days #home @chores p2', quick: true },
      { title: 'dentist', due: '2027-03-04 15:30', priority: 1 },
      'plain',
    ] });
    const a = await json(u, 'GET', `/api/v1/tasks/${ids[0]}`);
    expect(a).toMatchObject({ title: 'water plants', project: 'home', labels: ['chores'], priority: 2, recurring: 'every 3 days' });
    expect(await json(u, 'GET', `/api/v1/tasks/${ids[1]}`)).toMatchObject({ due: '2027-03-04T15:30', priority: 1 });
    expect(await json(u, 'GET', `/api/v1/tasks/${ids[2]}`)).toMatchObject({ title: 'plain', project: 'Inbox' });
    await json(u, 'PATCH', `/api/v1/tasks/${ids[1]}`, { due: '', labels: ['health'] });
    const d = await json(u, 'GET', `/api/v1/tasks/${ids[1]}`);
    expect(d.due).toBeUndefined();
    expect(d.labels).toEqual(['health']);
    expect((await api(u, 'PATCH', `/api/v1/tasks/${ids[1]}`, { due: 'florp' })).status).toBe(422);
    expect((await json(u, 'GET', '/api/v1/tasks?filter=' + encodeURIComponent('p2 & @chores'))).tasks).toHaveLength(1);
    expect((await json(u, 'GET', '/api/v1/tasks?search=dent')).tasks).toHaveLength(1);
    expect((await json(u, 'GET', '/api/v1/labels')).labels.map((l: any) => l.name).sort()).toEqual(['chores', 'health']);
  });
});

describe('sharing', () => {
  it('gives a new member the whole project and takes it away again', async () => {
    const ave = await makeUser('ave');
    const kiwi = await makeUser('kiwi');
    const [p, t] = [newId(), newId()];
    await syncOps(ave, put('projects', p, { name: 'hamburg list' }), put('tasks', t, { projectId: p, title: 'green tea' }));
    await syncOps(kiwi);
    expect((await api(kiwi, 'POST', `/api/projects/${p}/members`, { name: kiwi.name })).status).toBe(404);
    expect((await api(ave, 'POST', `/api/projects/${ave.inboxId}/members`, { name: kiwi.name })).status).toBe(409);
    await json(ave, 'POST', `/api/projects/${p}/members`, { name: kiwi.name });

    const got = await syncOps(kiwi);
    expect(got.changes.projects!.map((x) => x.name)).toEqual(['hamburg list']);
    expect(got.changes.tasks!.map((x) => x.title)).toEqual(['green tea']);
    expect(got.changes.members!.map((m) => m.userId).sort()).toEqual([ave.id, kiwi.id].sort());

    // Both can now edit; each sees the other's changes.
    const t2 = newId();
    await syncOps(kiwi, put('tasks', t2, { projectId: p, title: 'popcorn', assigneeId: ave.id }));
    const seen = await syncOps(ave);
    expect(seen.changes.tasks!.find((x) => x.id === t2)).toMatchObject({ title: 'popcorn', assigneeId: ave.id, createdBy: kiwi.id });
    // Someone outside the project cannot be assigned.
    const stranger = await makeUser('dx');
    const t3 = newId();
    expect((await syncOps(kiwi, put('tasks', t3, { projectId: p, title: 'x', assigneeId: stranger.id }))).changes.tasks![0]!.assigneeId).toBeNull();

    // Only the owner removes others; the owner cannot be removed.
    expect((await api(kiwi, 'DELETE', `/api/projects/${p}/members/${ave.id}`)).status).toBe(409);
    await json(ave, 'DELETE', `/api/projects/${p}/members/${kiwi.id}`);
    const lost = await syncOps(kiwi);
    expect(lost.changes.members!.find((m) => m.userId === kiwi.id)!.deletedAt).toBeTruthy();
    expect((await syncOps(kiwi, put('tasks', t2, { title: 'still mine?' }))).rejected).toHaveLength(1);

    // Added back, the project arrives again in full.
    await json(ave, 'POST', `/api/projects/${p}/members`, { userId: kiwi.id });
    const back = await syncOps(kiwi);
    expect(back.changes.tasks!.length).toBe(3);
    await json(ave, 'POST', `/api/projects/${p}/owner`, { userId: kiwi.id });
    expect((await rows('SELECT ownerId FROM projects WHERE id = ?1', p))[0].ownerId).toBe(kiwi.id);
  });
});

describe('activity and stats', () => {
  it('logs what happens and counts completions', async () => {
    const u = await makeUser('ave');
    const { ids } = await json(u, 'POST', '/api/v1/tasks', { tasks: ['a', 'b'] });
    await json(u, 'POST', `/api/v1/tasks/${ids[0]}/complete`);
    await json(u, 'DELETE', `/api/v1/tasks/${ids[1]}`);
    const act = await json(u, 'GET', `/api/activity?projectId=${u.inboxId}`);
    expect(act.activity.map((a: any) => a.kind)).toEqual(['task.deleted', 'task.completed', 'task.added', 'task.added']);
    expect(act.activity[0].taskDeletedAt).toBeTruthy();
    const stats = await json(u, 'GET', '/api/stats?days=7');
    expect(stats.days).toHaveLength(7);
    expect(stats.days[6].completed).toBe(1);
    // Another user sees none of it.
    const other = await makeUser('kiwi');
    expect((await json(other, 'GET', `/api/activity?projectId=${u.inboxId}`)).activity).toEqual([]);
  });
});

describe('attachments', () => {
  it('stores a file and serves it to project members only', async () => {
    const ave = await makeUser('ave');
    const kiwi = await makeUser('kiwi');
    const p = newId();
    const t = newId();
    await syncOps(ave, put('projects', p, { name: 'shared' }), put('tasks', t, { projectId: p, title: 'x' }));
    const up = await api(ave, 'POST', '/api/files?name=' + encodeURIComponent('plan/../a b.txt'), undefined, {});
    expect(up.status).toBe(411);
    const res = await (await import('cloudflare:workers')).exports as any;
    const upload: Response = await res.default.fetch(
      new Request('https://todont.test/api/files?name=notes.txt', {
        method: 'POST', headers: { Authorization: `Bearer ${ave.token}`, 'Content-Type': 'text/plain', 'Content-Length': '5' }, body: 'hello',
      }),
    );
    const att = (await upload.json()) as any;
    expect(att).toMatchObject({ name: 'notes.txt', size: 5, mime: 'text/plain' });
    expect((await api(kiwi, 'GET', `/api/files/${att.key}`)).status).toBe(404);
    // A comment may only reference the author's own uploads.
    const bad = await syncOps(kiwi, put('comments', newId(), { projectId: kiwi.inboxId, content: '', attachment: att }));
    expect(bad.rejected).toHaveLength(1);
    await syncOps(ave, put('comments', newId(), { taskId: t, content: '', attachment: att }));
    await json(ave, 'POST', `/api/projects/${p}/members`, { userId: kiwi.id });
    const got = await api(kiwi, 'GET', `/api/files/${att.key}`);
    expect(got.status).toBe(200);
    expect(await got.text()).toBe('hello');
    expect(got.headers.get('content-security-policy')).toMatch(/sandbox/);
  });
});

describe('link titles', () => {
  it('replaces a pasted URL with the page title, keeping newer edits', async () => {
    const pages: Record<string, string> = {
      'https://recipes.example/lasagna': '<html><head><title>Easy Homemade Lasagna &amp; More - Spend With Pennies</title></head>',
      'https://recipes.example/og': '<meta property="og:title" content="Cowboy pie recipe | Good Food">',
    };
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
      const url = String(input instanceof Request ? input.url : input);
      calls.push(url);
      const html = pages[url];
      return html
        ? new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8' } })
        : new Response('nope', { status: 404, headers: { 'content-type': 'text/html' } });
    });
    const { unfurlRows } = await import('../src/unfurl');
    const u = await makeUser('ave');
    const [a, b, c] = [newId(), newId(), newId()];
    await syncOps(
      u,
      put('tasks', a, { projectId: u.inboxId, title: 'lasagna', description: 'https://recipes.example/lasagna' }),
      put('tasks', b, { projectId: u.inboxId, title: 'https://recipes.example/og and https://recipes.example/missing' }),
      put('comments', c, { taskId: a, content: 'see https://recipes.example/lasagna.' }),
    );
    const changed = await unfurlRows(E, [['tasks', a], ['tasks', b], ['comments', c]], {});
    expect(changed).toEqual(new Set([u.inboxId]));
    const r = await syncOps(u);
    const byId = Object.fromEntries(r.changes.tasks!.map((t) => [t.id, t]));
    expect(byId[a]!.description).toBe('[Easy Homemade Lasagna & More - Spend With Pennies](https://recipes.example/lasagna)');
    expect(byId[b]!.title).toBe('[Cowboy pie recipe | Good Food](https://recipes.example/og) and https://recipes.example/missing');
    expect(r.changes.comments![0]!.content).toBe('see [Easy Homemade Lasagna & More - Spend With Pennies](https://recipes.example/lasagna).');
    // Titles are cached: the same link in a new task costs no further request.
    const before = calls.length;
    const e = newId();
    await E.DB.prepare("UPDATE tasks SET title = 'https://recipes.example/og' WHERE id = ?1").bind(a).run();
    expect((await unfurlRows(E, [['tasks', a]], {})).size).toBe(1);
    expect(calls.length).toBe(before);
    void e;
    // Switched off in settings: untouched.
    const d = newId();
    await syncOps(u, put('tasks', d, { projectId: u.inboxId, title: 'https://recipes.example/og' }));
    expect((await unfurlRows(E, [['tasks', d]], { unfurl: false })).size).toBe(0);
  });

  it('will not fetch private or odd addresses', async () => {
    const { fetchable, extractTitle } = await import('../src/unfurl');
    for (const bad of ['http://localhost/x', 'http://192.168.1.1/', 'https://router.lan/', 'ftp://x.example/', 'https://[::1]/', 'notaurl', 'https://intranet/']) {
      expect(fetchable(bad)).toBe(false);
    }
    expect(fetchable('https://www.example.com/a?b=c')).toBe(true);
    expect(extractTitle('<title>\n  A &#8211; B &uuml;ber  </title>')).toBe('A – B über');
    expect(extractTitle('<title></title><meta content="Fallback" property="og:title">')).toBe('Fallback');
    expect(extractTitle('<p>no title</p>')).toBeNull();
  });
});
