import { describe, expect, it } from 'vitest';
import { duplicateOps, childrenIndex, memberId, newId, type Task } from '@todont/shared';
import { E, api, del, json, makeUser, put, rows, syncOps } from './helpers';

describe('sync', () => {
  it('gives a new user their inbox', async () => {
    const u = await makeUser('ave');
    const r = await syncOps(u);
    expect(r.reset).toBe(false);
    expect(r.changes.projects).toHaveLength(1);
    expect(r.changes.projects![0]).toMatchObject({ name: 'Inbox', isInbox: true, ownerId: u.id });
    expect(r.changes.members![0]).toMatchObject({ userId: u.id, role: 'owner' });
    expect(r.changes.users!.some((x) => x.id === u.id)).toBe(true);
    expect((await syncOps(u)).changes).toEqual({});
  });

  it('refuses requests without a session', async () => {
    expect((await api(null, 'POST', '/api/sync', { clientId: 'x', since: 0, ops: [] })).status).toBe(401);
  });

  it('creates projects, sections, tasks and subtasks', async () => {
    const u = await makeUser('ave');
    await syncOps(u);
    const [p, s, t, sub] = [newId(), newId(), newId(), newId()];
    const r = await syncOps(
      u,
      put('projects', p, { name: 'recipes', color: 'red' }),
      put('sections', s, { projectId: p, name: 'mains', sortOrder: 1 }),
      put('tasks', t, { projectId: p, sectionId: s, title: 'lasagna', sortOrder: 1, labels: ['food', 'food', ' x '] }),
      put('tasks', sub, { projectId: p, parentId: t, title: '450g of mozz', sortOrder: 1 }),
    );
    expect(r.rejected).toEqual([]);
    expect(r.lastMid).toBe(4);
    expect(r.changes.projects![0]).toMatchObject({ id: p, name: 'recipes', ownerId: u.id, isInbox: false, view: 'list' });
    expect(r.changes.members![0]).toMatchObject({ id: memberId(p, u.id), role: 'owner' });
    const tasks = Object.fromEntries(r.changes.tasks!.map((x) => [x.id, x]));
    expect(tasks[t]).toMatchObject({ title: 'lasagna', sectionId: s, labels: ['food', 'x'], priority: 4, createdBy: u.id });
    // A subtask takes its parent's section.
    expect(tasks[sub]).toMatchObject({ parentId: t, sectionId: s, completedAt: null });
    // Every row written by one push carries the same seq.
    expect(new Set(r.changes.tasks!.map((x) => x.seq)).size).toBe(1);
  });

  it('keeps a section\'s own show-completed switch', async () => {
    const u = await makeUser('ave');
    await syncOps(u);
    const [p, s] = [newId(), newId()];
    let r = await syncOps(u, put('projects', p, { name: 'shop' }), put('sections', s, { projectId: p, name: 'dairy' }));
    expect(r.changes.sections![0]).toMatchObject({ id: s, showCompleted: false });
    r = await syncOps(u, put('sections', s, { showCompleted: true }));
    expect(r.rejected).toEqual([]);
    expect(r.changes.sections![0]).toMatchObject({ id: s, name: 'dairy', showCompleted: true });
  });

  it('keeps whether a section hides its checkboxes', async () => {
    const u = await makeUser('ave');
    await syncOps(u);
    const [p, s] = [newId(), newId()];
    let r = await syncOps(u, put('projects', p, { name: 'ideas' }), put('sections', s, { projectId: p, name: 'notes' }));
    expect(r.changes.sections![0]).toMatchObject({ id: s, hideChecks: false });
    r = await syncOps(u, put('sections', s, { hideChecks: true }));
    expect(r.rejected).toEqual([]);
    expect(r.changes.sections![0]).toMatchObject({ id: s, name: 'notes', showCompleted: false, hideChecks: true });
  });

  it('applies a retried push only once', async () => {
    const u = await makeUser('ave');
    const t = newId();
    const body = { clientId: u.clientId, since: 0, ops: [{ mid: 1, op: put('tasks', t, { projectId: u.inboxId, title: 'once' }) }] };
    const a = await json(u, 'POST', '/api/sync', body);
    await json(u, 'POST', '/api/sync', { ...body, ops: [{ mid: 1, op: put('tasks', t, { projectId: u.inboxId, title: 'twice' }) }] });
    const b = await json(u, 'POST', '/api/sync', { ...body, since: a.seq });
    expect(b.lastMid).toBe(1);
    expect(b.changes).toEqual({});
    expect(await rows('SELECT title FROM tasks WHERE id = ?1', t)).toEqual([{ title: 'once' }]);
  });

  it('rejects bad ops without stopping the rest', async () => {
    const u = await makeUser('ave');
    const other = await makeUser('sam');
    const [a, b] = [newId(), newId()];
    const r = await syncOps(
      u,
      put('tasks', a, { projectId: other.inboxId, title: 'sneaky' }),
      put('tasks', newId(), { projectId: u.inboxId, title: '   ' }),
      put('tasks', newId(), { projectId: u.inboxId, title: 5 as any }),
      put('tasks', b, { projectId: u.inboxId, title: 'fine', dueDate: '2026-12-08', dueTime: '17:00' }),
      del('projects', u.inboxId),
    );
    expect(r.rejected.map((x) => x.mid)).toEqual([1, 2, 3, 5]);
    expect(r.rejected[0]!.error).toMatch(/No such project/);
    expect(r.changes.tasks).toHaveLength(1);
    expect(r.changes.tasks![0]).toMatchObject({ id: b, dueTime: '17:00' });
  });

  it('completes and deletes subtasks with their parent, and restores them', async () => {
    const u = await makeUser('ave');
    const [t, s1, s2, s3] = [newId(), newId(), newId(), newId()];
    await syncOps(
      u,
      put('tasks', t, { projectId: u.inboxId, title: 'parent' }),
      put('tasks', s1, { projectId: u.inboxId, parentId: t, title: 'a' }),
      put('tasks', s2, { projectId: u.inboxId, parentId: s1, title: 'b' }),
      put('tasks', s3, { projectId: u.inboxId, parentId: t, title: 'c' }),
    );
    await syncOps(u, del('tasks', s3));
    let r = await syncOps(u, { op: 'complete', table: 'tasks', id: t, at: 1234, today: '2026-12-08' });
    expect(r.changes.tasks!.map((x) => [x.title, x.completedAt, x.completedBy]).sort()).toEqual([
      ['a', 1234, u.id], ['b', 1234, u.id], ['parent', 1234, u.id],
    ]);
    r = await syncOps(u, del('tasks', t));
    expect(r.changes.tasks!.filter((x) => x.deletedAt).length).toBe(3);
    r = await syncOps(u, { op: 'restore', table: 'tasks', id: t });
    // c was deleted on its own earlier and stays deleted.
    expect(r.changes.tasks!.map((x) => x.title).sort()).toEqual(['a', 'b', 'parent']);
    expect(r.changes.tasks!.every((x) => !x.deletedAt)).toBe(true);
    const acts = await rows<{ kind: string }>('SELECT kind FROM activity WHERE taskId = ?1 ORDER BY id', t);
    expect(acts.map((a) => a.kind)).toEqual(['task.added', 'task.completed', 'task.deleted', 'task.restored']);
  });

  it('moves a recurring task on instead of completing it', async () => {
    const u = await makeUser('ave');
    const [t, s] = [newId(), newId()];
    await syncOps(
      u,
      put('tasks', t, { projectId: u.inboxId, title: 'water plants', dueDate: '2026-12-01', recurrence: { freq: 'day', interval: 3, text: 'every 3 days' } }),
      put('tasks', s, { projectId: u.inboxId, parentId: t, title: 'balcony', completedAt: 5 }),
    );
    const r = await syncOps(u, { op: 'complete', table: 'tasks', id: t, at: 99, today: '2026-12-08' });
    const byId = Object.fromEntries(r.changes.tasks!.map((x) => [x.id, x]));
    expect(byId[t]).toMatchObject({ dueDate: '2026-12-10', completedAt: null });
    expect(byId[s]).toMatchObject({ completedAt: null });
  });

  it('moves a task with its subtasks to another project', async () => {
    const u = await makeUser('ave');
    const [p, sec, t, s1] = [newId(), newId(), newId(), newId()];
    await syncOps(
      u,
      put('projects', p, { name: 'shopping list' }),
      put('sections', sec, { projectId: p, name: 'dairy' }),
      put('tasks', t, { projectId: u.inboxId, title: 'lasagna' }),
      put('tasks', s1, { projectId: u.inboxId, parentId: t, title: 'mozz' }),
    );
    const r = await syncOps(u, put('tasks', t, { projectId: p, sectionId: sec }));
    expect(r.rejected).toEqual([]);
    expect(r.changes.tasks!.map((x) => [x.title, x.projectId, x.sectionId, x.parentId]).sort()).toEqual([
      ['lasagna', p, sec, null], ['mozz', p, sec, t],
    ]);
    // Moving under one's own subtask is refused.
    const bad = await syncOps(u, put('tasks', t, { parentId: s1 }));
    expect(bad.rejected[0]!.error).toMatch(/own subtask/);
  });

  it('keeps subtasks one level deep', async () => {
    const u = await makeUser('ave');
    const [a, a1, b, b1, c] = [newId(), newId(), newId(), newId(), newId()];
    await syncOps(
      u,
      put('tasks', a, { projectId: u.inboxId, title: 'a', sortOrder: 1 }),
      put('tasks', a1, { projectId: u.inboxId, parentId: a, title: 'a1', sortOrder: 1 }),
      put('tasks', b, { projectId: u.inboxId, title: 'b', sortOrder: 2 }),
      put('tasks', b1, { projectId: u.inboxId, parentId: b, title: 'b1', sortOrder: 1 }),
      put('tasks', c, { projectId: u.inboxId, title: 'c', sortOrder: 3 }),
    );
    // A task with subtasks can't become a subtask, and a subtask can't take one.
    expect((await syncOps(u, put('tasks', a, { parentId: b }))).rejected[0]!.error).toMatch(/with subtasks cannot become a subtask/);
    expect((await syncOps(u, put('tasks', c, { parentId: b1 }))).rejected[0]!.error).toMatch(/subtask cannot have subtasks/);
    // A task added under a subtask (offline, say) goes under its top-level task.
    const n = newId();
    const r = await syncOps(u, put('tasks', n, { projectId: u.inboxId, parentId: a1, title: 'n' }));
    expect(r.rejected).toEqual([]);
    expect(r.changes.tasks!.find((x) => x.id === n)!.parentId).toBe(a);
    // Once a task has no subtasks left it can become one.
    await syncOps(u, del('tasks', a1), del('tasks', n));
    expect((await syncOps(u, put('tasks', a, { parentId: b }))).rejected).toEqual([]);
    // Restoring a subtask whose parent has since become a subtask puts it under the top-level task.
    await syncOps(u, { op: 'restore', table: 'tasks', id: a1 });
    expect((await rows('SELECT parentId FROM tasks WHERE id = ?1', a1))[0]).toMatchObject({ parentId: b });
  });

  it('lets a task nested deeper before the rule stay where it is', async () => {
    const u = await makeUser('ave');
    const [a, a1, a2, b] = [newId(), newId(), newId(), newId()];
    await syncOps(
      u,
      put('tasks', a, { projectId: u.inboxId, title: 'a' }),
      put('tasks', a1, { projectId: u.inboxId, parentId: a, title: 'a1' }),
      put('tasks', a2, { projectId: u.inboxId, title: 'a2' }),
      put('tasks', b, { projectId: u.inboxId, title: 'b' }),
    );
    await E.DB.prepare('UPDATE tasks SET parentId = ?1 WHERE id = ?2').bind(a1, a2).run();
    expect((await syncOps(u, put('tasks', a2, { title: 'a2!', sortOrder: 5 }))).rejected).toEqual([]);
    expect((await syncOps(u, put('tasks', a1, { title: 'a1!', parentId: a }))).rejected).toEqual([]);
    // But not move under another task; to the top level is fine.
    expect((await syncOps(u, put('tasks', a1, { parentId: b }))).rejected).toHaveLength(1);
    expect((await syncOps(u, put('tasks', a1, { parentId: null }))).rejected).toEqual([]);
  });

  it('duplicates a recipe into the shopping list with one push', async () => {
    const u = await makeUser('ave');
    const [recipes, shopping, lasagna] = [newId(), newId(), newId()];
    const ingredients = ['450g of mozz', '450g of "meat"', '250g of ricotta', '60g of parmesan', '1 onion', '1 jar aglio sauce', 'lasagna sheets'];
    await syncOps(
      u,
      put('projects', recipes, { name: 'recipes' }),
      put('projects', shopping, { name: 'shopping list' }),
      put('tasks', lasagna, { projectId: recipes, title: 'lasagna', description: 'https://example.com/lasagna' }),
      ...ingredients.map((title, i) => put('tasks', newId(), { projectId: recipes, parentId: lasagna, title, sortOrder: i + 1 })),
    );
    const all = (await rows('SELECT * FROM tasks WHERE projectId = ?1', recipes)).map(
      (r: any) => ({ ...r, labels: JSON.parse(r.labels), collapsed: !!r.collapsed }) as Task,
    );
    const root = all.find((t) => t.id === lasagna)!;
    const target = { projectId: shopping, sectionId: null, parentId: null, sortOrder: 1 };

    const r = await syncOps(u, ...duplicateOps(root, childrenIndex(all), target, { now: Date.now(), userId: u.id }));
    expect(r.rejected).toEqual([]);
    const copies = r.changes.tasks!.filter((t) => t.projectId === shopping);
    expect(copies).toHaveLength(8);
    const copyRoot = copies.find((t) => !t.parentId)!;
    expect(copyRoot.title).toBe('lasagna');
    expect(copies.filter((t) => t.parentId === copyRoot.id).map((t) => t.title).sort()).toEqual([...ingredients].sort());
    // The originals are untouched.
    expect((await rows('SELECT count(*) AS n FROM tasks WHERE projectId = ?1 AND deletedAt IS NULL', recipes))[0].n).toBe(8);

    const r2 = await syncOps(u, ...duplicateOps(root, childrenIndex(all), { ...target, sortOrder: 50 }, { now: Date.now(), userId: u.id, subtasksOnly: true }));
    const flat = r2.changes.tasks!.filter((t) => t.projectId === shopping);
    expect(flat).toHaveLength(7);
    expect(flat.every((t) => t.parentId === null)).toBe(true);
    expect(flat.map((t) => t.sortOrder).sort((a, b) => a - b)).toEqual([50, 51, 52, 53, 54, 55, 56]);
  });

  it('keeps other people out and deletes project contents with the project', async () => {
    const ave = await makeUser('ave');
    const sam = await makeUser('sam');
    const [p, s, t] = [newId(), newId(), newId()];
    await syncOps(ave, put('projects', p, { name: 'private' }), put('sections', s, { projectId: p, name: 's' }), put('tasks', t, { projectId: p, sectionId: s, title: 'secret' }));
    const k = await syncOps(sam);
    expect(k.changes.projects!.map((x) => x.name)).toEqual(['Inbox']);
    expect(k.changes.tasks).toBeUndefined();
    const r = await syncOps(sam, put('tasks', t, { title: 'hacked' }), del('tasks', t), del('projects', p), put('sections', s, { name: 'x' }));
    expect(r.rejected).toHaveLength(4);

    // A client learns that a project is gone from its own membership row;
    // it then drops the project and everything in it locally.
    const gone = await syncOps(ave, del('projects', p));
    expect(gone.changes.members).toHaveLength(1);
    expect(gone.changes.members![0]!.deletedAt).toBeTruthy();
    expect(gone.changes.projects).toBeUndefined();
    const left = await rows('SELECT (SELECT count(*) FROM tasks WHERE projectId = ?1 AND deletedAt IS NULL) AS t, (SELECT count(*) FROM sections WHERE projectId = ?1 AND deletedAt IS NULL) AS s', p);
    expect(left[0]).toEqual({ t: 0, s: 0 });
    // Reminders on its tasks go too, and the owner is told.
    const [p2, t2, r2] = [newId(), newId(), newId()];
    await syncOps(ave, put('projects', p2, { name: 'short-lived' }), put('tasks', t2, { projectId: p2, title: 'x', dueDate: '2027-01-01', dueTime: '10:00' }), put('reminders', r2, { taskId: t2, kind: 'before', minutesBefore: 5 }));
    const gone2 = await syncOps(ave, del('projects', p2));
    expect(gone2.changes.reminders![0]).toMatchObject({ id: r2 });
    expect(gone2.changes.reminders![0]!.deletedAt).toBeTruthy();
  });

  const rowsOf = rows;
  it('brings a deleted section back with its tasks', async () => {
    const u = await makeUser('ave');
    const [p, s, a, b] = [newId(), newId(), newId(), newId()];
    await syncOps(u, put('projects', p, { name: 'shop' }), put('sections', s, { projectId: p, name: 'dairy' }), put('tasks', a, { projectId: p, sectionId: s, title: 'milk' }), put('tasks', b, { projectId: p, sectionId: s, title: 'butter' }));
    await syncOps(u, del('sections', s));
    // What the app's undo sends: the section first, then its tasks.
    const r = await syncOps(u, { op: 'restore', table: 'sections', id: s }, { op: 'restore', table: 'tasks', id: a }, { op: 'restore', table: 'tasks', id: b });
    expect(r.rejected).toHaveLength(0);
    const rows = await rowsOf(`SELECT id, sectionId, deletedAt FROM tasks WHERE projectId = ?1 ORDER BY title`, p);
    expect(rows).toEqual([{ id: b, sectionId: s, deletedAt: null }, { id: a, sectionId: s, deletedAt: null }]);
    expect((await rowsOf('SELECT deletedAt FROM sections WHERE id = ?1', s))[0]).toEqual({ deletedAt: null });
  });

  it('keeps a task in its section through edits, completion, undo of a delete', async () => {
    const u = await makeUser('ave');
    const [p, s, t, sub] = [newId(), newId(), newId(), newId()];
    await syncOps(u, put('projects', p, { name: 'shop' }), put('sections', s, { projectId: p, name: 'dairy' }), put('tasks', t, { projectId: p, sectionId: s, title: 'milk' }));
    const where = async () => (await rows('SELECT sectionId FROM tasks WHERE id = ?1', t))[0];
    // Each step is its own request, as the apps send them, so nothing else has loaded the section.
    await syncOps(u, put('tasks', t, { title: 'oat milk' }));
    expect(await where()).toEqual({ sectionId: s });
    await syncOps(u, { op: 'complete', table: 'tasks', id: t, at: Date.now(), today: '2026-12-08' });
    await syncOps(u, put('tasks', t, { completedAt: null }));
    expect(await where()).toEqual({ sectionId: s });
    await syncOps(u, del('tasks', t));
    await syncOps(u, { op: 'restore', table: 'tasks', id: t });
    expect(await where()).toEqual({ sectionId: s });
    // A new subtask takes its parent's section.
    await syncOps(u, put('tasks', sub, { projectId: p, parentId: t, title: 'lactose free' }));
    expect((await rows('SELECT sectionId FROM tasks WHERE id = ?1', sub))[0]).toEqual({ sectionId: s });
  });

  it('refuses to delete a project that is still shared', async () => {
    const ave = await makeUser('ave');
    const sam = await makeUser('sam');
    const p = newId();
    await syncOps(ave, put('projects', p, { name: 'groceries' }));
    expect((await api(ave, 'POST', `/api/projects/${p}/members`, { name: sam.name })).status).toBe(200);
    const r = await syncOps(ave, del('projects', p));
    expect(r.rejected[0]?.error).toMatch(/Remove everyone/);
    expect((await api(ave, 'DELETE', `/api/projects/${p}/members/${sam.id}`)).status).toBe(200);
    const ok = await syncOps(ave, del('projects', p));
    expect(ok.rejected).toHaveLength(0);
  });

  it('renames and removes labels on tasks', async () => {
    const u = await makeUser('ave');
    const [l, t] = [newId(), newId()];
    await syncOps(u, put('labels', l, { name: 'wait ing' }), put('tasks', t, { projectId: u.inboxId, title: 'x', labels: ['wait_ing', 'other'] }));
    let r = await syncOps(u, put('labels', l, { name: 'blocked' }));
    expect(r.changes.tasks![0]!.labels).toEqual(['blocked', 'other']);
    r = await syncOps(u, del('labels', l));
    expect(r.changes.tasks![0]!.labels).toEqual(['other']);
  });

  it('stores settings, filters, comments and reminders', async () => {
    const u = await makeUser('ave');
    const [t, f, c, rem] = [newId(), newId(), newId(), newId()];
    const r = await syncOps(
      u,
      put('settings', u.id, { data: { timezone: 'Europe/Berlin' } }),
      put('settings', u.id, { data: { weekStart: 0 } }),
      put('tasks', t, { projectId: u.inboxId, title: 'dentist', dueDate: '2027-01-11', dueTime: '15:00' }),
      put('filters', f, { name: 'urgent', query: 'p1 & today' }),
      put('comments', c, { taskId: t, content: 'bring the card' }),
      put('reminders', rem, { taskId: t, kind: 'before', minutesBefore: 30 }),
    );
    expect(r.rejected).toEqual([]);
    expect(r.changes.settings![0]!.data).toEqual({ timezone: 'Europe/Berlin', weekStart: 0 });
    expect(r.changes.comments![0]).toMatchObject({ projectId: u.inboxId, userId: u.id });
    // 15:00 in Berlin in January is 14:00 UTC; half an hour before that.
    expect(new Date(r.changes.reminders![0]!.fireAt!).toISOString()).toBe('2027-01-11T13:30:00.000Z');
    const moved = await syncOps(u, put('tasks', t, { dueTime: '16:00' }));
    expect(new Date(moved.changes.reminders![0]!.fireAt!).toISOString()).toBe('2027-01-11T14:30:00.000Z');
    const done = await syncOps(u, { op: 'complete', table: 'tasks', id: t, at: 1, today: '2026-12-08' });
    expect(done.changes.reminders![0]!.fireAt).toBeNull();
  });

  it('asks a client with a stale or impossible cursor to start over', async () => {
    const u = await makeUser('ave');
    await syncOps(u, put('tasks', newId(), { projectId: u.inboxId, title: 'x' }));
    u.since = 999_999;
    const r = await syncOps(u);
    expect(r.reset).toBe(true);
    expect(r.changes.tasks).toHaveLength(1);
    await E.DB.prepare("UPDATE meta SET value = ?1 WHERE key = 'floor'").bind(r.seq).run();
    u.since = r.seq - 1;
    expect((await syncOps(u)).reset).toBe(true);
    await E.DB.prepare("UPDATE meta SET value = 0 WHERE key = 'floor'").run();
  });
});

const share = async (owner: any, p: string, who: any) =>
  expect((await api(owner, 'POST', `/api/projects/${p}/members`, { name: who.name })).status).toBe(200);
const one = async (sql: string, ...b: unknown[]) => (await rows(sql, ...b))[0];

describe('rows a change touches but does not mention', () => {
  it('a non-owner editing a task keeps its assignee', async () => {
    const ave = await makeUser('ave'); const sam = await makeUser('sam');
    const [p, t] = [newId(), newId()];
    await syncOps(ave, put('projects', p, { name: 'shared' }));
    await share(ave, p, sam);
    await syncOps(ave, put('tasks', t, { projectId: p, title: 'x', assigneeId: ave.id }));
    expect(await one('SELECT assigneeId FROM tasks WHERE id = ?1', t)).toEqual({ assigneeId: ave.id });
    const r = await syncOps(sam, put('tasks', t, { title: 'renamed' }));
    expect(r.rejected).toEqual([]);
    expect(await one('SELECT assigneeId FROM tasks WHERE id = ?1', t)).toEqual({ assigneeId: ave.id });
  });

  it('moving a task into a project owned by someone else keeps subtask assignees who are members there', async () => {
    const ave = await makeUser('ave'); const sam = await makeUser('sam'); const lime = await makeUser('lime');
    const [p, k, t, c] = [newId(), newId(), newId(), newId()];
    await syncOps(ave, put('projects', p, { name: 'ave-owned' }));
    await share(ave, p, sam); await share(ave, p, lime);
    await syncOps(sam, put('projects', k, { name: 'sam-owned' }));
    await share(sam, k, lime);
    await syncOps(sam, put('tasks', t, { projectId: k, title: 'parent' }), put('tasks', c, { projectId: k, parentId: t, title: 'child', assigneeId: lime.id }));
    const r = await syncOps(sam, put('tasks', t, { projectId: p, sectionId: null, parentId: null }));
    expect(r.rejected).toEqual([]);
    
    expect(await one('SELECT projectId, assigneeId FROM tasks WHERE id = ?1', c)).toEqual({ projectId: p, assigneeId: lime.id });
  });

  it('delete section and undo in one push keeps the tasks', async () => {
    const u = await makeUser('ave');
    const [p, s, a] = [newId(), newId(), newId()];
    await syncOps(u, put('projects', p, { name: 'shop' }), put('sections', s, { projectId: p, name: 'dairy' }), put('tasks', a, { projectId: p, sectionId: s, title: 'milk' }));
    const r = await syncOps(u, del('sections', s), { op: 'restore', table: 'sections', id: s }, { op: 'restore', table: 'tasks', id: a });
    expect(r.rejected).toEqual([]);
    expect(await one('SELECT deletedAt FROM sections WHERE id = ?1', s)).toEqual({ deletedAt: null });
    expect(await one('SELECT deletedAt FROM tasks WHERE id = ?1', a)).toEqual({ deletedAt: null });
  });

  it('an op on an unknown table is rejected, not a 500', async () => {
    const u = await makeUser('ave');
    const res = await api(u, 'POST', '/api/sync', { clientId: u.clientId, since: 0, ops: [{ mid: 1, op: { op: 'put', table: 'activity', id: 'x', fields: {} } }] });
    expect(res.status).toBe(200);
  });

  it('comments of a task moved out survive deleting the old project', async () => {
    const u = await makeUser('ave');
    const [p, t, c] = [newId(), newId(), newId()];
    await syncOps(u, put('projects', p, { name: 'old' }), put('tasks', t, { projectId: p, title: 'x' }), put('comments', c, { taskId: t, content: 'note' }));
    await syncOps(u, put('tasks', t, { projectId: u.inboxId }));
    await syncOps(u, del('projects', p));
    expect(await one('SELECT deletedAt FROM tasks WHERE id = ?1', t)).toEqual({ deletedAt: null });
    expect(await one('SELECT projectId, deletedAt FROM comments WHERE id = ?1', c)).toEqual({ projectId: u.inboxId, deletedAt: null });
  });

  it('restores a subtask under its parent where the parent is now', async () => {
    const u = await makeUser('ave');
    const [p, q, t, c] = [newId(), newId(), newId(), newId()];
    await syncOps(u, put('projects', p, { name: 'a' }), put('projects', q, { name: 'b' }), put('tasks', t, { projectId: p, title: 'parent' }), put('tasks', c, { projectId: p, parentId: t, title: 'child' }));
    await syncOps(u, del('tasks', c));
    await syncOps(u, put('tasks', t, { projectId: q }));
    await syncOps(u, { op: 'restore', table: 'tasks', id: c });
    expect(await one('SELECT projectId, parentId, deletedAt FROM tasks WHERE id = ?1', c)).toEqual({ projectId: q, parentId: t, deletedAt: null });
  });
  it('keeps both of two edits that reach the server at the same time', async () => {
    const u = await makeUser('ave');
    const t = newId();
    await syncOps(u, put('tasks', t, { projectId: u.inboxId, title: 'old' }));
    for (let i = 0; i < 5; i++) {
      await Promise.all([syncOps(u, put('tasks', t, { title: `new ${i}` })), syncOps(u, put('tasks', t, { priority: (i % 3) + 1 }))]);
      expect(await one('SELECT title, priority FROM tasks WHERE id = ?1', t)).toEqual({ title: `new ${i}`, priority: (i % 3) + 1 });
    }
  });

  it('completes an occurrence once, however many devices complete it', async () => {
    const u = await makeUser('ave');
    const t = newId();
    const weekly = { text: 'every week', freq: 'week', interval: 1 };
    await syncOps(u, put('tasks', t, { projectId: u.inboxId, title: 'bins', dueDate: '2026-12-07', recurrence: weekly }));
    const done = { op: 'complete' as const, table: 'tasks' as const, id: t, at: Date.now(), today: '2026-12-08', due: '2026-12-07' };
    await syncOps(u, done);
    await syncOps(u, done); // the phone, still thinking it was due on the 7th
    expect(await one('SELECT dueDate FROM tasks WHERE id = ?1', t)).toEqual({ dueDate: '2026-12-14' });
  });

  it('keeps a monthly rule on the 31st after a short month', async () => {
    const u = await makeUser('ave');
    const t = newId();
    await syncOps(u, put('tasks', t, { projectId: u.inboxId, title: 'rent', dueDate: '2027-01-31', recurrence: { text: 'every month', freq: 'month', interval: 1 } }));
    const dates: string[] = [];
    for (const today of ['2027-01-31', '2027-02-28', '2027-03-31']) {
      await syncOps(u, { op: 'complete', table: 'tasks', id: t, at: Date.now(), today });
      dates.push((await one('SELECT dueDate FROM tasks WHERE id = ?1', t)).dueDate);
    }
    expect(dates).toEqual(['2027-02-28', '2027-03-31', '2027-04-30']);
  });

  it('refuses a time zone it does not know', async () => {
    const u = await makeUser('ave');
    const r = await syncOps(u, put('settings', u.id, { data: { timezone: 'Mars/Base' } }));
    expect(r.rejected).toHaveLength(1);
  });
  it('puts a subtask added offline under a parent that has moved where the parent is now', async () => {
    const u = await makeUser('ave');
    const [p, q, t, c] = [newId(), newId(), newId(), newId()];
    await syncOps(u, put('projects', p, { name: 'recipes' }), put('projects', q, { name: 'shopping' }), put('tasks', t, { projectId: p, title: 'lasagna' }));
    await syncOps(u, put('tasks', t, { projectId: q }));
    await syncOps(u, put('tasks', c, { projectId: p, parentId: t, title: '450g mozzarella' }));
    expect(await one('SELECT projectId, parentId FROM tasks WHERE id = ?1', c)).toEqual({ projectId: q, parentId: t });
  });
  it('tells members of a project a task left it for one they cannot see', async () => {
    const ave = await makeUser('ave');
    const sam = await makeUser('sam');
    const [p, q, t] = [newId(), newId(), newId()];
    await syncOps(ave, put('projects', p, { name: 'shared' }), put('projects', q, { name: 'private' }), put('tasks', t, { projectId: p, title: 'secret plans' }));
    await share(ave, p, sam);
    const before = await syncOps(sam);
    expect(before.changes.tasks?.find((x) => x.id === t)?.deletedAt).toBeNull();
    await syncOps(ave, put('tasks', t, { projectId: q }));
    const after = await syncOps(sam);
    const row = after.changes.tasks?.find((x) => x.id === t);
    expect(row?.deletedAt).toBeTruthy();
    expect(row?.title).toBe('');
    expect(row).toMatchObject({ dueDate: null, priority: 4, assigneeId: null, parentId: null, sectionId: null });
  });
  it('refuses values the apps could not read back', async () => {
    const u = await makeUser('ave');
    const [t, c] = [newId(), newId()];
    await syncOps(u, put('tasks', t, { projectId: u.inboxId, title: 'x' }));
    const bad = await syncOps(
      u,
      put('tasks', t, { durationMin: 1.5 }),
      put('tasks', t, { dueDate: '2027-13-99' }),
      put('tasks', t, { dueDate: '2027-01-01', recurrence: { freq: 'day', interval: 1, text: { a: 1 } } }),
      put('comments', c, JSON.parse('{"taskId":"' + t + '","content":"hi","__proto__":{"createdAt":{"boom":1}}}')),
    );
    // The three bad values are refused; the smuggled "__proto__" is ignored and the comment stored normally.
    expect(bad.rejected).toHaveLength(3);
    expect(typeof (await one('SELECT createdAt FROM comments WHERE id = ?1', c)).createdAt).toBe('number');
    // "every last day of the month" is a real rule; unknown keys in a rule are dropped.
    const ok = await syncOps(u, put('tasks', t, { dueDate: '2027-01-31', recurrence: { freq: 'month', interval: 1, monthDay: -1, text: 'every last day', junk: 1 } }));
    expect(ok.rejected).toHaveLength(0);
    expect(JSON.parse((await one('SELECT recurrence FROM tasks WHERE id = ?1', t)).recurrence)).toEqual({ freq: 'month', interval: 1, monthDay: -1, text: 'every last day' });
  });
});
