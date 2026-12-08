// The on-device copy: every synced row, the outbox of unsent ops, and a few
// values (client id, sync cursor). One IndexedDB database per signed-in user.

import type { Op, TableName } from '@todont/shared';

export interface Meta {
  clientId: string;
  since: number;
  nextMid: number;
}

export interface Persisted {
  rows: { key: string; table: TableName; row: any }[];
  outbox: { mid: number; op: Op }[];
  meta: Meta | null;
}

export interface Persistence {
  load(): Promise<Persisted>;
  /** Write changed rows (null means delete), replace the outbox and meta. */
  save(rows: Map<string, { table: TableName; row: any } | null>, outbox: { mid: number; op: Op }[] | null, meta: Meta | null): Promise<void>;
  clear(): Promise<void>;
}

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

export function idbPersistence(userId: string): Persistence {
  const name = `todont-${userId}`;
  let dbp: Promise<IDBDatabase> | null = null;
  const open = () =>
    (dbp ??= new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open(name, 1);
      r.onupgradeneeded = () => {
        r.result.createObjectStore('rows', { keyPath: 'key' });
        r.result.createObjectStore('outbox', { keyPath: 'mid' });
        r.result.createObjectStore('meta');
      };
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    }));
  return {
    async load() {
      const db = await open();
      const tx = db.transaction(['rows', 'outbox', 'meta'], 'readonly');
      const [rows, outbox, meta] = await Promise.all([
        req(tx.objectStore('rows').getAll()),
        req(tx.objectStore('outbox').getAll()),
        req(tx.objectStore('meta').get('meta')),
      ]);
      return { rows, outbox, meta: meta ?? null };
    },
    async save(rows, outbox, meta) {
      const db = await open();
      const tx = db.transaction(['rows', 'outbox', 'meta'], 'readwrite');
      const store = tx.objectStore('rows');
      for (const [key, v] of rows) {
        if (v) store.put({ key, table: v.table, row: v.row });
        else store.delete(key);
      }
      if (outbox) {
        const o = tx.objectStore('outbox');
        o.clear();
        for (const e of outbox) o.put(e);
      }
      if (meta) tx.objectStore('meta').put(meta, 'meta');
      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
    },
    async clear() {
      // Close our connection first: a database with an open connection is not
      // deleted, and the pending deletion would block the next sign-in from opening it.
      const open = dbp;
      dbp = null;
      (await open?.catch(() => null))?.close();
      await new Promise<void>((resolve) => {
        const r = indexedDB.deleteDatabase(name);
        r.onsuccess = r.onerror = r.onblocked = () => resolve();
      });
    },
  };
}

/** Keeps nothing; for tests and for browsers without IndexedDB. */
export function memoryPersistence(): Persistence {
  return {
    async load() {
      return { rows: [], outbox: [], meta: null };
    },
    async save() {},
    async clear() {},
  };
}
