// Who is signed in, and the store that goes with them.

import { useSyncExternalStore } from 'react';
import type { SyncRequest, SyncResponse } from '@todont/shared';
import { ApiError, get, type InstanceInfo, type Me } from './api';
import { Data } from './data';
import { idbPersistence, memoryPersistence } from './store/idb';
import { OfflineError, Store, UnauthorizedError } from './store/store';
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
    socket = null;
    if (!session.store) return;
    socketTimer = setTimeout(connectLive, socketRetry);
    socketRetry = Math.min(socketRetry * 2, 60_000);
  };
  ws.onerror = () => ws.close();
}

const LAST_USER = 'todont.lastUser';

async function startStore(me: Me): Promise<Store> {
  const persistence = 'indexedDB' in globalThis ? idbPersistence(me.user.id) : memoryPersistence();
  const store = new Store(me.user.id, persistence, transport);
  store.onRejected = (errors) => toast(errors.length === 1 ? `A change was not saved: ${errors[0]}` : `${errors.length} changes were not saved: ${errors[0]}`, { kind: 'error' });
  store.onUnauthorized = () => void signedOut();
  await store.init();
  return store;
}

async function signedOut(): Promise<void> {
  socket?.close();
  if (socketTimer) clearTimeout(socketTimer);
  const store = session.store;
  set({ phase: 'signed-out', me: null, store: null });
  // The local copy belongs to the account; do not leave it on a shared computer.
  await store?.wipe();
  localStorage.removeItem(LAST_USER);
}

/** Work out who is signed in and bring up their data. Called at start and after login. */
export async function boot(): Promise<void> {
  let instance: InstanceInfo | null = null;
  try {
    instance = await get<InstanceInfo>('/api/instance');
    const me = await get<Me>('/api/me');
    localStorage.setItem(LAST_USER, JSON.stringify(me));
    const store = await startStore(me);
    set({ phase: 'signed-in', instance, me, store });
    void store.sync();
    connectLive();
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) {
      set({ phase: 'signed-out', instance, me: null, store: null });
      return;
    }
    // No connection: open with the data already on this device, if there is any.
    const cached = localStorage.getItem(LAST_USER);
    if (cached) {
      const me = JSON.parse(cached) as Me;
      const store = await startStore(me);
      set({ phase: 'signed-in', instance, me, store });
      store.requestSync(3000);
      connectLive();
      return;
    }
    set({ phase: 'unreachable', instance });
  }
}

export async function signOut(): Promise<void> {
  try {
    await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' });
  } catch {
    // Offline: the session is dropped locally and stays valid on the server until it is revoked there.
  }
  await signedOut();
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
