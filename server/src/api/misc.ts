// Activity log, completion statistics, push subscriptions, attachments.

import { Hono } from 'hono';
import { newId, todayIn, addDays, type SettingsData } from '@todont/shared';
import { bad } from '../env';
import { interactiveOnly, requireAuth, type AppEnv } from '../auth/session';
import { getVapid, pushToUser } from '../webpush';
import { BUMP_SEQ, SEQ, randomToken } from '../db';

export const misc = new Hono<AppEnv>();

const MINE = '(SELECT projectId FROM members WHERE userId = ?1 AND deletedAt IS NULL)';

/** Newest first. ?projectId= ?taskId= ?kind= ?before=<id> ?limit= */
misc.get('/activity', requireAuth(), async (c) => {
  const a = c.get('auth');
  const q = c.req.query();
  const where = [`a.projectId IN ${MINE}`];
  const binds: unknown[] = [a.userId];
  const add = (sql: string, v: unknown) => {
    binds.push(v);
    where.push(sql.replace('?', `?${binds.length}`));
  };
  if (q.projectId) add('a.projectId = ?', q.projectId);
  if (q.taskId) add('a.taskId = ?', q.taskId);
  if (q.kind) add('a.kind = ?', q.kind);
  if (q.before) add('a.id < ?', Number(q.before));
  const limit = Math.max(1, Math.min(Math.floor(Number(q.limit)) || 50, 200));
  const res = await c.env.DB
    .prepare(
      `SELECT a.id, a.at, a.userId, a.projectId, a.taskId, a.kind, a.title, a.extra,
              (SELECT deletedAt FROM tasks t WHERE t.id = a.taskId) AS taskDeletedAt
       FROM activity a WHERE ${where.join(' AND ')} ORDER BY a.id DESC LIMIT ${limit}`,
    )
    .bind(...binds)
    .all<Record<string, any>>();
  return c.json({
    activity: res.results.map((r) => ({ ...r, extra: r.extra ? JSON.parse(r.extra) : null })),
    more: res.results.length === limit,
  });
});

/** Tasks the user completed per day, for the last ?days= days (default 28). */
misc.get('/stats', requireAuth(), async (c) => {
  const a = c.get('auth');
  const days = Math.min(Math.max(Number(c.req.query('days')) || 28, 1), 366);
  const s = await c.env.DB.prepare('SELECT data FROM settings WHERE id = ?1').bind(a.userId).first<{ data: string }>();
  const tz = c.req.query('tz') || (JSON.parse(s?.data ?? '{}') as SettingsData).timezone;
  const today = todayIn(tz);
  const from = addDays(today, -(days - 1));
  const res = await c.env.DB
    .prepare("SELECT at, projectId FROM activity WHERE userId = ?1 AND kind = 'task.completed' AND at > ?2")
    .bind(a.userId, Date.now() - (days + 1) * 86_400_000)
    .all<{ at: number; projectId: string | null }>();
  const byDay = new Map<string, number>();
  const byProject = new Map<string, number>();
  for (const r of res.results) {
    const d = todayIn(tz, r.at);
    if (d < from) continue;
    byDay.set(d, (byDay.get(d) ?? 0) + 1);
    if (r.projectId) byProject.set(r.projectId, (byProject.get(r.projectId) ?? 0) + 1);
  }
  const out = [];
  for (let i = 0; i < days; i++) {
    const d = addDays(from, i);
    out.push({ date: d, completed: byDay.get(d) ?? 0 });
  }
  return c.json({ today, days: out, byProject: [...byProject].map(([projectId, completed]) => ({ projectId, completed })) });
});

// ---- account pictures ----------------------------------------------------------

const MAX_AVATAR = 256 * 1024;

/** Set the account picture: raw image body, at most 256 kB. Clients shrink it first. */
misc.put('/me/avatar', requireAuth(), async (c) => {
  interactiveOnly(c);
  const a = c.get('auth');
  const mime = (c.req.header('content-type') ?? '').split(';')[0]!.trim();
  if (!/^image\/(jpeg|png|webp)$/.test(mime)) bad('The picture must be a JPEG, PNG or WebP image', 415);
  const data = await c.req.arrayBuffer();
  if (!data.byteLength) bad('The picture is empty');
  if (data.byteLength > MAX_AVATAR) bad('The picture can be at most 256 kB', 413);
  const now = Date.now();
  await c.env.DB.batch([
    c.env.DB.prepare(BUMP_SEQ),
    c.env.DB
      .prepare('INSERT INTO avatars (userId, mime, data, updatedAt) VALUES (?1, ?2, ?3, ?4) ON CONFLICT (userId) DO UPDATE SET mime = excluded.mime, data = excluded.data, updatedAt = excluded.updatedAt')
      .bind(a.userId, mime, data, now),
    c.env.DB.prepare(`UPDATE users SET avatarAt = ?1, updatedAt = ?1, seq = ${SEQ} WHERE id = ?2`).bind(now, a.userId),
  ]);
  // Everyone sees everyone's picture.
  c.executionCtx.waitUntil(c.env.HUB.get(c.env.HUB.idFromName('hub')).pokeAll().catch(() => {}));
  return c.json({ ok: true, avatarAt: now });
});

misc.delete('/me/avatar', requireAuth(), async (c) => {
  interactiveOnly(c);
  const a = c.get('auth');
  const now = Date.now();
  await c.env.DB.batch([
    c.env.DB.prepare(BUMP_SEQ),
    c.env.DB.prepare('DELETE FROM avatars WHERE userId = ?1').bind(a.userId),
    c.env.DB.prepare(`UPDATE users SET avatarAt = NULL, updatedAt = ?1, seq = ${SEQ} WHERE id = ?2`).bind(now, a.userId),
  ]);
  c.executionCtx.waitUntil(c.env.HUB.get(c.env.HUB.idFromName('hub')).pokeAll().catch(() => {}));
  return c.json({ ok: true });
});

/** Anyone signed in can see anyone's picture. `?v=` is only there to defeat caches when it changes. */
misc.get('/users/:id/avatar', requireAuth(), async (c) => {
  const row = await c.env.DB.prepare('SELECT mime, data FROM avatars WHERE userId = ?1').bind(c.req.param('id')).first<{ mime: string; data: ArrayBuffer | number[] }>();
  if (!row) bad('No picture', 404);
  return new Response(new Uint8Array(row.data as ArrayBuffer), {
    headers: { 'Content-Type': row.mime, 'Cache-Control': 'private, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff' },
  });
});

// ---- push --------------------------------------------------------------------

misc.get('/push/key', requireAuth(), async (c) => c.json({ publicKey: (await getVapid(c.env)).publicKey }));

/** Register this device. kind is 'webpush' (browser) or 'unifiedpush' (Android). */
misc.post('/push', requireAuth(), async (c) => {
  // Only the apps register devices: an endpoint from a script's token would keep receiving
  // notifications (task titles, names) after that token is revoked.
  interactiveOnly(c);
  const a = c.get('auth');
  const b = await c.req.json<{ kind?: string; endpoint?: string; p256dh?: string; auth?: string }>();
  if (typeof b.endpoint !== 'string' || !b.endpoint.startsWith('https://')) bad('endpoint must be an https URL');
  if (typeof b.p256dh !== 'string' || typeof b.auth !== 'string') bad('p256dh and auth are needed');
  await c.env.DB
    .prepare(
      `INSERT INTO push_endpoints (id, userId, sessionId, kind, endpoint, p256dh, auth, createdAt) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
       ON CONFLICT (endpoint) DO UPDATE SET sessionId = excluded.sessionId, p256dh = excluded.p256dh,
         auth = excluded.auth, failures = 0
       WHERE push_endpoints.userId = excluded.userId`,
    )
    .bind(newId(), a.userId, a.sessionId, b.kind === 'unifiedpush' ? 'unifiedpush' : 'webpush', b.endpoint, b.p256dh, b.auth, Date.now())
    .run();
  return c.json({ ok: true });
});

misc.delete('/push', requireAuth(), async (c) => {
  const { endpoint } = await c.req.json<{ endpoint?: string }>();
  await c.env.DB.prepare('DELETE FROM push_endpoints WHERE endpoint = ?1 AND userId = ?2').bind(endpoint ?? '', c.get('auth').userId).run();
  return c.json({ ok: true });
});

misc.post('/push/test', requireAuth(), async (c) => {
  const sent = await pushToUser(c.env, c.get('auth').userId, { type: 'test', title: 'todont', body: 'Notifications are working.' });
  return c.json({ sent });
});

// ---- attachments ---------------------------------------------------------------

const MAX_UPLOAD = 25 * 1024 * 1024;

/** Upload a file: raw body, ?name=. The returned object goes into a comment's `attachment`. */
misc.post('/files', requireAuth(), async (c) => {
  if (!c.env.FILES) bad('This instance has no file storage configured', 501, 'no_files');
  const a = c.get('auth');
  const name = (c.req.query('name') ?? 'file').replace(/[\/\\\x00-\x1f]/g, '_').slice(0, 200) || 'file';
  const size = Number(c.req.header('content-length') ?? 0);
  if (!size) bad('Content-Length is needed', 411);
  if (size > MAX_UPLOAD) bad('Files can be at most 25 MB', 413);
  const mime = (c.req.header('content-type') ?? 'application/octet-stream').split(';')[0]!.trim();
  const key = `att/${a.userId}/${randomToken(12)}/${name}`;
  await c.env.FILES.put(key, c.req.raw.body, { httpMetadata: { contentType: mime } });
  return c.json({ key, name, size, mime });
});

misc.get('/files/*', requireAuth(), async (c) => {
  if (!c.env.FILES) bad('This instance has no file storage configured', 501, 'no_files');
  const a = c.get('auth');
  const key = decodeURIComponent(new URL(c.req.url).pathname.replace(/^\/api\/files\//, ''));
  // Readable by the uploader, and by anyone in a project where it is attached.
  if (!key.startsWith(`att/${a.userId}/`)) {
    const ok = await c.env.DB
      .prepare(`SELECT 1 FROM comments WHERE deletedAt IS NULL AND attachment ->> 'key' = ?2 AND projectId IN ${MINE}`)
      .bind(a.userId, key)
      .first();
    if (!ok) bad('No such file', 404);
  }
  const obj = await c.env.FILES.get(key);
  if (!obj) bad('No such file', 404);
  const mime = obj.httpMetadata?.contentType ?? 'application/octet-stream';
  const inline = /^(image\/(png|jpeg|gif|webp|avif)|application\/pdf|audio\/|video\/|text\/plain)/.test(mime);
  const name = key.split('/').pop()!;
  return new Response(obj.body, {
    headers: {
      'Content-Type': mime,
      'Content-Length': String(obj.size),
      'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(name)}`,
      // Uploaded files never get to run as part of the app.
      'Content-Security-Policy': "sandbox; default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'",
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, max-age=86400',
    },
  });
});

/** A secret URL that serves the user's dated tasks as a calendar feed. */
misc.post('/calendar-feed', requireAuth(), async (c) => {
  interactiveOnly(c);
  const { createSession } = await import('../auth/session');
  const a = c.get('auth');
  await c.env.DB.prepare("DELETE FROM sessions WHERE userId = ?1 AND scope = 'ical'").bind(a.userId).run();
  const s = await createSession(c.env, a.userId, 'api', { name: 'Calendar feed', scope: 'ical' });
  return c.json({ path: `/cal/${s.token}.ics` });
});
