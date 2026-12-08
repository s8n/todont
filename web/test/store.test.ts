import { describe, expect, it } from 'vitest';
import { memberId, type Op, type SyncRequest, type SyncResponse, type Task } from '@todont/shared';
import { Store, OfflineError } from '../src/store/store';
import { applyOp, emptyTables, Writer } from '../src/store/apply';
import { memoryPersistence } from '../src/store/idb';

const put = (table: Op['table'], id: string, fields: Record<string, unknown>): Op => ({ op: 'put', table, id, fields });

function seeded() {
  const t = emptyTables();
  const w = new Writer(t);
  const apply = (...ops: Op[]) => ops.forEach((op) => applyOp(w, op, 'me', 1000));
  w.set('projects', { id: 'inbox', name: 'Inbox', color: 'grey', description: '', view: 'list', showCompleted: false, isInbox: true, ownerId: 'me', archivedAt: null, createdAt: 1 });
  w.set('members', { id: memberId('inbox', 'me'), projectId: 'inbox', userId: 'me', role: 'owner', sortOrder: 0, favorite: false, notifyAdded: false, notifyCompleted: false, mcpAccess: 'rw', joinedAt: 1 });
  return { t, w, apply };
}

describe('applying ops locally', () => {
  it('creates a project with its membership', () => {
    const { t, apply } = seeded();
    apply(put('projects', 'p', { name: 'recipes' }));
    expect(t.projects.get('p')).toMatchObject({ name: 'recipes', ownerId: 'me', isInbox: false });
    expect(t.members.get('p:me')).toMatchObject({ role: 'owner', sortOrder: 1 });
  });

  it('cascades completion, deletion and restore through subtasks', () => {
    const { t, apply } = seeded();
    apply(
      put('tasks', 'a', { projectId: 'inbox', title: 'a' }),
      put('tasks', 'b', { projectId: 'inbox', parentId: 'a', title: 'b' }),
      put('tasks', 'c', { projectId: 'inbox', parentId: 'b', title: 'c' }),
    );
    apply({ op: 'complete', table: 'tasks', id: 'a', at: 5, today: '2026-12-08' });
    expect(['a', 'b', 'c'].map((id) => t.tasks.get(id)!.completedAt)).toEqual([5, 5, 5]);
    apply(put('tasks', 'a', { completedAt: null }));
    expect(t.tasks.get('a')!.completedBy).toBeNull();
    apply({ op: 'del', table: 'tasks', id: 'a' });
    expect(['a', 'b', 'c'].every((id) => t.tasks.get(id)!.deletedAt === 1000)).toBe(true);
    apply({ op: 'restore', table: 'tasks', id: 'a' });
    expect(['a', 'b', 'c'].every((id) => !t.tasks.get(id)!.deletedAt)).toBe(true);
  });

  it('moves a recurring task on and reopens its subtasks', () => {
    const { t, apply } = seeded();
    apply(
      put('tasks', 'a', { projectId: 'inbox', title: 'plants', dueDate: '2026-12-01', recurrence: { freq: 'day', interval: 3, text: 'every 3 days' } }),
      put('tasks', 'b', { projectId: 'inbox', parentId: 'a', title: 'balcony', completedAt: 3 }),
    );
    apply({ op: 'complete', table: 'tasks', id: 'a', at: 5, today: '2026-12-08' });
    expect(t.tasks.get('a')).toMatchObject({ dueDate: '2026-12-10', completedAt: null });
    expect(t.tasks.get('b')!.completedAt).toBeNull();
  });

  it('moves subtasks with their parent and keeps them in its section', () => {
    const { t, apply } = seeded();
    apply(
      put('projects', 'p', { name: 'shopping' }),
      put('sections', 's', { projectId: 'p', name: 'dairy' }),
      put('tasks', 'a', { projectId: 'inbox', title: 'a' }),
      put('tasks', 'b', { projectId: 'inbox', parentId: 'a', title: 'b' }),
      put('tasks', 'a', { projectId: 'p', sectionId: 's' }),
    );
    expect(t.tasks.get('b')).toMatchObject({ projectId: 'p', sectionId: 's', parentId: 'a' });
    apply({ op: 'del', table: 'sections', id: 's' });
    expect(t.tasks.get('a')!.deletedAt).toBe(1000);
  });

  it('renames and removes labels on tasks, and forgets deleted projects', () => {
    const { t, apply } = seeded();
    apply(put('labels', 'l', { name: 'wait ing' }), put('projects', 'p', { name: 'x' }), put('tasks', 'a', { projectId: 'p', title: 'a', labels: ['wait_ing', 'z'] }));
    apply(put('labels', 'l', { name: 'blocked' }));
    expect(t.tasks.get('a')!.labels).toEqual(['blocked', 'z']);
    apply({ op: 'del', table: 'labels', id: 'l' });
    expect(t.tasks.get('a')!.labels).toEqual(['z']);
    apply({ op: 'del', table: 'projects', id: 'p' });
    expect(t.projects.has('p')).toBe(false);
    expect(t.tasks.has('a')).toBe(false);
    expect(t.members.has('p:me')).toBe(false);
  });
});

/** A stand-in server: applies ops with the same code and hands back whole rows. */
class FakeServer {
  seq = 0;
  lastMid = 0;
  offline = false;
  requests: SyncRequest[] = [];
  tables = seeded().t;
  rowSeq = new Map<string, number>();
  reject = new Set<number>();
  extra: SyncResponse['changes'] = {};
  hold: Promise<void> | null = null;

  transport = async (req: SyncRequest): Promise<SyncResponse> => {
    if (this.offline) throw new OfflineError('offline');
    this.requests.push(structuredClone(req));
    if (this.hold) await this.hold;
    const rejected: SyncResponse['rejected'] = [];
    const w = new Writer(this.tables);
    for (const { mid, op } of req.ops) {
      if (mid <= this.lastMid) continue;
      this.lastMid = mid;
      if (this.reject.has(mid)) rejected.push({ mid, error: 'No such project' });
      else applyOp(w, op, 'me', 2000);
    }
    if (w.changed.size) this.seq++;
    for (const key of w.changed) this.rowSeq.set(key, this.seq);
    const changes: Record<string, unknown[]> = {};
    for (const [key, s] of this.rowSeq) {
      if (s <= req.since) continue;
      const [table, id] = key.split('/') as [keyof typeof this.tables, string];
      const row = this.tables[table].get(id);
      if (row) (changes[table] ??= []).push({ ...row, seq: s });
    }
    for (const [table, rows] of Object.entries(this.extra)) (changes[table] ??= []).push(...(rows as unknown[]));
    this.extra = {};
    return { seq: this.seq, reset: false, changes: changes as SyncResponse['changes'], lastMid: this.lastMid, rejected };
  };
}

function setup() {
  const server = new FakeServer();
  for (const key of ['projects/inbox', 'members/inbox:me']) server.rowSeq.set(key, 0);
  server.seq = 1;
  server.rowSeq.set('projects/inbox', 1).set('members/inbox:me', 1);
  const store = new Store('me', memoryPersistence(), server.transport);
  return { server, store };
}

describe('sync', () => {
  it('pulls, pushes and empties the outbox', async () => {
    const { server, store } = setup();
    await store.sync();
    expect(store.tables.projects.get('inbox')!.name).toBe('Inbox');
    store.mutate([put('tasks', 't1', { projectId: 'inbox', title: 'green tea' })]);
    expect(store.tables.tasks.get('t1')!.title).toBe('green tea');
    expect(store.status.pending).toBe(1);
    await store.sync();
    expect(store.outbox).toEqual([]);
    expect(server.tables.tasks.get('t1')!.title).toBe('green tea');
    expect(store.meta.since).toBe(server.seq);
  });

  it('keeps working offline and catches up later', async () => {
    const { server, store } = setup();
    await store.sync();
    server.offline = true;
    store.mutate([put('tasks', 't1', { projectId: 'inbox', title: 'a' })]);
    store.mutate([put('tasks', 't1', { title: 'b' })]);
    await store.sync();
    expect(store.status.online).toBe(false);
    expect(store.outbox).toHaveLength(2);
    expect(store.tables.tasks.get('t1')!.title).toBe('b');
    server.offline = false;
    await store.sync();
    expect(store.status.online).toBe(true);
    expect(store.outbox).toEqual([]);
    expect(server.tables.tasks.get('t1')!.title).toBe('b');
  });

  it('re-applies edits made while a request was in flight', async () => {
    const { server, store } = setup();
    await store.sync();
    store.mutate([put('tasks', 't1', { projectId: 'inbox', title: 'first' })]);
    let release!: () => void;
    server.hold = new Promise<void>((r) => (release = r));
    const inFlight = store.sync();
    await Promise.resolve();
    store.mutate([put('tasks', 't1', { title: 'second' })]);
    server.hold = null;
    release();
    await inFlight;
    // The server's answer to the first request said "first"; the newer local edit wins and is then sent.
    expect(store.tables.tasks.get('t1')!.title).toBe('second');
    expect(store.outbox).toEqual([]);
    expect(server.tables.tasks.get('t1')!.title).toBe('second');
  });

  it('reports rejected ops and drops them', async () => {
    const { server, store } = setup();
    await store.sync();
    const errors: string[] = [];
    store.onRejected = (e) => errors.push(...e);
    server.reject.add(store.meta.nextMid);
    store.mutate([put('tasks', 't1', { projectId: 'nope', title: 'x' })]);
    await store.sync();
    expect(errors).toEqual(['No such project']);
    expect(store.outbox).toEqual([]);
  });

  it('forgets a project when its own membership is deleted', async () => {
    const { server, store } = setup();
    await store.sync();
    store.mutate([put('projects', 'p', { name: 'shared' }), put('tasks', 't', { projectId: 'p', title: 'x' })]);
    await store.sync();
    expect(store.tables.tasks.has('t')).toBe(true);
    server.extra = { members: [{ ...server.tables.members.get('p:me')!, deletedAt: 5 }] };
    await store.sync();
    expect(store.tables.projects.has('p')).toBe(false);
    expect(store.tables.tasks.has('t')).toBe(false);
  });

  it('starts over on reset', async () => {
    const { store } = setup();
    await store.sync();
    store.tables.tasks.set('stale', { id: 'stale' } as Task);
    const inbox = store.tables.projects.get('inbox')!;
    (store as any).merge({ seq: 9, reset: true, lastMid: 0, rejected: [], changes: { projects: [inbox] } });
    expect(store.tables.tasks.size).toBe(0);
    expect(store.tables.projects.size).toBe(1);
    expect(store.meta.since).toBe(9);
  });

  it('sends a large outbox in several requests', async () => {
    const { server, store } = setup();
    await store.sync();
    const ops: Op[] = [];
    for (let i = 0; i < 1200; i++) ops.push(put('tasks', `t${i}`, { projectId: 'inbox', title: `task ${i}` }));
    store.mutate(ops);
    const before = server.requests.length;
    await store.sync();
    expect(server.requests.length - before).toBe(3);
    expect(store.outbox).toEqual([]);
    expect(server.tables.tasks.size).toBe(1200);
  });
});
