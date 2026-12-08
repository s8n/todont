// Webhooks: a user registers a URL and gets a signed POST for each thing that
// happens in the projects they can see.

import { Hono } from 'hono';
import { newId } from '@todont/shared';
import { bad, type Env } from '../env';
import { randomToken } from '../db';
import { interactiveOnly, requireAuth, type AppEnv } from '../auth/session';
import type { ActivityEntry } from '../sync/engine';
import { fetchable } from '../unfurl';

async function sign(secret: string, body: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body)));
  return [...sig].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function deliverWebhooks(env: Env, actorId: string, events: ActivityEntry[]): Promise<void> {
  const projects = [...new Set(events.map((e) => e.projectId).filter((p): p is string => !!p))];
  if (!projects.length) return;
  const hooks = await env.DB
    .prepare(
      `SELECT w.id, w.url, w.secret, w.failures, m.projectId FROM webhooks w
       JOIN members m ON m.userId = w.userId AND m.deletedAt IS NULL
       WHERE m.projectId IN (SELECT value FROM json_each(?1))`,
    )
    .bind(JSON.stringify(projects))
    .all<{ id: string; url: string; secret: string; failures: number; projectId: string }>();
  if (!hooks.results.length) return;
  const byHook = new Map<string, { url: string; secret: string; projects: Set<string> }>();
  for (const h of hooks.results) {
    let e = byHook.get(h.id);
    if (!e) byHook.set(h.id, (e = { url: h.url, secret: h.secret, projects: new Set() }));
    e.projects.add(h.projectId);
  }
  const now = Date.now();
  await Promise.all(
    [...byHook.entries()].map(async ([id, h]) => {
      const mine = events.filter((e) => e.projectId && h.projects.has(e.projectId));
      const body = JSON.stringify({ at: now, userId: actorId, events: mine });
      let ok = false;
      try {
        const res = await fetch(h.url, {
          method: 'POST',
          signal: AbortSignal.timeout(5000),
          headers: { 'Content-Type': 'application/json', 'X-Todont-Signature': await sign(h.secret, body) },
          body,
        });
        ok = res.ok;
        await res.body?.cancel();
      } catch {
        ok = false;
      }
      // A hook that keeps failing is switched off by removing it.
      await env.DB
        .prepare(ok ? 'UPDATE webhooks SET failures = 0 WHERE id = ?1 AND failures > 0' : 'UPDATE webhooks SET failures = failures + 1 WHERE id = ?1')
        .bind(id)
        .run();
    }),
  );
  await env.DB.prepare('DELETE FROM webhooks WHERE failures >= 50').run();
}

export const webhooks = new Hono<AppEnv>();

webhooks.get('/webhooks', requireAuth(), async (c) => {
  const r = await c.env.DB
    .prepare('SELECT id, url, createdAt, failures FROM webhooks WHERE userId = ?1 ORDER BY createdAt')
    .bind(c.get('auth').userId)
    .all();
  return c.json({ webhooks: r.results });
});

webhooks.post('/webhooks', requireAuth(), async (c) => {
  interactiveOnly(c);
  const { url } = await c.req.json<{ url?: string }>();
  if (typeof url !== 'string' || !url.startsWith('https://') || !fetchable(url)) bad('The URL must be a public https address');
  const id = newId();
  const secret = randomToken(24);
  await c.env.DB
    .prepare('INSERT INTO webhooks (id, userId, url, secret, createdAt) VALUES (?1, ?2, ?3, ?4, ?5)')
    .bind(id, c.get('auth').userId, url, secret, Date.now())
    .run();
  return c.json({ id, url, secret });
});

webhooks.delete('/webhooks/:id', requireAuth(), async (c) => {
  interactiveOnly(c);
  await c.env.DB.prepare('DELETE FROM webhooks WHERE id = ?1 AND userId = ?2').bind(c.req.param('id'), c.get('auth').userId).run();
  return c.json({ ok: true });
});
