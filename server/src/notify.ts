// What happens after a write: reminders are re-timed, the people who can see
// the change are told to sync, link titles are fetched and webhooks called.

import { plainText, type NotifyEvent, type SettingsData } from '@todont/shared';
import type { Env } from './env';
import type { ActivityEntry, ApplyResult } from './sync/engine';
import { pushToUser } from './webpush';
import { recomputeReminders } from './reminders';
import { unfurlRows } from './unfurl';
import { deliverWebhooks } from './api/webhooks';

export async function pokeUsers(env: Env, userIds: Iterable<string>): Promise<void> {
  const ids = [...new Set(userIds)];
  if (!ids.length) return;
  try {
    await env.HUB.get(env.HUB.idFromName('hub')).poke(ids, 0);
  } catch (e) {
    console.error('poke failed', e);
  }
}

export async function pokeProjects(env: Env, projectIds: Iterable<string>, alsoUsers: Iterable<string> = []): Promise<void> {
  const users = new Set(alsoUsers);
  const projects = [...new Set(projectIds)];
  if (projects.length) {
    // Deleted memberships count too: someone just removed has to hear about it.
    const res = await env.DB
      .prepare('SELECT DISTINCT userId FROM members WHERE projectId IN (SELECT value FROM json_each(?1))')
      .bind(JSON.stringify(projects))
      .all<{ userId: string }>();
    for (const r of res.results) users.add(r.userId);
  }
  await pokeUsers(env, users);
}

/**
 * Follow-up work for a set of applied ops. Reminder times are settled before
 * this returns (the caller's response should already show them); the rest
 * runs after the response has gone out.
 */
export async function afterWrite(
  env: Env,
  ctx: { waitUntil(p: Promise<unknown>): void },
  userId: string,
  result: ApplyResult,
): Promise<void> {
  if (!result.wrote) return;
  if (result.timezoneChanged) {
    const own = await env.DB.prepare('SELECT DISTINCT taskId FROM reminders WHERE userId = ?1 AND deletedAt IS NULL').bind(userId).all<{ taskId: string }>();
    for (const r of own.results) result.remindTasks.add(r.taskId);
  }
  if (result.remindTasks.size) {
    for (const u of await recomputeReminders(env, [...result.remindTasks])) result.users.add(u);
  }
  ctx.waitUntil(
    (async () => {
      await pokeProjects(env, result.projects, result.users);
      if (result.textChanged.length) {
        const s = await env.DB.prepare('SELECT data FROM settings WHERE id = ?1').bind(userId).first<{ data: string }>();
        const changed = await unfurlRows(env, result.textChanged, JSON.parse(s?.data ?? '{}') as SettingsData);
        if (changed.size) await pokeProjects(env, changed);
      }
      if (result.activity.length) {
        await notifyEvents(env, userId, result.activity);
        await deliverWebhooks(env, userId, result.activity);
      }
    })().catch((e) => console.error('afterWrite failed', e)),
  );
}

const NOTIFIED = new Set([
  'comment.added', 'task.assigned', 'task.completed', 'task.uncompleted', 'task.added', 'project.archived',
  'member.added', 'member.left', 'member.removed',
]);

/**
 * Tell other people about what `actorId` just did, as push notifications,
 * according to each person's own choices (settings.notify, and the per-project
 * switches on their membership). Nobody is told about their own actions, and
 * people without a registered device are skipped before any lookups are made.
 */
export async function notifyEvents(env: Env, actorId: string, events: ActivityEntry[]): Promise<number> {
  const relevant = events.filter((e) => NOTIFIED.has(e.kind) && e.projectId);
  if (!relevant.length) return 0;
  const db = env.DB;
  const projectIds = [...new Set(relevant.map((e) => e.projectId!))];
  const extraUsers = [...new Set(relevant.map((e) => (e.extra as { userId?: string } | undefined)?.userId).filter((u): u is string => !!u))];

  // Everyone who could be told: members of these projects (and anyone just
  // removed from one) who have a device to notify.
  const people = await db
    .prepare(
      `SELECT u.id AS userId, m.projectId, m.notifyAdded, m.notifyCompleted, s.data
       FROM users u
       LEFT JOIN members m ON m.userId = u.id AND m.deletedAt IS NULL AND m.projectId IN (SELECT value FROM json_each(?1))
       LEFT JOIN settings s ON s.id = u.id
       WHERE u.id <> ?3 AND u.deletedAt IS NULL AND u.id IN (SELECT userId FROM push_endpoints)
         AND (m.projectId IS NOT NULL OR u.id IN (SELECT value FROM json_each(?2)))`,
    )
    .bind(JSON.stringify(projectIds), JSON.stringify(extraUsers), actorId)
    .all<{ userId: string; projectId: string | null; notifyAdded: number | null; notifyCompleted: number | null; data: string | null }>();
  if (!people.results.length) return 0;

  const taskIds = [...new Set(relevant.map((e) => e.taskId).filter((t): t is string => !!t))];
  const [tasks, commenters, projects, names] = await db.batch([
    db.prepare('SELECT id, createdBy, assigneeId FROM tasks WHERE id IN (SELECT value FROM json_each(?1))').bind(JSON.stringify(taskIds)),
    db.prepare('SELECT DISTINCT taskId, userId FROM comments WHERE deletedAt IS NULL AND taskId IN (SELECT value FROM json_each(?1))').bind(JSON.stringify(taskIds)),
    db.prepare('SELECT id, name FROM projects WHERE id IN (SELECT value FROM json_each(?1))').bind(JSON.stringify(projectIds)),
    db.prepare('SELECT id, name FROM users WHERE id IN (SELECT value FROM json_each(?1))').bind(JSON.stringify([actorId, ...extraUsers])),
  ]);
  const taskById = new Map((tasks!.results as { id: string; createdBy: string; assigneeId: string | null }[]).map((t) => [t.id, t]));
  const projectName = new Map((projects!.results as { id: string; name: string }[]).map((p) => [p.id, p.name]));
  const userName = new Map((names!.results as { id: string; name: string }[]).map((u) => [u.id, u.name]));
  const involved = new Map<string, Set<string>>();
  for (const t of taskById.values()) involved.set(t.id, new Set([t.createdBy, ...(t.assigneeId ? [t.assigneeId] : [])]));
  const discussing = new Map<string, Set<string>>();
  for (const c of commenters!.results as { taskId: string; userId: string }[]) {
    if (!discussing.has(c.taskId)) discussing.set(c.taskId, new Set());
    discussing.get(c.taskId)!.add(c.userId);
  }

  const prefs = new Map<string, Partial<Record<NotifyEvent, boolean>>>();
  const memberOf = new Map<string, { notifyAdded: boolean; notifyCompleted: boolean }>();
  for (const p of people.results) {
    prefs.set(p.userId, (JSON.parse(p.data ?? '{}') as SettingsData).notify ?? {});
    if (p.projectId) memberOf.set(`${p.projectId}:${p.userId}`, { notifyAdded: !!p.notifyAdded, notifyCompleted: !!p.notifyCompleted });
  }
  const wants = (userId: string, key: NotifyEvent) => prefs.has(userId) && prefs.get(userId)![key] !== false;
  const members = (projectId: string) => [...memberOf.keys()].filter((k) => k.startsWith(`${projectId}:`)).map((k) => k.slice(projectId.length + 1));

  const actor = userName.get(actorId) ?? 'Someone';
  let sent = 0;
  for (const e of relevant) {
    const projectId = e.projectId!;
    const project = projectName.get(projectId) ?? 'a project';
    const task = `"${plainText(e.title)}"`;
    const target = (e.extra as { userId?: string; assigneeId?: string } | undefined) ?? {};
    const out = new Map<string, string>(); // user -> title
    const tell = (users: Iterable<string>, key: NotifyEvent | null, title: string) => {
      for (const u of users) {
        // About a task or comment: only people who can still see the project. (Someone removed is told about that.)
        if (!e.kind.startsWith('member.') && !memberOf.has(`${projectId}:${u}`)) continue;
        if (u !== actorId && !out.has(u) && (key === null ? prefs.has(u) : wants(u, key))) out.set(u, title);
      }
    };
    const near = e.taskId ? (involved.get(e.taskId) ?? new Set<string>()) : new Set<string>();
    switch (e.kind) {
      case 'comment.added':
        if (e.taskId) tell([...near, ...(discussing.get(e.taskId) ?? [])], 'comments', `${actor} commented on ${task}`);
        else tell(members(projectId), 'comments', `${actor} commented on ${project}`);
        break;
      case 'task.assigned':
        if (target.assigneeId) tell([target.assigneeId], 'assigned', `${actor} assigned you ${task}`);
        break;
      case 'task.completed':
        tell(near, 'completed', `${actor} completed ${task}`);
        tell(members(projectId).filter((u) => memberOf.get(`${projectId}:${u}`)!.notifyCompleted), null, `${actor} completed ${task}`);
        break;
      case 'task.uncompleted':
        tell(near, 'uncompleted', `${actor} reopened ${task}`);
        break;
      case 'task.added':
        tell(members(projectId).filter((u) => memberOf.get(`${projectId}:${u}`)!.notifyAdded), null, `${actor} added ${task}`);
        break;
      case 'project.archived':
        tell(members(projectId), 'projectArchived', `${actor} archived ${project}`);
        break;
      case 'member.added':
        if (target.userId) tell([target.userId], 'memberAdded', `${actor} added you to ${project}`);
        tell(members(projectId), 'memberAdded', `${actor} added ${userName.get(target.userId ?? '') ?? 'someone'} to ${project}`);
        break;
      case 'member.left':
        tell(members(projectId), 'memberLeft', `${actor} left ${project}`);
        break;
      case 'member.removed':
        if (target.userId) tell([target.userId], 'memberRemoved', `${actor} removed you from ${project}`);
        tell(members(projectId), 'memberRemoved', `${actor} removed ${userName.get(target.userId ?? '') ?? 'someone'} from ${project}`);
        break;
    }
    for (const [userId, title] of out) {
      sent += await pushToUser(env, userId, {
        type: 'event', event: e.kind, title, body: e.kind.startsWith('project.') || e.kind.startsWith('member.') ? '' : project,
        projectId, ...(e.taskId ? { taskId: e.taskId } : {}),
      });
    }
  }
  return sent;
}
