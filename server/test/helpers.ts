import { env, exports } from 'cloudflare:workers';
import { newId, type Op, type SyncResponse } from '@todont/shared';
import { createUser } from '../src/auth/routes';
import { createSession } from '../src/auth/session';
import type { Env } from '../src/env';

export const E = env as unknown as Env;

export interface TestUser {
  id: string;
  name: string;
  token: string;
  clientId: string;
  mid: number;
  since: number;
  inboxId: string;
}

let userCounter = 0;

/** Storage is shared by the tests of a file, so names get a suffix to stay unique. */
export async function makeUser(base: string, isAdmin = false): Promise<TestUser> {
  const id = newId();
  const name = `${base}-${++userCounter}-${id.slice(0, 4)}`;
  await createUser(E, { id, name, isAdmin }, Date.now());
  const s = await createSession(E, id, 'app');
  const inbox = await E.DB.prepare('SELECT id FROM projects WHERE ownerId = ?1 AND isInbox = 1').bind(id).first<{ id: string }>();
  return { id, name, token: s.token, clientId: newId(), mid: 0, since: 0, inboxId: inbox!.id };
}

export async function api(user: TestUser | null, method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Response> {
  return (exports as any).default.fetch(
    new Request(`https://todont.test${path}`, {
      method,
      headers: {
        ...(user ? { Authorization: `Bearer ${user.token}` } : {}),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    }),
  );
}

export async function json<T = any>(user: TestUser | null, method: string, path: string, body?: unknown): Promise<T> {
  const res = await api(user, method, path, body);
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status}: ${text}`);
  return JSON.parse(text) as T;
}

/** Push ops as this user's client and pull; keeps the client's cursor up to date. */
export async function syncOps(user: TestUser, ...ops: Op[]): Promise<SyncResponse> {
  const res = await json<SyncResponse>(user, 'POST', '/api/sync', {
    clientId: user.clientId,
    since: user.since,
    ops: ops.map((op) => ({ mid: ++user.mid, op })),
  });
  user.since = res.seq;
  return res;
}

export const put = (table: Op['table'], id: string, fields: Record<string, unknown>): Op => ({ op: 'put', table, id, fields });
export const del = (table: Op['table'], id: string): Op => ({ op: 'del', table, id });

export async function rows<T = any>(sql: string, ...binds: unknown[]): Promise<T[]> {
  return (await E.DB.prepare(sql).bind(...binds).all<T>()).results;
}
