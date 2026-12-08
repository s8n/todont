// What happens after a write: reminders are re-timed, the people who can see
// the change are told to sync, link titles are fetched and webhooks called.

import type { SettingsData } from '@todont/shared';
import type { Env } from './env';
import type { ApplyResult } from './sync/engine';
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
      if (result.activity.length) await deliverWebhooks(env, userId, result.activity);
    })().catch((e) => console.error('afterWrite failed', e)),
  );
}
