import type { Context, MiddlewareHandler } from 'hono';
import { bad, HttpError, type Env } from '../env';
import { randomToken, sha256 } from '../db';
import { getInstance, requestOrigin } from './instance';

export type SessionKind = 'web' | 'app' | 'api' | 'oauth';

export interface Auth {
  userId: string;
  userName: string;
  isAdmin: boolean;
  sessionId: string;
  kind: SessionKind;
  /** 'rw' or 'ro'. */
  scope: string;
}

export type AppEnv = { Bindings: Env; Variables: { auth: Auth } };
export type Ctx = Context<AppEnv>;

export const COOKIE = 'todont_session';
const PREFIX: Record<SessionKind, string> = { web: 'tds_', app: 'tda_', api: 'tdp_', oauth: 'tdo_' };
const DAY = 86_400_000;
const WEB_TTL = 180 * DAY;

export interface NewSession {
  id: string;
  token: string;
  refreshToken?: string;
  expiresAt: number | null;
}

export async function createSession(
  env: Env,
  userId: string,
  kind: SessionKind,
  opts: { name?: string; scope?: string; clientId?: string; ttl?: number | null; refresh?: boolean } = {},
): Promise<NewSession> {
  const now = Date.now();
  const token = PREFIX[kind] + randomToken();
  const id = randomToken(12);
  const ttl = opts.ttl === undefined ? (kind === 'web' ? WEB_TTL : null) : opts.ttl;
  const expiresAt = ttl ? now + ttl : null;
  const refreshToken = opts.refresh ? 'tdr_' + randomToken() : undefined;
  await env.DB
    .prepare(
      `INSERT INTO sessions (hash, id, userId, kind, name, scope, clientId, refreshHash, createdAt, lastUsedAt, expiresAt)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9, ?10)`,
    )
    .bind(
      await sha256(token), id, userId, kind, opts.name ?? '', opts.scope ?? 'rw', opts.clientId ?? null,
      refreshToken ? await sha256(refreshToken) : null, now, expiresAt,
    )
    .run();
  return { id, token, refreshToken, expiresAt };
}

/**
 * Over https the cookie is named with the __Host- prefix, which browsers only accept
 * from this exact host with Secure and Path=/: a sibling subdomain can't plant one.
 * (Plain http, for local development, can't use the prefix.)
 */
function cookieName(req: Request): string {
  return new URL(req.url).protocol === 'https:' ? `__Host-${COOKIE}` : COOKIE;
}

export function sessionCookie(token: string | null, req: Request): string {
  const secure = new URL(req.url).protocol === 'https:' ? '; Secure' : '';
  const name = cookieName(req);
  return token
    ? `${name}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(WEB_TTL / 1000)}${secure}`
    : `${name}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`;
}

function readCookie(req: Request, name: string): string | null {
  for (const part of (req.headers.get('cookie') ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return v.join('=');
  }
  return null;
}

/** Resolve the request's credentials, or null if there are none that work. */
export async function authenticate(env: Env, req: Request): Promise<Auth | null> {
  const header = req.headers.get('authorization');
  const bearer = header?.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : null;
  // A WebSocket cannot set headers from a browser, so the app may pass ?token=.
  const query = req.headers.get('upgrade') === 'websocket' ? new URL(req.url).searchParams.get('token') : null;
  const cookie = readCookie(req, cookieName(req));
  const token = bearer || query || cookie;
  if (!token) return null;

  const row = await env.DB
    .prepare(
      `SELECT s.id, s.userId, s.kind, s.scope, s.lastUsedAt, s.expiresAt, u.name, u.isAdmin
       FROM sessions s JOIN users u ON u.id = s.userId AND u.deletedAt IS NULL WHERE s.hash = ?1`,
    )
    .bind(await sha256(token))
    .first<{ id: string; userId: string; kind: SessionKind; scope: string; lastUsedAt: number; expiresAt: number | null; name: string; isAdmin: number }>();
  const now = Date.now();
  if (!row || (row.expiresAt && row.expiresAt < now)) return null;
  // Feed and inbound-mail tokens open one door each, not the API.
  if (row.scope !== 'rw' && row.scope !== 'ro') return null;

  // Cookies ride along on cross-site requests; only accept writes from our own pages.
  if (!bearer && !query && req.method !== 'GET' && req.method !== 'HEAD') {
    const origin = requestOrigin(req);
    if (origin !== new URL(req.url).origin && !(await getInstance(env)).origins.includes(origin)) {
      throw new HttpError(403, 'Cross-site request refused');
    }
  }

  if (now - row.lastUsedAt > 3_600_000) {
    // Sliding expiry for browser sessions; a note of use for the rest.
    await env.DB
      .prepare('UPDATE sessions SET lastUsedAt = ?1, expiresAt = CASE WHEN kind = ?3 THEN ?4 ELSE expiresAt END WHERE id = ?2')
      .bind(now, row.id, 'web', now + WEB_TTL)
      .run();
  }
  return { userId: row.userId, userName: row.name, isAdmin: !!row.isAdmin, sessionId: row.id, kind: row.kind, scope: row.scope };
}

/** Routes behind this need a login. `write` also refuses read-only tokens. */
export function requireAuth(opts: { admin?: boolean } = {}): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const auth = await authenticate(c.env, c.req.raw);
    if (!auth) bad('Not signed in', 401, 'unauthorized');
    // An AI assistant's token is for /mcp only, where per-project access is enforced. Everywhere
    // else it could read hidden projects, lift its own limits or share projects.
    if (auth.kind === 'oauth') bad('This token is only for the MCP endpoint', 403);
    if (opts.admin && !auth.isAdmin) bad('Admins only', 403);
    // Tokens issued to other programs manage data, not the account itself.
    if (opts.admin && auth.kind === 'api') bad('Sign in to do this', 403);
    if (auth.scope === 'ro' && c.req.method !== 'GET' && c.req.method !== 'HEAD') bad('This token is read-only', 403);
    c.set('auth', auth);
    await next();
  };
}

/** Account-management routes: a real login only, not a token handed to a script. */
export function interactiveOnly(c: Ctx): void {
  const k = c.get('auth').kind;
  if (k !== 'web' && k !== 'app') bad('Sign in to do this', 403);
}
