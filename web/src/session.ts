// Who is signed in, and the store that goes with them.

import { dropPush, renewPush } from './push';
import { useSyncExternalStore } from 'react';
import type { SyncRequest, SyncResponse } from '@todont/shared';
import { ApiError, get, type InstanceInfo, type Me } from './api';
import { Data } from './data';
import { deleteDatabase, idbPersistence, memoryPersistence, type OutboxEntry } from './store/idb';
import { OfflineError, Store, UnauthorizedError, type SyncLock } from './store/store';
import { COLLAPSED_KEY, resetCollapsedSections } from './collapse';
import { TZ_SENT_KEY } from './keys';
import { toast } from './ui/toasts';

export interface Session {
  phase: 'loading' | 'signed-out' | 'signed-in' | 'unreachable';
  instance: InstanceInfo | null;
  me: Me | null;
  store: Store | null;
}

let session: Session = { phase: 'loading', instance: null, me: null, store: null };
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};
function set(next: Partial<Session>): void {
  session = { ...session, ...next };
  for (const fn of listeners) fn();
}

export function useSession(): Session {
  return useSyncExternalStore(subscribe, () => session);
}
export function getStore(): Store {
  if (!session.store) throw new Error('Not signed in');
  return session.store;
}
export function getMe(): Me {
  return session.me!;
}

const transport = async (req: SyncRequest): Promise<SyncResponse> => {
  let res: Response;
  try {
    res = await fetch('/api/sync', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(req) });
  } catch {
    throw new OfflineError('offline');
  }
  if (res.status === 401) throw new UnauthorizedError('signed out');
  if (!res.ok) throw new Error(((await res.json().catch(() => null)) as any)?.error ?? `The server answered ${res.status}`);
  return (await res.json()) as SyncResponse;
};

let socket: WebSocket | null = null;
let socketRetry = 1000;
let socketTimer: ReturnType<typeof setTimeout> | null = null;

/** The live channel: the server says when to sync, so other devices' edits show up at once. */
function connectLive(): void {
  if (!session.store || socket) return;
  const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/live`;
  const ws = (socket = new WebSocket(url));
  let ping: ReturnType<typeof setInterval>;
  ws.onopen = () => {
    socketRetry = 1000;
    session.store?.requestSync();
    ping = setInterval(() => ws.readyState === 1 && ws.send('ping'), 30_000);
  };
  ws.onmessage = (e) => {
    if (e.data !== 'pong') session.store?.requestSync();
  };
  ws.onclose = () => {
    clearInterval(ping);
    // A replaced socket (new store, new sign-in) must not clear or reconnect over its successor.
    if (socket !== ws) return;
    socket = null;
    if (!session.store) return;
    socketTimer = setTimeout(connectLive, socketRetry);
    socketRetry = Math.min(socketRetry * 2, 60_000);
  };
  ws.onerror = () => ws.close();
}

const LAST_USER = 'todont.lastUser';

function lastUser(): Me | null {
  try {
    return JSON.parse(localStorage.getItem(LAST_USER) ?? 'null') as Me | null;
  } catch {
    return null;
  }
}

/**
 * Forget this browser's account-specific choices (signing out, or another
 * account signing in). The look (theme, accent) is kept: it is a choice about
 * this screen, and keeping it avoids a flash of the default look on the
 * sign-in page.
 */
function forgetAccount(): void {
  for (const key of [LAST_USER, TZ_SENT_KEY, COLLAPSED_KEY]) {
    try {
      localStorage.removeItem(key);
    } catch {
      // private browsing: nothing was kept
    }
  }
  resetCollapsedSections();
}

// ---- tabs --------------------------------------------------------------------
// Every tab of this site shares the database and the session cookie, so they
// tell each other what they did: ops they queued (shown at once in the others,
// even offline), syncs (the others drop those ops and fetch the result), and
// sign-out or sign-in (the others must not go on syncing as the old account).

type TabMessage =
  | { type: 'queued'; userId: string; entries: OutboxEntry[] }
  | { type: 'synced'; userId: string; lastMid: number }
  | { type: 'signed-out'; userId: string }
  | { type: 'signed-in'; userId: string };

const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('todont') : null;
const post = (m: TabMessage) => channel?.postMessage(m);

if (channel) {
  channel.onmessage = (e: MessageEvent<TabMessage>) => {
    const m = e.data;
    const mine = session.me?.user.id === m.userId;
    switch (m.type) {
      case 'queued':
        if (mine) session.store?.receiveQueued(m.entries);
        return;
      case 'synced':
        if (mine) session.store?.receiveSynced(m.lastMid);
        return;
      case 'signed-out':
        // The other tab deletes the data; just stop using it here.
        if (mine || session.phase !== 'signed-in') void leave();
        return;
      case 'signed-in':
        // A tab still starting up finds out who is signed in by itself.
        if (session.phase === 'loading' || (session.phase === 'signed-in' && mine)) return;
        if (session.phase === 'signed-in') {
          // Another account now owns the cookie: syncing this one's client id with it would mix accounts.
          void leave().then(() => location.reload());
        } else void boot();
        return;
    }
  };
}

/** Lets only one tab of an account sync at a time. Without Web Locks the server's mid check still keeps ops from applying twice. */
function syncLock(userId: string): SyncLock {
  const locks = typeof navigator !== 'undefined' ? (navigator as any).locks : undefined;
  if (!locks?.request) return (fn) => fn();
  return (fn) => locks.request(`todont-sync-${userId}`, fn);
}

async function startStore(me: Me): Promise<Store> {
  const persistence = 'indexedDB' in globalThis ? idbPersistence(me.user.id) : memoryPersistence();
  const store = new Store(me.user.id, persistence, transport, Date.now, { lock: syncLock(me.user.id) });
  store.onRejected = (errors) => toast(errors.length === 1 ? `A change was not saved: ${errors[0]}` : `${errors.length} changes were not saved: ${errors[0]}`, { kind: 'error' });
  store.onUnauthorized = () => void leave();
  store.onQueued = (entries) => post({ type: 'queued', userId: me.user.id, entries });
  store.onSynced = (lastMid) => post({ type: 'synced', userId: me.user.id, lastMid });
  await store.init();
  return store;
}

function stopLive(): void {
  if (socketTimer) clearTimeout(socketTimer);
  socketTimer = null;
  socket?.close();
}

/**
 * Go to the sign-in screen and keep everything on disk: the server ended the
 * session, or another tab signed out or in. Unsent changes stay queued and go
 * out once the same account signs in again.
 */
async function leave(): Promise<void> {
  const store = session.store;
  set({ phase: 'signed-out', me: null, store: null });
  stopLive();
  await store?.close();
}

/** Bring up the store for `me`, replacing any store this tab already has. */
async function open(me: Me, instance: InstanceInfo | null): Promise<Store> {
  const old = session.store;
  if (old) {
    set({ store: null });
    stopLive();
    await old.close();
  }
  const store = await startStore(me);
  set({ phase: 'signed-in', instance, me, store });
  connectLive();
  return store;
}

/** Work out who is signed in and bring up their data. Called at start and after login. */
export async function boot(): Promise<void> {
  const again = session.phase === 'signed-out';
  let instance: InstanceInfo | null = null;
  let me: Me;
  try {
    instance = await get<InstanceInfo>('/api/instance');
    me = await get<Me>('/api/me');
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) {
      // Signed out by the server (expired or revoked). The local copy stays, so
      // that unsent changes go out when the same account signs in again; a
      // different account signing in deletes it (below).
      await leave();
      set({ instance });
      return;
    }
    // No connection: open with the data already on this device, if there is any.
    const cached = lastUser();
    if (cached) {
      const store = await open(cached, instance);
      store.requestSync(3000);
      return;
    }
    set({ phase: 'unreachable', instance });
    return;
  }
  const prev = lastUser();
  if (prev && prev.user.id !== me.user.id) {
    // Someone else signed in on this browser: the previous account's data must not stay behind.
    if (session.store) await leave();
    forgetAccount();
    if ('indexedDB' in globalThis) await deleteDatabase(prev.user.id);
    await dropPush();
  } else if (again) void renewPush();
  localStorage.setItem(LAST_USER, JSON.stringify(me));
  const store = session.store?.userId === me.user.id && !session.store.closed ? session.store : await open(me, instance);
  set({ instance });
  post({ type: 'signed-in', userId: me.user.id });
  void store.sync();
}

/** Changes on this device that the server has not got yet, from every tab. */
export async function unsentChanges(): Promise<number> {
  return (await session.store?.pendingCount()) ?? 0;
}

/** Explicit sign-out: end the session and delete this account's local data, unsent changes included. */
export async function signOut(): Promise<void> {
  // This browser gets no more notifications for the account, and Settings says so after the next sign-in.
  await Promise.race([dropPush(), new Promise((r) => setTimeout(r, 3000))]);
  try {
    await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' });
  } catch {
    // Offline: the session is dropped locally and stays valid on the server until it is revoked there.
  }
  const store = session.store;
  const userId = session.me?.user.id ?? store?.userId;
  set({ phase: 'signed-out', me: null, store: null });
  stopLive();
  if (userId) post({ type: 'signed-out', userId });
  // The local copy belongs to the account; do not leave it on a shared computer.
  await store?.wipe();
  forgetAccount();
}

export async function refreshMe(): Promise<Me> {
  const me = await get<Me>('/api/me');
  localStorage.setItem(LAST_USER, JSON.stringify(me));
  set({ me });
  return me;
}

// ---- reading data in components --------------------------------------------

let cache: { store: Store; version: number; data: Data } | null = null;

export function useData(): Data {
  const store = getStore();
  const version = useSyncExternalStore(store.subscribe, store.getVersion);
  if (!cache || cache.store !== store || cache.version !== version) cache = { store, version, data: new Data(store.tables, store.userId) };
  return cache.data;
}

/** The current view of the data outside of rendering (event handlers, actions). */
export function data(): Data {
  const store = getStore();
  if (!cache || cache.store !== store || cache.version !== store.version) cache = { store, version: store.version, data: new Data(store.tables, store.userId) };
  return cache.data;
}

export function useSyncStatus() {
  const store = getStore();
  useSyncExternalStore(store.subscribe, store.getVersion);
  return store.status;
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => session.store?.requestSync());
  window.addEventListener('focus', () => session.store?.requestSync());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      session.store?.requestSync();
      connectLive();
    }
  });
  // A safety net in case the live channel is blocked.
  setInterval(() => document.visibilityState === 'visible' && session.store?.requestSync(), 120_000);
}
