// The app's state: local tables, the outbox, and the sync loop.
//
// Reads come straight from memory. A change is applied to memory, queued in
// the outbox and written to IndexedDB; the sync loop then sends the outbox
// and merges what the server returns.

import { newId, TABLE_NAMES, type Op, type SyncRequest, type SyncResponse, type TableName } from '@todont/shared';
import { applyOp, emptyTables, purgeProject, Writer, type Tables } from './apply';
import type { Meta, Persistence } from './idb';

export interface SyncStatus {
  online: boolean;
  syncing: boolean;
  pending: number;
  /** Set when the last attempt failed for a reason other than being offline. */
  error: string | null;
  lastSyncAt: number | null;
  ready: boolean;
}

export type Transport = (req: SyncRequest) => Promise<SyncResponse>;

export class UnauthorizedError extends Error {}
export class OfflineError extends Error {}

export class Store {
  tables: Tables = emptyTables();
  outbox: { mid: number; op: Op }[] = [];
  meta: Meta = { clientId: newId(), since: 0, nextMid: 1 };
  status: SyncStatus = { online: true, syncing: false, pending: 0, error: null, lastSyncAt: null, ready: false };
  /** Bumped on every change; components re-render when it moves. */
  version = 0;

  onRejected: (errors: string[]) => void = () => {};
  onUnauthorized: () => void = () => {};

  private listeners = new Set<() => void>();
  private again = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private backoff = 0;

  constructor(
    public userId: string,
    private persistence: Persistence,
    private transport: Transport,
    private now: () => number = Date.now,
  ) {}

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getVersion = (): number => this.version;

  private emit(): void {
    this.version++;
    this.status = { ...this.status, pending: this.outbox.length };
    for (const fn of this.listeners) fn();
  }

  async init(): Promise<void> {
    try {
      const p = await this.persistence.load();
      for (const { table, row } of p.rows) (this.tables[table] as Map<string, any>).set(row.id, row);
      this.outbox = p.outbox.sort((a, b) => a.mid - b.mid);
      if (p.meta) this.meta = p.meta;
    } catch (e) {
      console.warn('Local data could not be read; starting from the server copy', e);
    }
    this.status = { ...this.status, ready: true };
    this.emit();
  }

  private persist(w: Writer, outbox: boolean): void {
    const rows = new Map<string, { table: TableName; row: any } | null>();
    for (const key of w.changed) {
      const slash = key.indexOf('/');
      const table = key.slice(0, slash) as TableName;
      const row = this.tables[table].get(key.slice(slash + 1));
      // Deleted rows stay in memory for undo but are not kept on disk.
      rows.set(key, row && !row.deletedAt ? { table, row } : null);
    }
    this.persistence.save(rows, outbox ? this.outbox : null, this.meta).catch((e) => console.warn('Saving locally failed', e));
  }

  /** Apply ops locally and queue them for the server. */
  mutate(ops: Op[]): void {
    if (!ops.length) return;
    const w = new Writer(this.tables);
    const now = this.now();
    for (const op of ops) {
      applyOp(w, op, this.userId, now);
      this.outbox.push({ mid: this.meta.nextMid++, op });
    }
    this.persist(w, true);
    this.emit();
    this.requestSync(50);
  }

  /** Ask for a sync soon; several requests collapse into one. */
  requestSync(delay = 0): void {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.sync();
    }, delay);
  }

  /** Set after a refused change: the next sync takes everything afresh. */
  private resetNext = false;

  async sync(): Promise<void> {
    if (this.status.syncing) {
      this.again = true;
      return;
    }
    this.status = { ...this.status, syncing: true };
    this.emit();
    try {
      // Keep going while there is more to send: a large outbox goes in
      // several requests, and edits made meanwhile follow straight after.
      do {
        this.again = false;
        const sending = this.outbox.slice(0, 500);
        const resetting = this.resetNext;
        this.resetNext = false;
        const res = await this.transport({ clientId: this.meta.clientId, since: resetting ? 0 : this.meta.since, ops: sending });
        if (resetting) res.reset = true;
        if (sending.length && res.lastMid < sending[sending.length - 1]!.mid) {
          throw new Error('The server did not take the changes that were sent');
        }
        this.merge(res);
      } while (this.again);
      this.backoff = 0;
      this.status = { ...this.status, online: true, error: null, lastSyncAt: this.now() };
    } catch (e) {
      if (e instanceof UnauthorizedError) {
        this.status = { ...this.status, syncing: false };
        this.emit();
        this.onUnauthorized();
        return;
      }
      const offline = e instanceof OfflineError;
      this.status = { ...this.status, online: !offline, error: offline ? null : (e as Error).message };
      // Try again by ourselves, backing off up to a minute.
      this.backoff = Math.min(60_000, this.backoff ? this.backoff * 2 : 2000);
      this.requestSync(this.backoff);
    } finally {
      this.status = { ...this.status, syncing: false };
      this.emit();
    }
  }

  private merge(res: SyncResponse): void {
    const w = new Writer(this.tables);
    if (res.reset) {
      for (const table of TABLE_NAMES) for (const id of [...this.tables[table].keys()]) w.remove(table, id);
    }
    const overwritten = new Set<string>();
    const fresh = !!res.reset;
    const lost: string[] = [];
    for (const table of TABLE_NAMES) {
      for (const row of res.changes[table] ?? []) {
        w.set(table, row as never);
        overwritten.add(`${table}/${row.id}`);
        if (table === 'members' && row.deletedAt && (row as any).userId === this.userId) lost.push((row as any).projectId);
      }
    }
    // Our own membership is gone: the project was deleted or we were removed.
    for (const projectId of lost) purgeProject(w, projectId);

    this.outbox = this.outbox.filter((o) => o.mid > res.lastMid);
    // Ops made while the request was in flight are newer than what came back.
    const now = this.now();
    for (const { op } of this.outbox) {
      // After a full refresh nothing local is left, so every op still queued is replayed.
      if (fresh || overwritten.has(`${op.table}/${op.id}`)) applyOp(w, op, this.userId, now);
    }
    this.meta = { ...this.meta, since: res.seq };
    this.persist(w, true);
    if (res.rejected.length) {
      this.onRejected(res.rejected.map((r) => r.error));
      // A refused change was already applied here, and the server sends nothing back for it
      // (nothing changed there). Take everything afresh so this copy matches the server again.
      this.resetNext = true;
      this.again = true;
    }
    if (this.outbox.length) this.again = true;
  }

  async wipe(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.listeners.clear();
    await this.persistence.clear();
  }
}
