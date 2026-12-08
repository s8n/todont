import { getInstance } from '../auth/instance';
import { Hono } from 'hono';
import type { SyncRequest, SyncResponse } from '@todont/shared';
import { bad } from '../env';
import { requireAuth, authenticate, type AppEnv } from '../auth/session';
import { applyOps, pull } from '../sync/engine';
import { afterWrite } from '../notify';

export const sync = new Hono<AppEnv>();

/** Push local changes and pull remote ones in one round trip. */
sync.post('/sync', requireAuth(), async (c) => {
  const a = c.get('auth');
  const body = await c.req.json<SyncRequest>();
  const ops = Array.isArray(body.ops) ? body.ops : [];
  if (ops.length > 1000) bad('Too many ops in one request; send at most 1000');
  if (typeof body.clientId !== 'string' || !body.clientId || body.clientId.length > 100) bad('clientId is missing');
  for (const o of ops) {
    if (typeof o?.mid !== 'number' || !o.op) bad('Each op needs a mutation id');
  }
  const result = await applyOps(c.env, a.userId, ops, { clientId: body.clientId });
  await afterWrite(c.env, c.executionCtx, a.userId, result);
  const p = await pull(c.env, a.userId, Number(body.since) || 0);
  const res: SyncResponse = { ...p, lastMid: result.lastMid, rejected: result.rejected };
  return c.json(res);
});

/** WebSocket that says "sync" whenever something the user can see has changed. */
sync.get('/live', async (c) => {
  if (c.req.header('upgrade') !== 'websocket') bad('Expected a WebSocket', 426);
  const a = await authenticate(c.env, c.req.raw);
  if (!a) bad('Not signed in', 401, 'unauthorized');
  // A browser opens WebSockets with cookies from any page; only our own pages may listen.
  const origin = c.req.header('origin');
  if (a.kind === 'web' && origin && origin !== new URL(c.req.url).origin && !(await getInstance(c.env)).origins.includes(origin)) bad('Cross-site request refused', 403);
  const headers = new Headers(c.req.raw.headers);
  headers.set('x-todont-user', a.userId);
  return c.env.HUB.get(c.env.HUB.idFromName('hub')).fetch(new Request('https://hub/live', { headers }));
});
