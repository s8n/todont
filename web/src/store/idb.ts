// The on-device copy: every synced row, the outbox of unsent ops, and a few
// values (client id, sync cursor, next mutation id). One IndexedDB database
// per signed-in user, shared by every tab of that user.
//
// Several tabs write to the same database, so nothing here replaces a whole
// store from one tab's memory: mutation ids are handed out inside the
// transaction that queues the ops, and queued ops are only ever removed once
// the server has acknowledged them.

import { newId, type Op, type TableName } from '@todont/shared';

export interface Meta {
  clientId: string;
  since: number;
  nextMid: number;
}

export interface OutboxEntry {
  mid: number;
  op: Op;
}

/** Row writes by `table/id`; null deletes the row. */
export type RowWrites = Map<string, { table: TableName; row: any } | null>;

export interface Persisted {
  rows: { key: string; table: TableName; row: any }[];
  outbox: OutboxEntry[];
  meta: Meta;
}

export interface Write {
  rows: RowWrites;
  /** Ops to queue, oldest first. They get the next mutation ids. */
  ops: Op[];
  /** The new sync cursor, or null to leave it. */
  since: number | null;
  /** Drop queued ops with a mid up to this (the server has them), or null. */
  ack: number | null;
  /** Empty the rows store before writing `rows` (after a full refresh). */
  clearRows: boolean;
}

export interface Persistence {
  /** Read everything. Creates the client id on first use, so every tab agrees on it. */
  load(): Promise<Persisted>;
  /** Read the queued ops, oldest first, including other tabs' ops. */
  outbox(): Promise<OutboxEntry[]>;
  /** Apply one write in a single transaction. Resolves to the mids given to `ops`. */
  write(w: Write): Promise<number[]>;
  /** Delete everything. The persistence cannot be used afterwards. */
  clear(): Promise<void>;
  /** Delete everything and start over with an empty database (the stored one could not be read). */
  reset(): Promise<void>;
}

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('The local write was aborted'));
  });
}

export class ClosedError extends Error {}

export function dbName(userId: string): string {
  return `todont-${userId}`;
}

/** Delete a user's database without opening it (signing in as someone else). */
export function deleteDatabase(userId: string): Promise<void> {
  return new Promise<void>((resolve) => {
    const r = indexedDB.deleteDatabase(dbName(userId));
    // Blocked means another tab still has it open; it closes on the versionchange event and the deletion then finishes.
    r.onsuccess = r.onerror = r.onblocked = () => resolve();
  });
}

export function idbPersistence(userId: string): Persistence {
  const name = dbName(userId);
  let dbp: Promise<IDBDatabase> | null = null;
  // Set once the database is deleted, here or by another tab. Opening it again
  // would quietly create an empty one, so a late write after sign-out fails instead.
  let gone = false;
  const open = () => {
    if (gone) return Promise.reject(new ClosedError('The local database was deleted'));
    return (dbp ??= new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open(name, 1);
      r.onupgradeneeded = () => {
        r.result.createObjectStore('rows', { keyPath: 'key' });
        r.result.createObjectStore('outbox', { keyPath: 'mid' });
        r.result.createObjectStore('meta');
      };
      r.onsuccess = () => {
        const db = r.result;
        // Another tab wants to delete (sign-out) or upgrade the database: let go of it so that it can.
        db.onversionchange = (e) => {
          db.close();
          dbp = null;
          if (e.newVersion === null) gone = true;
        };
        resolve(db);
      };
      r.onerror = () => reject(r.error);
    }));
  };

  const readMeta = async (store: IDBObjectStore): Promise<Meta | undefined> => (await req(store.get('meta'))) as Meta | undefined;

  return {
    async load() {
      const db = await open();
      const tx = db.transaction(['rows', 'outbox', 'meta'], 'readwrite');
      const metaStore = tx.objectStore('meta');
      const [rows, outbox, stored] = await Promise.all([
        req(tx.objectStore('rows').getAll()),
        req(tx.objectStore('outbox').getAll()),
        readMeta(metaStore),
      ]);
      let meta = stored;
      if (!meta) {
        // Created inside the transaction, so two tabs starting at once end up with the same id.
        meta = { clientId: newId(), since: 0, nextMid: 1 };
        metaStore.put(meta, 'meta');
      }
      await done(tx);
      return { rows, outbox: (outbox as OutboxEntry[]).sort((a, b) => a.mid - b.mid), meta };
    },
    async outbox() {
      const db = await open();
      const tx = db.transaction('outbox', 'readonly');
      const all = (await req(tx.objectStore('outbox').getAll())) as OutboxEntry[];
      return all.sort((a, b) => a.mid - b.mid);
    },
    async write(w) {
      const db = await open();
      const tx = db.transaction(['rows', 'outbox', 'meta'], 'readwrite');
      const finished = done(tx);
      // Without this, a failed request would also reject `finished` unobserved before we get to await it.
      finished.catch(() => {});
      const rows = tx.objectStore('rows');
      if (w.clearRows) rows.clear();
      for (const [key, v] of w.rows) {
        if (v) rows.put({ key, table: v.table, row: v.row });
        else rows.delete(key);
      }
      const outbox = tx.objectStore('outbox');
      if (w.ack !== null) outbox.delete(IDBKeyRange.upperBound(w.ack));
      const mids: number[] = [];
      if (w.ops.length || w.since !== null) {
        // Read and bump nextMid in the same transaction that adds the ops:
        // IndexedDB runs overlapping readwrite transactions one at a time, so
        // two tabs can never hand out the same mid.
        const metaStore = tx.objectStore('meta');
        const meta = (await readMeta(metaStore)) ?? { clientId: newId(), since: 0, nextMid: 1 };
        let next = meta.nextMid;
        for (const op of w.ops) {
          mids.push(next);
          // `add`, not `put`: if a mid were ever taken twice this fails instead of overwriting another tab's op.
          outbox.add({ mid: next++, op });
        }
        metaStore.put({ ...meta, nextMid: next, since: w.since ?? meta.since }, 'meta');
      }
      await finished;
      return mids;
    },
    async reset() {
      const db = dbp;
      dbp = null;
      (await db?.catch(() => null))?.close();
      await deleteDatabase(userId);
    },
    async clear() {
      gone = true;
      // Close our connection first: a database with an open connection is not
      // deleted, and the pending deletion would block the next sign-in from opening it.
      const db = dbp;
      dbp = null;
      (await db?.catch(() => null))?.close();
      await deleteDatabase(userId);
    },
  };
}

/** What a memory persistence keeps; pass the same one to two persistences to act like two tabs. */
export interface MemoryDisk {
  rows: Map<string, { key: string; table: TableName; row: any }>;
  outbox: Map<number, OutboxEntry>;
  meta: Meta | null;
  /** Make the next write fail (tests). */
  failNext?: boolean;
}

export function memoryDisk(): MemoryDisk {
  return { rows: new Map(), outbox: new Map(), meta: null };
}

/**
 * Keeps data in memory with the same rules as the IndexedDB one: for tests,
 * and for browsers without IndexedDB (where it lasts as long as the page).
 */
export function memoryPersistence(disk: MemoryDisk = memoryDisk()): Persistence {
  let gone = false;
  const tick = () => new Promise<void>((r) => setTimeout(r, 0));
  const check = () => {
    if (gone) throw new ClosedError('The local database was deleted');
  };
  const clone = <T>(v: T): T => structuredClone(v);
  return {
    async load() {
      await tick();
      check();
      disk.meta ??= { clientId: newId(), since: 0, nextMid: 1 };
      return {
        rows: [...disk.rows.values()].map(clone),
        outbox: [...disk.outbox.values()].sort((a, b) => a.mid - b.mid).map(clone),
        meta: { ...disk.meta },
      };
    },
    async outbox() {
      await tick();
      check();
      return [...disk.outbox.values()].sort((a, b) => a.mid - b.mid).map(clone);
    },
    async write(w) {
      await tick();
      check();
      if (disk.failNext) {
        disk.failNext = false;
        throw new Error('The disk is full');
      }
      // Everything below runs without yielding, which is what a transaction gives the real one.
      if (w.clearRows) disk.rows.clear();
      for (const [key, v] of w.rows) {
        if (v) disk.rows.set(key, clone({ key, table: v.table, row: v.row }));
        else disk.rows.delete(key);
      }
      if (w.ack !== null) for (const mid of [...disk.outbox.keys()]) if (mid <= w.ack) disk.outbox.delete(mid);
      const meta = (disk.meta ??= { clientId: newId(), since: 0, nextMid: 1 });
      const mids: number[] = [];
      for (const op of w.ops) {
        const mid = meta.nextMid++;
        if (disk.outbox.has(mid)) throw new Error(`mid ${mid} is taken`);
        disk.outbox.set(mid, clone({ mid, op }));
        mids.push(mid);
      }
      if (w.since !== null) meta.since = w.since;
      return mids;
    },
    async reset() {
      disk.rows.clear();
      disk.outbox.clear();
      disk.meta = null;
    },
    async clear() {
      gone = true;
      disk.rows.clear();
      disk.outbox.clear();
      disk.meta = null;
    },
  };
}
