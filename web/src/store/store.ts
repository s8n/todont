// The app's state: local tables, the outbox, and the sync loop.
//
// Reads come straight from memory. A change is applied to memory at once,
// queued in the outbox, and written to IndexedDB in the background; the sync
// loop then sends the outbox and merges what the server returns.
//
// Several tabs can have the same account open. They share one database, one
// client id and one sequence of mutation ids: ids are handed out by the
// database inside the transaction that stores the ops, a tab only syncs while
// it holds a lock shared by all tabs, and it sends the outbox as stored on
// disk, which includes the other tabs' ops.

import { newId, type Op, type SyncRequest, type SyncResponse, type TableName } from '@todont/shared';
import { TABLE_NAMES } from '@todont/shared';
import { applyOp, emptyTables, purgeProject, Writer, type Tables } from './apply';
import { ClosedError, type OutboxEntry, type Persistence, type RowWrites } from './idb';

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
/** Runs `fn` while no other tab of this account is syncing. */
export type SyncLock = <T>(fn: () => Promise<T>) => Promise<T>;

export class UnauthorizedError extends Error {}
export class OfflineError extends Error {}

/** A queued op. `mid` is 0 until the database has given it an id. */
export interface QueuedOp {
  mid: number;
  op: Op;
}

const noLock: SyncLock = (fn) => fn();
const byMid = (a: QueuedOp, b: QueuedOp) => (a.mid || Infinity) - (b.mid || Infinity);

export class Store {
  tables: Tables = emptyTables();
  /** Ops not yet acknowledged by the server, this tab's and those it heard about from other tabs, oldest first. */
  outbox: QueuedOp[] = [];
  meta: { clientId: string; since: number } = { clientId: '', since: 0 };
  status: SyncStatus = { online: true, syncing: false, pending: 0, error: null, lastSyncAt: null, ready: false };
  /** Bumped on every change; components re-render when it moves. */
  version = 0;
  /** Set once the account is signed out here: nothing is synced or written any more. */
  closed = false;

  onRejected: (errors: string[]) => void = () => {};
  onUnauthorized: () => void = () => {};
  /** Ops this tab stored, with their mids, for the other tabs to apply. */
  onQueued: (entries: OutboxEntry[]) => void = () => {};
  /** The server took everything up to `lastMid`; the other tabs can drop those from their outbox. */
  onSynced: (lastMid: number) => void = () => {};

  private listeners = new Set<() => void>();
  private again = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private backoff = 0;
  /** Set after a refused change: the next sync takes everything afresh. */
  private resetNext = false;
  /** The highest mid the server has acknowledged, as far as this tab knows. */
  private acked = 0;

  // What still has to reach the disk. A failed write puts its part back here,
  // so the next write retries it together with whatever came after; rows and
  // the sync cursor are always written in one transaction, so the cursor on
  // disk never runs ahead of the rows on disk.
  private dirty = new Set<string>();
  private pendingSince: number | null = null;
  private pendingAck: number | null = null;
  private pendingClear = false;
  private writing: Promise<void> = Promise.resolve();
  private saveError: string | null = null;
  /** Local data could not be read or reset: work from memory only. */
  private diskless = false;

  private lock: SyncLock;

  constructor(
    public userId: string,
    private persistence: Persistence,
    private transport: Transport,
    private now: () => number = Date.now,
    opts: { lock?: SyncLock } = {},
  ) {
    this.lock = opts.lock ?? noLock;
  }

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getVersion = (): number => this.version;

  private emit(): void {
    this.version++;
    this.status = { ...this.status, pending: this.outbox.length, error: this.status.error ?? this.saveError };
    for (const fn of this.listeners) fn();
  }

  async init(): Promise<void> {
    let p;
    try {
      p = await this.persistence.load();
    } catch (e) {
      // Whatever is on disk cannot be trusted, its outbox included. Start
      // over with an empty database rather than writing next to it.
      console.warn('Local data could not be read; starting from the server copy', e);
      try {
        await this.persistence.reset();
        p = await this.persistence.load();
      } catch (e2) {
        console.warn('Local data could not be reset either; changes are kept in memory only', e2);
        this.diskless = true;
        this.meta = { clientId: newId(), since: 0 };
        this.saveError = 'This browser could not store data. Changes are lost if the page is closed before they are sent.';
      }
    }
    if (p) {
      for (const { table, row } of p.rows) (this.tables[table] as Map<string, any>).set(row.id, row);
      this.outbox = p.outbox;
      this.meta = { clientId: p.meta.clientId, since: p.meta.since };
    }
    this.status = { ...this.status, ready: true };
    this.emit();
  }

  /** Write what is still unsaved. Writes run one at a time, in order. */
  flush(): Promise<void> {
    const run = this.writing.then(() => this.writeOnce());
    this.writing = run.catch(() => {});
    return run;
  }

  private async writeOnce(): Promise<void> {
    if (this.closed || this.diskless) return;
    const unsaved = this.outbox.filter((e) => e.mid === 0);
    if (!this.dirty.size && !unsaved.length && this.pendingSince === null && this.pendingAck === null && !this.pendingClear) return;
    const keys = [...this.dirty];
    this.dirty.clear();
    const rows: RowWrites = new Map();
    for (const key of keys) {
      const slash = key.indexOf('/');
      const table = key.slice(0, slash) as TableName;
      const row = this.tables[table].get(key.slice(slash + 1));
      // Deleted rows stay in memory for undo but are not kept on disk.
      rows.set(key, row && !row.deletedAt ? { table, row } : null);
    }
    const since = this.pendingSince, ack = this.pendingAck, clearRows = this.pendingClear;
    this.pendingSince = this.pendingAck = null;
    this.pendingClear = false;
    try {
      const mids = await this.persistence.write({ rows, ops: unsaved.map((e) => e.op), since, ack, clearRows });
      unsaved.forEach((e, i) => (e.mid = mids[i]!));
      this.outbox.sort(byMid);
      if (unsaved.length) this.onQueued(unsaved.map((e) => ({ mid: e.mid, op: e.op })));
      if (this.saveError) {
        this.saveError = null;
        this.status = { ...this.status, error: null };
        this.emit();
      }
    } catch (e) {
      if (this.closed || e instanceof ClosedError) return;
      // Put it all back; the next write sends the rows' latest values.
      for (const k of keys) this.dirty.add(k);
      this.pendingSince ??= since;
      if (ack !== null) this.pendingAck = Math.max(this.pendingAck ?? 0, ack);
      this.pendingClear ||= clearRows;
      console.warn('Saving locally failed', e);
      this.saveError = `Changes could not be saved on this device: ${(e as Error)?.message ?? e}`;
      this.status = { ...this.status, error: this.saveError };
      this.emit();
      throw e;
    }
  }

  private persist(w: Writer): void {
    for (const key of w.changed) this.dirty.add(key);
    // Errors show in the status and the write is retried with the next one.
    this.flush().catch(() => {});
  }

  /** Apply ops locally and queue them for the server. Synchronous for the UI; the disk write follows in order. */
  mutate(ops: Op[]): void {
    if (!ops.length || this.closed) return;
    const w = new Writer(this.tables);
    const now = this.now();
    for (const op of ops) {
      applyOp(w, op, this.userId, now);
      this.outbox.push({ mid: 0, op });
    }
    this.persist(w);
    this.emit();
    this.requestSync(50);
  }

  /** Ops another tab stored: show them here too, so the tabs agree even while offline. */
  receiveQueued(entries: OutboxEntry[]): void {
    if (this.closed) return;
    const known = new Set(this.outbox.map((e) => e.mid));
    const w = new Writer(this.tables);
    const now = this.now();
    let any = false;
    for (const e of entries) {
      if (e.mid <= this.acked || known.has(e.mid)) continue;
      // The other tab already wrote the rows; only memory changes here.
      applyOp(w, e.op, this.userId, now);
      this.outbox.push({ mid: e.mid, op: e.op });
      any = true;
    }
    if (!any) return;
    this.outbox.sort(byMid);
    this.emit();
  }

  /** Another tab synced up to `lastMid`: drop those ops here and fetch what the server made of them. */
  receiveSynced(lastMid: number): void {
    if (this.closed) return;
    this.acked = Math.max(this.acked, lastMid);
    this.outbox = this.outbox.filter((e) => e.mid === 0 || e.mid > lastMid);
    this.emit();
    this.requestSync(100);
  }

  /** Ops not yet on the server, counted on disk so other tabs' ops are included. */
  async pendingCount(): Promise<number> {
    await this.flush().catch(() => {});
    const unsaved = this.outbox.filter((e) => e.mid === 0).length;
    if (this.diskless) return this.outbox.length;
    try {
      return (await this.persistence.outbox()).length + unsaved;
    } catch {
      return this.outbox.length;
    }
  }

  /** Ask for a sync soon; several requests collapse into one. */
  requestSync(delay = 0): void {
    if (this.timer || this.closed) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.sync();
    }, delay);
  }

  async sync(): Promise<void> {
    if (this.closed) return;
    if (this.status.syncing) {
      this.again = true;
      return;
    }
    this.status = { ...this.status, syncing: true };
    this.emit();
    let sentUpTo = 0;
    try {
      await this.lock(async () => {
        // Keep going while there is more to send: a large outbox goes in
        // several requests, and edits made meanwhile follow straight after.
        do {
          this.again = false;
          // Our own ops get their mids first, so they are part of what is read back.
          await this.flush();
          if (this.closed) return;
          const queued = this.diskless ? this.outbox.filter((e) => e.mid !== 0) : await this.persistence.outbox();
          if (this.diskless) this.assignInMemory();
          else this.adopt(queued);
          const sending = (this.diskless ? this.outbox : queued).slice(0, 500);
          const resetting = this.resetNext;
          this.resetNext = false;
          let res: SyncResponse;
          try {
            res = await this.transport({ clientId: this.meta.clientId, since: resetting ? 0 : this.meta.since, ops: sending });
          } catch (e) {
            this.resetNext ||= resetting;
            throw e;
          }
          if (this.closed) return;
          if (resetting) res.reset = true;
          if (sending.length && res.lastMid < sending[sending.length - 1]!.mid) {
            throw new Error('The server did not take the changes that were sent');
          }
          this.merge(res);
          // Hold the lock until the result is on disk, so the next tab to sync reads an up-to-date outbox.
          await this.flush();
          if (sending.length) sentUpTo = Math.max(sentUpTo, res.lastMid);
        } while (this.again && !this.closed);
      });
      if (this.closed) return;
      this.backoff = 0;
      this.status = { ...this.status, online: true, error: this.saveError, lastSyncAt: this.now() };
      if (sentUpTo) this.onSynced(sentUpTo);
    } catch (e) {
      if (this.closed) return;
      if (e instanceof UnauthorizedError) {
        this.status = { ...this.status, syncing: false };
        this.emit();
        this.onUnauthorized();
        return;
      }
      const offline = e instanceof OfflineError;
      this.status = { ...this.status, online: !offline, error: offline ? this.saveError : (e as Error).message };
      // Try again by ourselves, backing off up to a minute.
      this.backoff = Math.min(60_000, this.backoff ? this.backoff * 2 : 2000);
      this.requestSync(this.backoff);
    } finally {
      this.status = { ...this.status, syncing: false };
      if (!this.closed) this.emit();
    }
  }

  /** Take the outbox as stored, which includes other tabs' ops, keeping our own ops that are not stored yet. */
  private adopt(stored: OutboxEntry[]): void {
    // Also keep ops of ours that got their mid after the read started; they are not in `stored` yet.
    const last = stored.length ? stored[stored.length - 1]!.mid : 0;
    const newer = this.outbox.filter((e) => e.mid === 0 || (e.mid > last && e.mid > this.acked));
    this.outbox = [...stored, ...newer].sort(byMid);
  }

  /** Without a database this tab is alone: number its ops itself. */
  private assignInMemory(): void {
    let next = this.outbox.reduce((m, e) => Math.max(m, e.mid), this.acked) + 1;
    for (const e of this.outbox) if (e.mid === 0) e.mid = next++;
  }

  private merge(res: SyncResponse): void {
    if (this.closed) return;
    const w = new Writer(this.tables);
    const fresh = !!res.reset;
    if (fresh) {
      for (const table of TABLE_NAMES) for (const id of [...this.tables[table].keys()]) w.remove(table, id);
    }
    const overwritten = new Set<string>();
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

    this.acked = Math.max(this.acked, res.lastMid);
    this.outbox = this.outbox.filter((o) => o.mid === 0 || o.mid > res.lastMid);
    // Ops made while the request was in flight are newer than what came back.
    const now = this.now();
    for (const { op } of this.outbox) {
      // After a full refresh nothing local is left, so every op still queued is replayed.
      if (fresh || overwritten.has(`${op.table}/${op.id}`)) applyOp(w, op, this.userId, now);
    }
    this.meta = { ...this.meta, since: res.seq };
    this.pendingSince = res.seq;
    this.pendingAck = Math.max(this.pendingAck ?? 0, res.lastMid);
    // Rows this copy no longer has may still be on disk (another tab wrote them); a full refresh replaces them all.
    if (fresh) this.pendingClear = true;
    this.persist(w);
    this.emit();
    if (res.rejected.length) {
      this.onRejected(res.rejected.map((r) => r.error));
      // A refused change was already applied here, and the server sends nothing back for it
      // (nothing changed there). Take everything afresh so this copy matches the server again.
      this.resetNext = true;
      this.again = true;
    }
    if (this.outbox.length) this.again = true;
  }

  /** Stop syncing and writing. What is already on disk stays (signed out by the server, or another tab signed out). */
  async close(): Promise<void> {
    // Let queued writes land first, so a sign-in as the same user finds every unsent change.
    await this.flush().catch(() => {});
    this.shut();
  }

  private shut(): void {
    this.closed = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.listeners.clear();
  }

  /** Stop and delete the local copy (explicit sign-out). */
  async wipe(): Promise<void> {
    this.shut();
    // An in-flight write could otherwise land after the deletion; the persistence refuses it once cleared.
    await this.persistence.clear();
  }
}
