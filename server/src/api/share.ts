// Sharing a project with other accounts on this instance.

import { Hono } from 'hono';
import { memberId } from '@todont/shared';
import { bad, type Env } from '../env';
import { BUMP_SEQ, SEQ } from '../db';
import { interactiveOnly, requireAuth, type AppEnv } from '../auth/session';
import { touchProject } from '../sync/engine';
import { notifyEvents, pokeProjects, pokeUsers } from '../notify';

export const share = new Hono<AppEnv>();
share.use('/projects/*', requireAuth());
// Who can see a project, and who owns it, is decided by a signed-in person, not a script's token.
share.use('/projects/*', async (c, next) => {
  if (c.req.method !== 'GET') interactiveOnly(c);
  await next();
});

async function membership(env: Env, projectId: string, userId: string) {
  return env.DB
    .prepare(
      `SELECT m.role, p.isInbox, p.ownerId, p.name FROM members m JOIN projects p ON p.id = m.projectId AND p.deletedAt IS NULL
       WHERE m.projectId = ?1 AND m.userId = ?2 AND m.deletedAt IS NULL`,
    )
    .bind(projectId, userId)
    .first<{ role: string; isInbox: number; ownerId: string; name: string }>();
}

/** Add someone to a project. Any member may; the inbox cannot be shared. */
share.post('/projects/:id/members', async (c) => {
  const a = c.get('auth');
  const projectId = c.req.param('id');
  const body = await c.req.json<{ userId?: string; name?: string }>();
  const mine = await membership(c.env, projectId, a.userId);
  if (!mine) bad('No such project', 404);
  if (mine.isInbox) bad('The inbox cannot be shared', 409);
  const db = c.env.DB;
  const user = await db
    .prepare('SELECT id, name FROM users WHERE deletedAt IS NULL AND (id = ?1 OR lower(name) = lower(?2))')
    .bind(body.userId ?? '', (body.name ?? '').trim())
    .first<{ id: string; name: string }>();
  if (!user) bad('No such user on this instance', 404);
  const now = Date.now();
  const order = await db.prepare('SELECT coalesce(max(sortOrder), 0) + 1 AS n FROM members WHERE userId = ?1 AND deletedAt IS NULL').bind(user.id).first<{ n: number }>();
  await db.batch([
    db.prepare(BUMP_SEQ),
    db
      .prepare(
        `INSERT INTO members (id, seq, updatedAt, deletedAt, projectId, userId, role, sortOrder, joinedAt)
         VALUES (?1, ${SEQ}, ?2, NULL, ?3, ?4, 'member', ?5, ?2)
         ON CONFLICT (id) DO UPDATE SET deletedAt = NULL, seq = excluded.seq, updatedAt = excluded.updatedAt,
           role = CASE WHEN members.deletedAt IS NULL THEN members.role ELSE 'member' END,
           sortOrder = CASE WHEN members.deletedAt IS NULL THEN members.sortOrder ELSE excluded.sortOrder END`,
      )
      .bind(memberId(projectId, user.id), now, projectId, user.id, order?.n ?? 1),
    // Re-stamp the project so the new member's next pull carries all of it.
    ...touchProject(db, projectId, now),
    db
      .prepare("INSERT INTO activity (at, userId, projectId, kind, title, extra) VALUES (?1, ?2, ?3, 'member.added', ?4, ?5)")
      .bind(now, a.userId, projectId, mine.name, JSON.stringify({ userId: user.id })),
  ]);
  c.executionCtx.waitUntil(pokeProjects(c.env, [projectId]));
  c.executionCtx.waitUntil(notifyEvents(c.env, a.userId, [{ kind: 'member.added', projectId, taskId: null, title: mine.name, extra: { userId: user.id } }]).catch(() => 0));
  return c.json({ ok: true, userId: user.id, name: user.name });
});

/** Remove a member. The owner can remove anyone else; members can remove themselves. */
share.delete('/projects/:id/members/:userId', async (c) => {
  const a = c.get('auth');
  const projectId = c.req.param('id');
  const target = c.req.param('userId');
  const mine = await membership(c.env, projectId, a.userId);
  if (!mine) bad('No such project', 404);
  if (target === mine.ownerId) bad('The owner cannot be removed; hand the project over first', 409);
  if (target !== a.userId && mine.ownerId !== a.userId) bad('Only the owner can remove other members', 403);
  const now = Date.now();
  const db = c.env.DB;
  await db.batch([
    db.prepare(BUMP_SEQ),
    db.prepare(`UPDATE members SET deletedAt = ?1, updatedAt = ?1, seq = ${SEQ} WHERE id = ?2 AND deletedAt IS NULL`).bind(now, memberId(projectId, target)),
    db.prepare(`UPDATE tasks SET assigneeId = NULL, updatedAt = ?1, seq = ${SEQ} WHERE projectId = ?2 AND assigneeId = ?3`).bind(now, projectId, target),
    db
      .prepare(
        `UPDATE reminders SET deletedAt = ?1, updatedAt = ?1, seq = ${SEQ}
         WHERE deletedAt IS NULL AND userId = ?3 AND taskId IN (SELECT id FROM tasks WHERE projectId = ?2)`,
      )
      .bind(now, projectId, target),
    db
      .prepare("INSERT INTO activity (at, userId, projectId, kind, title, extra) VALUES (?1, ?2, ?3, 'member.removed', ?4, ?5)")
      .bind(now, a.userId, projectId, mine.name, JSON.stringify({ userId: target })),
  ]);
  c.executionCtx.waitUntil(pokeProjects(c.env, [projectId], [target]));
  if (target !== a.userId) {
    c.executionCtx.waitUntil(notifyEvents(c.env, a.userId, [{ kind: 'member.removed', projectId, taskId: null, title: mine.name, extra: { userId: target } }]).catch(() => 0));
  } else {
    c.executionCtx.waitUntil(notifyEvents(c.env, a.userId, [{ kind: 'member.left', projectId, taskId: null, title: mine.name }]).catch(() => 0));
  }
  return c.json({ ok: true });
});

/** Hand the project to another member. */
share.post('/projects/:id/owner', async (c) => {
  const a = c.get('auth');
  const projectId = c.req.param('id');
  const { userId } = await c.req.json<{ userId?: string }>();
  const mine = await membership(c.env, projectId, a.userId);
  if (!mine || mine.ownerId !== a.userId) bad('Only the owner can hand a project over', 403);
  if (mine.isInbox) bad('The inbox cannot change owner', 409);
  if (!userId || !(await membership(c.env, projectId, userId))) bad('The new owner must already be a member', 409);
  const now = Date.now();
  const db = c.env.DB;
  await db.batch([
    db.prepare(BUMP_SEQ),
    db.prepare(`UPDATE projects SET ownerId = ?1, updatedAt = ?2, seq = ${SEQ} WHERE id = ?3`).bind(userId, now, projectId),
    db.prepare(`UPDATE members SET role = 'owner', updatedAt = ?1, seq = ${SEQ} WHERE id = ?2`).bind(now, memberId(projectId, userId)),
    db.prepare(`UPDATE members SET role = 'member', updatedAt = ?1, seq = ${SEQ} WHERE id = ?2`).bind(now, memberId(projectId, a.userId)),
  ]);
  c.executionCtx.waitUntil(pokeProjects(c.env, [projectId]));
  return c.json({ ok: true });
});

export { pokeUsers };
