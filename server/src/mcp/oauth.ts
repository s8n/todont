// OAuth 2.1 for MCP clients: discovery documents, dynamic client
// registration, the authorization-code grant with PKCE, and refresh tokens.
//
// The consent screen is a page of the web app (/oauth/authorize). It asks
// /api/oauth/client what is being requested and posts the user's decision to
// /api/oauth/approve, which hands back the redirect carrying the code.

import { Hono } from 'hono';
import { bad } from '../env';
import type { Env } from '../env';
import { b64url, randomToken, sha256 } from '../db';
import { createSession, interactiveOnly, requireAuth, type AppEnv } from '../auth/session';
import { fetchable } from '../unfurl';

const HOUR = 3_600_000;
const ACCESS_TTL = HOUR;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, MCP-Protocol-Version',
};

function origin(req: Request): string {
  return new URL(req.url).origin;
}

interface Client {
  id: string;
  name: string;
  redirectUris: string[];
}

function isLoopback(u: URL): boolean {
  return u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '[::1]';
}

function validRedirect(uri: unknown): uri is string {
  if (typeof uri !== 'string') return false;
  try {
    const u = new URL(uri);
    // https, loopback http for local apps, or an app's own scheme.
    if (u.protocol === 'https:') return true;
    if (u.protocol === 'http:') return isLoopback(u);
    return !['javascript:', 'data:', 'file:', 'vbscript:', 'blob:'].includes(u.protocol);
  } catch {
    return false;
  }
}

/** Exact match, except that a loopback redirect may use any port (RFC 8252). */
function redirectAllowed(client: Client, uri: string): boolean {
  if (client.redirectUris.includes(uri)) return true;
  try {
    const u = new URL(uri);
    if (!isLoopback(u)) return false;
    return client.redirectUris.some((r) => {
      const x = new URL(r);
      return isLoopback(x) && x.protocol === u.protocol && x.hostname === u.hostname && x.pathname === u.pathname;
    });
  } catch {
    return false;
  }
}

async function getClient(env: Env, id: string): Promise<Client | null> {
  const row = await env.DB.prepare('SELECT * FROM oauth_clients WHERE id = ?1').bind(id).first<{ id: string; name: string; redirectUris: string; createdAt: number }>();
  if (row && (!id.startsWith('https://') || Date.now() - row.createdAt < 24 * HOUR)) {
    return { id: row.id, name: row.name, redirectUris: JSON.parse(row.redirectUris) };
  }
  // A client id that is an https URL names a metadata document describing the client.
  if (!id.startsWith('https://') || !fetchable(id)) return null;
  try {
    const res = await fetch(id, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(5000) });
    if (!res.ok) return null;
    // The same limits as registration: a small document with a few short redirect URIs.
    const raw = await res.text();
    if (raw.length > 16_384) return null;
    const doc = JSON.parse(raw) as { client_id?: string; client_name?: string; redirect_uris?: unknown[] };
    if (doc.client_id !== id || !Array.isArray(doc.redirect_uris)) return null;
    if (doc.redirect_uris.length > 10 || doc.redirect_uris.some((u) => typeof u !== 'string' || u.length > 2000)) return null;
    const client: Client = { id, name: String(doc.client_name ?? new URL(id).hostname).slice(0, 100), redirectUris: doc.redirect_uris.filter(validRedirect) };
    if (!client.redirectUris.length) return null;
    await env.DB
      .prepare(
        `INSERT INTO oauth_clients (id, name, redirectUris, createdAt) VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT (id) DO UPDATE SET name = excluded.name, redirectUris = excluded.redirectUris, createdAt = excluded.createdAt`,
      )
      .bind(id, client.name, JSON.stringify(client.redirectUris), Date.now())
      .run();
    return client;
  } catch {
    return null;
  }
}

/** 'read' gives a read-only grant; anything that includes 'write' is read-write. */
function grantScope(requested: string | undefined): { scope: 'ro' | 'rw'; label: string } {
  const parts = (requested ?? '').split(/\s+/).filter(Boolean);
  return parts.length && !parts.includes('write') ? { scope: 'ro', label: 'read' } : { scope: 'rw', label: 'read write' };
}

// ---- discovery (public, mounted at the root) -----------------------------------

export const oauthPublic = new Hono<AppEnv>();

oauthPublic.options('*', () => new Response(null, { status: 204, headers: CORS }));

const resourceMetadata = (c: any) => {
  const o = origin(c.req.raw);
  return c.json(
    { resource: `${o}/mcp`, authorization_servers: [o], scopes_supported: ['read', 'write'], bearer_methods_supported: ['header'], resource_name: c.env.INSTANCE_NAME || 'todont' },
    200,
    CORS,
  );
};
oauthPublic.get('/.well-known/oauth-protected-resource', resourceMetadata);
oauthPublic.get('/.well-known/oauth-protected-resource/mcp', resourceMetadata);

const serverMetadata = (c: any) => {
  const o = origin(c.req.raw);
  return c.json(
    {
      issuer: o,
      authorization_endpoint: `${o}/oauth/authorize`,
      token_endpoint: `${o}/oauth/token`,
      registration_endpoint: `${o}/oauth/register`,
      revocation_endpoint: `${o}/oauth/revoke`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      scopes_supported: ['read', 'write'],
      client_id_metadata_document_supported: true,
    },
    200,
    CORS,
  );
};
oauthPublic.get('/.well-known/oauth-authorization-server', serverMetadata);
oauthPublic.get('/.well-known/oauth-authorization-server/mcp', serverMetadata);
oauthPublic.get('/.well-known/openid-configuration', serverMetadata);

oauthPublic.post('/oauth/register', async (c) => {
  // Anyone may register, so keep what one request can store small.
  if (Number(c.req.header('content-length') ?? 0) > 16_384) return c.json({ error: 'invalid_client_metadata', error_description: 'Too large' }, 413, CORS);
  const body = await c.req.json<{ client_name?: string; redirect_uris?: unknown[] }>().catch(() => ({}) as any);
  if (Array.isArray(body.redirect_uris) && (body.redirect_uris.length > 10 || body.redirect_uris.some((u: unknown) => typeof u !== 'string' || u.length > 2000))) {
    return c.json({ error: 'invalid_redirect_uri', error_description: 'At most 10 redirect URIs of 2000 characters' }, 400, CORS);
  }
  const uris = Array.isArray(body.redirect_uris) ? body.redirect_uris.filter(validRedirect) : [];
  if (!uris.length || uris.length !== body.redirect_uris?.length) {
    return c.json({ error: 'invalid_redirect_uri', error_description: 'redirect_uris must be https, loopback http, or an app scheme' }, 400, CORS);
  }
  const id = 'mcp_' + randomToken(16);
  const name = String(body.client_name ?? 'MCP client').slice(0, 100);
  await c.env.DB
    .prepare('INSERT INTO oauth_clients (id, name, redirectUris, createdAt) VALUES (?1, ?2, ?3, ?4)')
    .bind(id, name, JSON.stringify(uris), Date.now())
    .run();
  return c.json(
    {
      client_id: id,
      client_name: name,
      redirect_uris: uris,
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      client_id_issued_at: Math.floor(Date.now() / 1000),
    },
    201,
    CORS,
  );
});

function tokenError(c: any, error: string, description: string, status = 400) {
  return c.json({ error, error_description: description }, status, { ...CORS, 'Cache-Control': 'no-store' });
}

oauthPublic.post('/oauth/token', async (c) => {
  const type = c.req.header('content-type') ?? '';
  const p: Record<string, string> = type.includes('json')
    ? await c.req.json()
    : Object.fromEntries([...(await c.req.formData()).entries()].map(([k, v]) => [k, String(v)]));
  const env = c.env;
  const now = Date.now();

  if (p.grant_type === 'authorization_code') {
    const row = await env.DB
      .prepare('DELETE FROM oauth_codes WHERE hash = ?1 RETURNING *')
      .bind(await sha256(p.code ?? ''))
      .first<{ clientId: string; userId: string; redirectUri: string; scope: string; challenge: string; expiresAt: number }>();
    if (!row || row.expiresAt < now) return tokenError(c, 'invalid_grant', 'The code is unknown or has expired');
    if (row.clientId !== p.client_id) return tokenError(c, 'invalid_grant', 'The code was issued to another client');
    if (p.redirect_uri && row.redirectUri !== p.redirect_uri) return tokenError(c, 'invalid_grant', 'redirect_uri does not match');
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(p.code_verifier ?? '')));
    if (!p.code_verifier || b64url(digest) !== row.challenge) return tokenError(c, 'invalid_grant', 'The PKCE verifier does not match');
    const client = await getClient(env, row.clientId);
    const s = await createSession(env, row.userId, 'oauth', { name: client?.name ?? 'MCP client', scope: row.scope, clientId: row.clientId, ttl: ACCESS_TTL, refresh: true });
    return c.json(
      { access_token: s.token, token_type: 'Bearer', expires_in: ACCESS_TTL / 1000, refresh_token: s.refreshToken, scope: row.scope === 'ro' ? 'read' : 'read write' },
      200,
      { ...CORS, 'Cache-Control': 'no-store' },
    );
  }

  if (p.grant_type === 'refresh_token') {
    const access = 'tdo_' + randomToken();
    const refresh = 'tdr_' + randomToken();
    // Rotate both tokens in place; the old refresh token stops working.
    const row = await env.DB
      .prepare(
        `UPDATE sessions SET hash = ?1, refreshHash = ?2, expiresAt = ?3, lastUsedAt = ?4
         WHERE refreshHash = ?5 AND kind = 'oauth' AND (?6 = '' OR clientId = ?6) RETURNING scope`,
      )
      .bind(await sha256(access), await sha256(refresh), now + ACCESS_TTL, now, await sha256(p.refresh_token ?? ''), p.client_id ?? '')
      .first<{ scope: string }>();
    if (!row) return tokenError(c, 'invalid_grant', 'The refresh token is unknown or was revoked');
    return c.json(
      { access_token: access, token_type: 'Bearer', expires_in: ACCESS_TTL / 1000, refresh_token: refresh, scope: row.scope === 'ro' ? 'read' : 'read write' },
      200,
      { ...CORS, 'Cache-Control': 'no-store' },
    );
  }
  return tokenError(c, 'unsupported_grant_type', 'Use authorization_code or refresh_token');
});

oauthPublic.post('/oauth/revoke', async (c) => {
  const p = Object.fromEntries([...(await c.req.formData()).entries()].map(([k, v]) => [k, String(v)]));
  const h = await sha256(p.token ?? '');
  await c.env.DB.prepare("DELETE FROM sessions WHERE kind = 'oauth' AND (hash = ?1 OR refreshHash = ?1)").bind(h).run();
  return new Response(null, { status: 200, headers: CORS });
});

// ---- consent (signed-in web app, mounted under /api) ------------------------------

export const oauthApi = new Hono<AppEnv>();

interface AuthorizeParams {
  client_id?: string;
  redirect_uri?: string;
  response_type?: string;
  scope?: string;
  state?: string;
  code_challenge?: string;
  code_challenge_method?: string;
  resource?: string;
}

async function checkRequest(env: Env, p: AuthorizeParams): Promise<{ client: Client; scope: 'ro' | 'rw'; label: string }> {
  const client = p.client_id ? await getClient(env, p.client_id) : null;
  if (!client) bad('This app is not registered with this instance', 400, 'invalid_client');
  if (!p.redirect_uri || !redirectAllowed(client, p.redirect_uri)) bad('The redirect address is not one this app registered', 400, 'invalid_redirect');
  if (p.response_type !== 'code') bad('Only the authorization-code flow is supported', 400);
  if (!p.code_challenge || (p.code_challenge_method ?? 'plain') !== 'S256') bad('The app must use PKCE with S256', 400);
  return { client, ...grantScope(p.scope) };
}

/** What the consent screen shows. */
oauthApi.post('/oauth/client', requireAuth(), async (c) => {
  interactiveOnly(c);
  const p = await c.req.json<AuthorizeParams>();
  const { client, scope } = await checkRequest(c.env, p);
  let host = '';
  try {
    host = new URL(p.redirect_uri!).host;
  } catch {
    host = '';
  }
  return c.json({ name: client.name, redirectHost: host || p.redirect_uri, scope, user: c.get('auth').userName });
});

/** The user's decision. Returns where to send the browser. */
oauthApi.post('/oauth/approve', requireAuth(), async (c) => {
  interactiveOnly(c);
  const p = await c.req.json<AuthorizeParams & { approve?: boolean; readOnly?: boolean }>();
  const { client, scope } = await checkRequest(c.env, p);
  const url = new URL(p.redirect_uri!);
  if (p.state) url.searchParams.set('state', p.state);
  if (!p.approve) {
    url.searchParams.set('error', 'access_denied');
    return c.json({ redirect: url.toString() });
  }
  const code = randomToken(24);
  await c.env.DB
    .prepare('INSERT INTO oauth_codes (hash, clientId, userId, redirectUri, scope, challenge, resource, expiresAt) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)')
    .bind(await sha256(code), client.id, c.get('auth').userId, p.redirect_uri, p.readOnly ? 'ro' : scope, p.code_challenge, p.resource ?? null, Date.now() + 5 * 60_000)
    .run();
  url.searchParams.set('code', code);
  url.searchParams.set('iss', origin(c.req.raw));
  return c.json({ redirect: url.toString() });
});
