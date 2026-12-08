// Instance administration that is not about accounts: backups.

import { Hono } from 'hono';
import { bad } from '../env';
import { randomToken, sha256, getMeta } from '../db';
import { interactiveOnly, requireAuth, type AppEnv } from '../auth/session';
import { writeBackup } from '../housekeeping';

export const admin = new Hono<AppEnv>();

admin.get('/admin/backups', requireAuth({ admin: true }), async (c) => {
  if (!c.env.FILES) return c.json({ enabled: false, backups: [] });
  const list = await c.env.FILES.list({ prefix: 'backups/' });
  return c.json({
    enabled: true,
    lastAt: await getMeta<number>(c.env.DB, 'backupAt'),
    backups: list.objects.map((o) => ({ name: o.key.slice('backups/'.length), size: o.size, at: o.uploaded.getTime() })).sort((a, b) => b.at - a.at),
  });
});

admin.post('/admin/backups', requireAuth({ admin: true }), async (c) => {
  const key = await writeBackup(c.env);
  if (!key) bad('This instance has no file storage configured', 501, 'no_files');
  return c.json({ name: key.slice('backups/'.length) });
});

admin.get('/admin/backups/:name', requireAuth({ admin: true }), async (c) => {
  if (!c.env.FILES) bad('This instance has no file storage configured', 501, 'no_files');
  const name = c.req.param('name');
  if (!/^[\w.-]+$/.test(name)) bad('No such backup', 404);
  const obj = await c.env.FILES.get(`backups/${name}`);
  if (!obj) bad('No such backup', 404);
  return new Response(obj.body, { headers: { 'Content-Type': 'application/gzip', 'Content-Disposition': `attachment; filename="${name}"` } });
});

/** The user's private address for email-to-task. Asking again replaces it. */
admin.post('/email-address', requireAuth(), async (c) => {
  interactiveOnly(c);
  const a = c.get('auth');
  const token = 'tdm_' + randomToken(18);
  const now = Date.now();
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM sessions WHERE userId = ?1 AND scope = 'email'").bind(a.userId),
    c.env.DB
      .prepare("INSERT INTO sessions (hash, id, userId, kind, name, scope, createdAt, lastUsedAt) VALUES (?1, ?2, ?3, 'api', 'Email to task', 'email', ?4, ?4)")
      .bind(await sha256(token), randomToken(12), a.userId, now),
  ]);
  return c.json({ localPart: `add+${token}` });
});
