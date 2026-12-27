import { describe, expect, it } from 'vitest';
import { memberId, type Op, type SyncRequest, type SyncResponse, type Task } from '@todont/shared';
import { Store, OfflineError } from '../src/store/store';
import { applyOp, emptyTables, Writer } from '../src/store/apply';
import { memoryDisk, memoryPersistence, type MemoryDisk, type Persistence } from '../src/store/idb';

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
  server.seq = 1;
  server.rowSeq.set('projects/inbox', 1).set('members/inbox:me', 1);
  const disk = memoryDisk();
  const store = new Store('me', memoryPersistence(disk), server.transport);
  return { server, store, disk };
}

describe('sync', () => {
  it('pulls, pushes and empties the outbox', async () => {
    const { server, store, disk } = setup();
    await store.init();
    await store.sync();
    expect(store.tables.projects.get('inbox')!.name).toBe('Inbox');
    store.mutate([put('tasks', 't1', { projectId: 'inbox', title: 'green tea' })]);
    expect(store.tables.tasks.get('t1')!.title).toBe('green tea');
    expect(store.status.pending).toBe(1);
    await store.sync();
    expect(store.outbox).toEqual([]);
    expect(server.tables.tasks.get('t1')!.title).toBe('green tea');
    expect(store.meta.since).toBe(server.seq);
    expect(disk.outbox.size).toBe(0);
    expect(disk.meta!.since).toBe(server.seq);
    expect(disk.rows.get('tasks/t1')!.row.title).toBe('green tea');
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
    server.reject.add(1);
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
    // The edit also schedules a sync of its own; on a busy machine that starts during this one and adds a request with nothing to send.
    const sent = server.requests.slice(before).map((r) => r.ops.length).filter((n) => n > 0);
    expect(sent).toEqual([500, 500, 200]);
    expect(store.outbox).toEqual([]);
    expect(server.tables.tasks.size).toBe(1200);
  });
});

describe('completing', () => {
  it('skips a complete op whose occurrence was already completed', () => {
    const { t, apply } = seeded();
    apply(put('tasks', 'a', { projectId: 'inbox', title: 'plants', dueDate: '2026-12-01', recurrence: { freq: 'day', interval: 3, text: 'every 3 days' } }));
    // Two devices complete the same occurrence; the second op must not skip the next one.
    apply({ op: 'complete', table: 'tasks', id: 'a', at: 5, today: '2026-12-08', due: '2026-12-01' });
    expect(t.tasks.get('a')!.dueDate).toBe('2026-12-10');
    apply({ op: 'complete', table: 'tasks', id: 'a', at: 6, today: '2026-12-08', due: '2026-12-01' });
    expect(t.tasks.get('a')!.dueDate).toBe('2026-12-10');
    // Ops without `due` (queued by an older version) still apply.
    apply({ op: 'complete', table: 'tasks', id: 'a', at: 7, today: '2026-12-08' });
    expect(t.tasks.get('a')!.dueDate).toBe('2026-12-13');
  });

  it('completes an undated task once', () => {
    const { t, apply } = seeded();
    apply(put('tasks', 'a', { projectId: 'inbox', title: 'call' }));
    apply({ op: 'complete', table: 'tasks', id: 'a', at: 5, today: '2026-12-08', due: null });
    expect(t.tasks.get('a')!.completedAt).toBe(5);
  });

  it('keeps a monthly rule on the day it started', () => {
    const { t, apply } = seeded();
    apply(put('tasks', 'a', { projectId: 'inbox', title: 'rent', dueDate: '2027-01-31', recurrence: { freq: 'month', interval: 1, text: 'every month' } }));
    apply({ op: 'complete', table: 'tasks', id: 'a', at: 5, today: '2027-01-31', due: '2027-01-31' });
    expect(t.tasks.get('a')!.dueDate).toBe('2027-02-28');
    apply({ op: 'complete', table: 'tasks', id: 'a', at: 6, today: '2027-02-28', due: '2027-02-28' });
    expect(t.tasks.get('a')!.dueDate).toBe('2027-03-31');
  });
});

describe('settings', () => {
  it('merges notify switches one at a time', () => {
    const { t, apply } = seeded();
    apply(put('settings', 'me', { data: { timezone: 'Europe/Berlin', notify: { comments: false } } }));
    apply(put('settings', 'me', { data: { notify: { completed: false } } }));
    apply(put('settings', 'me', { data: { notify: { comments: true } } }));
    expect(t.settings.get('me')!.data).toEqual({ timezone: 'Europe/Berlin', notify: { comments: true, completed: false } });
  });
});

/** One lock for all "tabs" in a test, like navigator.locks. */
function mutex() {
  let tail = Promise.resolve();
  return <T,>(fn: () => Promise<T>): Promise<T> => {
    const run = tail.then(fn);
    tail = run.then(() => {}, () => {});
    return run;
  };
}

/** Two tabs of one account: one disk, one lock, one server. */
function twoTabs() {
  const { server } = setup();
  const disk = memoryDisk();
  const lock = mutex();
  const tab = () => new Store('me', memoryPersistence(disk), (req) => server.transport(req), Date.now, { lock });
  const a = tab(), b = tab();
  // Stand-in for the BroadcastChannel.
  a.onQueued = (e) => b.receiveQueued(e);
  b.onQueued = (e) => a.receiveQueued(e);
  a.onSynced = (m) => b.receiveSynced(m);
  b.onSynced = (m) => a.receiveSynced(m);
  return { server, disk, a, b };
}

const idle = (s: Store) => s.flush();

describe('several tabs', () => {
  it('share the client id and never reuse a mid', async () => {
    const { server, disk, a, b } = twoTabs();
    await Promise.all([a.init(), b.init()]);
    expect(a.meta.clientId).toBe(b.meta.clientId);
    a.mutate([put('tasks', 'ta', { projectId: 'inbox', title: 'from a' })]);
    b.mutate([put('tasks', 'tb', { projectId: 'inbox', title: 'from b' })]);
    a.mutate([put('tasks', 'ta2', { projectId: 'inbox', title: 'a again' })]);
    await Promise.all([idle(a), idle(b)]);
    expect([...disk.outbox.keys()].sort()).toEqual([1, 2, 3]);
    // Each tab shows the other's change without a round trip.
    expect(b.tables.tasks.get('ta')!.title).toBe('from a');
    expect(a.tables.tasks.get('tb')!.title).toBe('from b');
    await a.sync();
    // A sent B's op too, read from disk.
    expect(server.requests.at(-1)!.ops.map((o) => o.mid)).toEqual([1, 2, 3]);
    expect(server.tables.tasks.size).toBe(3);
    expect(disk.outbox.size).toBe(0);
    expect(b.outbox).toEqual([]);
  });

  it('does not drop an op from a tab with an outdated view', async () => {
    const { server, a, b } = twoTabs();
    await Promise.all([a.init(), b.init()]);
    // No messages between the tabs: B learns about A's op only from disk.
    a.onQueued = b.onQueued = () => {};
    a.mutate([put('tasks', 'ta', { projectId: 'inbox', title: 'a' })]);
    await idle(a);
    b.mutate([put('tasks', 'tb', { projectId: 'inbox', title: 'b' })]);
    await b.sync();
    await a.sync();
    expect([...server.tables.tasks.keys()].sort()).toEqual(['ta', 'tb']);
    expect(a.tables.tasks.has('tb')).toBe(true);
    expect(b.tables.tasks.has('ta')).toBe(true);
  });

  it('syncs one tab at a time', async () => {
    const { server, a, b } = twoTabs();
    await Promise.all([a.init(), b.init()]);
    let inFlight = 0, most = 0;
    const transport = server.transport;
    server.transport = async (req) => {
      most = Math.max(most, ++inFlight);
      await new Promise((r) => setTimeout(r, 5));
      try {
        return await transport(req);
      } finally {
        inFlight--;
      }
    };
    a.mutate([put('tasks', 'ta', { projectId: 'inbox', title: 'a' })]);
    b.mutate([put('tasks', 'tb', { projectId: 'inbox', title: 'b' })]);
    await Promise.all([a.sync(), b.sync()]);
    expect(most).toBe(1);
    expect(server.tables.tasks.size).toBe(2);
  });

  it('resends queued ops with the same mids after a reload', async () => {
    const { server, disk } = setup();
    const first = new Store('me', memoryPersistence(disk), server.transport);
    await first.init();
    server.offline = true;
    first.mutate([put('tasks', 't1', { projectId: 'inbox', title: 'x' }), put('tasks', 't1', { title: 'y' })]);
    await first.sync();
    expect(first.outbox.map((e) => e.mid)).toEqual([1, 2]);
    // The page is reloaded.
    server.offline = false;
    const second = new Store('me', memoryPersistence(disk), server.transport);
    await second.init();
    expect(second.tables.tasks.get('t1')!.title).toBe('y');
    expect(second.meta.clientId).toBe(first.meta.clientId);
    await second.sync();
    expect(server.requests.at(-1)!.ops.map((o) => o.mid)).toEqual([1, 2]);
    expect(server.tables.tasks.get('t1')!.title).toBe('y');
    second.mutate([put('tasks', 't1', { title: 'z' })]);
    await second.sync();
    expect(server.requests.at(-1)!.ops.map((o) => o.mid)).toEqual([3]);
  });
});

describe('local writes', () => {
  it('retries a failed write and never moves the cursor past rows it did not store', async () => {
    const { server, store, disk } = setup();
    await store.init();
    await store.sync();
    const since = disk.meta!.since;
    disk.failNext = true;
    store.mutate([put('tasks', 't1', { projectId: 'inbox', title: 'tea' })]);
    await new Promise((r) => setTimeout(r, 5));
    expect(store.status.error).toMatch(/could not be saved/);
    expect(disk.rows.has('tasks/t1')).toBe(false);
    expect(disk.meta!.since).toBe(since);
    // Still applied here, and stored with the next write.
    expect(store.tables.tasks.get('t1')!.title).toBe('tea');
    await store.sync();
    expect(disk.rows.get('tasks/t1')!.row.title).toBe('tea');
    expect(server.tables.tasks.get('t1')!.title).toBe('tea');
    expect(disk.meta!.since).toBe(server.seq);
    expect(store.status.error).toBeNull();
  });

  it('starts over with an empty database when the stored one cannot be read', async () => {
    const { server, disk } = setup();
    disk.outbox.set(7, { mid: 7, op: put('tasks', 'old', { projectId: 'inbox', title: 'old' }) });
    const broken: Persistence = { ...memoryPersistence(disk) };
    let reads = 0;
    const load = broken.load;
    broken.load = async () => {
      if (reads++ === 0) throw new Error('corrupt');
      return load();
    };
    const store = new Store('me', broken, server.transport);
    await store.init();
    expect(disk.outbox.size).toBe(0);
    store.mutate([put('tasks', 't1', { projectId: 'inbox', title: 'new' })]);
    await store.sync();
    expect(server.tables.tasks.has('t1')).toBe(true);
  });

  it('writes and syncs nothing once wiped, even with a request in flight', async () => {
    const { server, store, disk } = setup();
    await store.init();
    await store.sync();
    store.mutate([put('tasks', 't1', { projectId: 'inbox', title: 'x' })]);
    let release!: () => void;
    server.hold = new Promise<void>((r) => (release = r));
    const inFlight = store.sync();
    await new Promise((r) => setTimeout(r, 5));
    await store.wipe();
    release();
    await inFlight;
    expect(disk.rows.size).toBe(0);
    expect(disk.meta).toBeNull();
    const before = server.requests.length;
    store.mutate([put('tasks', 't2', { projectId: 'inbox', title: 'y' })]);
    await store.sync();
    expect(server.requests.length).toBe(before);
  });

  it('keeps unsent changes on disk when closed', async () => {
    const { server, store, disk } = setup();
    await store.init();
    server.offline = true;
    store.mutate([put('tasks', 't1', { projectId: 'inbox', title: 'x' })]);
    await store.close();
    expect(disk.outbox.size).toBe(1);
    expect(await new Store('me', memoryPersistence(disk), server.transport).pendingCount()).toBe(1);
  });
});
