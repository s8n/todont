// Reminders. A reminder row says when (a fixed local date-time, or so many
// minutes before the task is due); fireAt is that moment as an instant, kept
// up to date here whenever the task or the reminder changes. The cron tick
// sends whatever has come due.

import { addDays, formatDue, localParts, plainText, zonedToUtc, type SettingsData } from '@todont/shared';
import type { Env } from './env';
import { BUMP_SEQ, SEQ, getMeta, setMeta } from './db';
import { pushToUser } from './webpush';

const MIN = 60_000;

function fireTime(
  r: { kind: string; at: string | null; minutesBefore: number | null },
  task: { dueDate: string | null; dueTime: string | null; completedAt: number | null; deletedAt: number | null },
  tz: string | undefined,
): number | null {
  if (task.completedAt || task.deletedAt) return null;
  if (r.kind === 'at') return r.at ? zonedToUtc(r.at.slice(0, 10), r.at.slice(11, 16), tz) : null;
  if (!task.dueDate) return null;
  // A task due on a day without a time counts as due at 09:00.
  return zonedToUtc(task.dueDate, task.dueTime ?? '09:00', tz) - (r.minutesBefore ?? 0) * MIN;
}

/** Recompute fireAt for the reminders of these tasks. Returns the users affected. */
export async function recomputeReminders(env: Env, taskIds: string[]): Promise<Set<string>> {
  const users = new Set<string>();
  if (!taskIds.length) return users;
  const res = await env.DB
    .prepare(
      `SELECT r.id, r.userId, r.kind, r.at, r.minutesBefore, r.fireAt, r.firedAt,
              t.dueDate, t.dueTime, t.completedAt, t.deletedAt AS taskDeletedAt, s.data
       FROM reminders r JOIN tasks t ON t.id = r.taskId LEFT JOIN settings s ON s.id = r.userId
       WHERE r.deletedAt IS NULL AND r.taskId IN (SELECT value FROM json_each(?1))`,
    )
    .bind(JSON.stringify(taskIds))
    .all<Record<string, any>>();
  const now = Date.now();
  const changes: { id: string; fireAt: number | null; firedAt: number | null }[] = [];
  for (const r of res.results) {
    const tz = (JSON.parse(r.data ?? '{}') as SettingsData).timezone;
    const fireAt = fireTime(r as any, { ...(r as any), deletedAt: r.taskDeletedAt }, tz);
    if (fireAt === r.fireAt) continue;
    // Moved into the future: it may fire again. Already past: do not fire late.
    const firedAt = fireAt !== null && fireAt <= now - 5 * MIN ? now : null;
    changes.push({ id: r.id, fireAt, firedAt });
    users.add(r.userId);
  }
  if (changes.length) {
    await env.DB.batch([
      env.DB.prepare(BUMP_SEQ),
      env.DB
        .prepare(
          `UPDATE reminders SET
             fireAt = (SELECT j.value ->> 'fireAt' FROM json_each(?1) j WHERE j.value ->> 'id' = reminders.id),
             firedAt = (SELECT j.value ->> 'firedAt' FROM json_each(?1) j WHERE j.value ->> 'id' = reminders.id),
             updatedAt = ?2, seq = ${SEQ}
           WHERE id IN (SELECT j.value ->> 'id' FROM json_each(?1) j)`,
        )
        .bind(JSON.stringify(changes), now),
    ]);
  }
  return users;
}

interface Due {
  userId: string;
  taskId: string;
  projectId: string;
  title: string;
  dueDate: string | null;
  dueTime: string | null;
  reminderId?: string;
}

/** The cron tick: send every reminder that has come due since the last tick. */
export async function runReminders(env: Env, now = Date.now()): Promise<{ sent: number; users: string[] }> {
  const db = env.DB;
  const last = Math.max((await getMeta<number>(db, 'reminderTick')) ?? now - MIN, now - 15 * MIN);
  const due: Due[] = [];

  const explicit = await db
    .prepare(
      `SELECT r.id AS reminderId, r.userId, r.taskId, t.projectId, t.title, t.dueDate, t.dueTime
       FROM reminders r JOIN tasks t ON t.id = r.taskId
       WHERE r.fireAt <= ?1 AND r.fireAt > ?2 AND r.firedAt IS NULL AND r.deletedAt IS NULL
         AND t.deletedAt IS NULL AND t.completedAt IS NULL
         AND t.projectId IN (SELECT projectId FROM members m WHERE m.userId = r.userId AND m.deletedAt IS NULL)
         AND t.projectId NOT IN (SELECT id FROM projects WHERE archivedAt IS NOT NULL)
       LIMIT 200`,
    )
    .bind(now, now - 86_400_000)
    .all<Due>();
  due.push(...explicit.results);

  // Automatic reminders: timed tasks, for users who have a device to notify.
  const users = await db
    .prepare('SELECT DISTINCT p.userId, s.data FROM push_endpoints p LEFT JOIN settings s ON s.id = p.userId')
    .all<{ userId: string; data: string | null }>();
  for (const u of users.results) {
    // One account's odd settings must not stop everyone else's reminders.
    try {
    const settings = JSON.parse(u.data ?? '{}') as SettingsData;
    const lead = settings.autoReminder === undefined ? 0 : settings.autoReminder;
    if (lead === null) continue;
    const from = localParts(settings.timezone, last + lead * MIN);
    const to = localParts(settings.timezone, now + lead * MIN);
    const auto = await db
      .prepare(
        `SELECT ?1 AS userId, t.id AS taskId, t.projectId, t.title, t.dueDate, t.dueTime FROM tasks t
         WHERE t.dueTime IS NOT NULL AND t.deletedAt IS NULL AND t.completedAt IS NULL
           AND (t.dueDate || 'T' || t.dueTime) > ?2 AND (t.dueDate || 'T' || t.dueTime) <= ?3
           AND (t.assigneeId IS NULL OR t.assigneeId = ?1)
           AND t.projectId IN (SELECT projectId FROM members WHERE userId = ?1 AND deletedAt IS NULL)
           AND t.projectId NOT IN (SELECT id FROM projects WHERE archivedAt IS NOT NULL)
           AND NOT EXISTS (SELECT 1 FROM reminders r WHERE r.taskId = t.id AND r.userId = ?1 AND r.deletedAt IS NULL)
         LIMIT 50`,
      )
      .bind(u.userId, `${from.date}T${from.time}`, `${to.date}T${to.time}`)
      .all<Due>();
    due.push(...auto.results);
    } catch (e) {
      console.error('automatic reminders failed for a user', u.userId, e);
    }
  }

  let sent = 0;
  const tz = new Map(users.results.map((u) => [u.userId, (JSON.parse(u.data ?? '{}') as SettingsData).timezone]));
  for (const d of due) {
    const today = localParts(tz.get(d.userId), now).date;
    const when = d.dueDate ? formatDue(d.dueDate, today, d.dueTime) : '';
    sent += await pushToUser(env, d.userId, {
      type: 'reminder',
      title: plainText(d.title),
      body: when ? `Due ${when.charAt(0).toLowerCase()}${when.slice(1)}` : 'Reminder',
      taskId: d.taskId,
      projectId: d.projectId,
    });
  }

  const fired = due.filter((d) => d.reminderId).map((d) => d.reminderId!);
  const stmts: D1PreparedStatement[] = [];
  if (fired.length) {
    stmts.push(
      db.prepare(BUMP_SEQ),
      db
        .prepare(`UPDATE reminders SET firedAt = ?1, updatedAt = ?1, seq = ${SEQ} WHERE id IN (SELECT value FROM json_each(?2))`)
        .bind(now, JSON.stringify(fired)),
    );
  }
  if (stmts.length) await db.batch(stmts);
  await setMeta(db, 'reminderTick', now);
  return { sent, users: [...new Set(due.filter((d) => d.reminderId).map((d) => d.userId))] };
}

export { addDays };
