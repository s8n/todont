// Once a day: clear out what has expired, and write a backup if R2 is set up.

import type { Env } from './env';
import { BUMP_SEQ, SEQ, getMeta, setMeta } from './db';

const DAY = 86_400_000;
export const TOMBSTONE_DAYS = 90;

const SYNCED = ['users', 'settings', 'projects', 'members', 'sections', 'tasks', 'labels', 'filters', 'comments', 'reminders'];
const ALL_TABLES = [
  'meta', ...SYNCED, 'activity', 'credentials', 'recovery_codes', 'enroll_tokens', 'sessions', 'oauth_clients',
  'push_endpoints', 'webhooks', 'clients',
];

export async function cleanUp(env: Env, now = Date.now()): Promise<void> {
  const db = env.DB;
  const cutoff = now - TOMBSTONE_DAYS * DAY;
  // Clients that have not synced since before the oldest tombstone we keep
  // can no longer be told about deletions, so they are made to start over:
  // `floor` is the highest seq among the tombstones removed.
  // Comments and reminders of tasks about to be purged would otherwise outlive them, pointing at
  // nothing (a comment's attachment staying downloadable). Tombstone them first, so clients drop them too.
  await db.batch([
    db.prepare(BUMP_SEQ),
    ...['comments', 'reminders'].map((t) =>
      db
        .prepare(`UPDATE ${t} SET deletedAt = ?1, updatedAt = ?1, seq = ${SEQ} WHERE deletedAt IS NULL AND taskId IN (SELECT id FROM tasks WHERE deletedAt < ?2)`)
        .bind(now, cutoff),
    ),
  ]);
  const maxes = await db.batch(SYNCED.map((t) => db.prepare(`SELECT max(seq) AS s FROM ${t} WHERE deletedAt < ?1`).bind(cutoff)));
  const purged = Math.max(0, ...maxes.map((r) => Number((r.results[0] as { s: number | null }).s ?? 0)));
  const stmts = SYNCED.map((t) => db.prepare(`DELETE FROM ${t} WHERE deletedAt < ?1`).bind(cutoff));
  if (purged) stmts.push(db.prepare("UPDATE meta SET value = max(value, ?1) WHERE key = 'floor'").bind(purged));
  stmts.push(
    db.prepare('DELETE FROM challenges WHERE expiresAt < ?1').bind(now),
    db.prepare('DELETE FROM oauth_codes WHERE expiresAt < ?1').bind(now),
    db.prepare('DELETE FROM enroll_tokens WHERE expiresAt < ?1').bind(now - 30 * DAY),
    // Expired logins. An OAuth grant outlives its access token through its refresh token.
    db.prepare('DELETE FROM sessions WHERE expiresAt < ?1 AND refreshHash IS NULL').bind(now),
    db.prepare("DELETE FROM sessions WHERE kind = 'oauth' AND lastUsedAt < ?1").bind(now - 180 * DAY),
    db.prepare('DELETE FROM clients WHERE seenAt < ?1').bind(now - 365 * DAY),
    db.prepare('DELETE FROM link_titles WHERE fetchedAt < ?1').bind(now - 30 * DAY),
    // Devices whose sign-in is gone, and assistant registrations never used to sign in.
    db.prepare('DELETE FROM push_endpoints WHERE sessionId IS NOT NULL AND sessionId NOT IN (SELECT id FROM sessions)'),
    db.prepare("DELETE FROM oauth_clients WHERE id LIKE 'mcp_%' AND createdAt < ?1 AND id NOT IN (SELECT clientId FROM sessions WHERE clientId IS NOT NULL)").bind(now - DAY),
    db.prepare("DELETE FROM oauth_clients WHERE id LIKE 'https://%' AND createdAt < ?1 AND id NOT IN (SELECT clientId FROM sessions WHERE clientId IS NOT NULL)").bind(now - 30 * DAY),
  );
  await db.batch(stmts);
}

async function gzip(text: string): Promise<ArrayBuffer> {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Response(stream).arrayBuffer();
}

/** Dump every table to one gzipped JSON object in R2. Returns the object key. */
export async function writeBackup(env: Env, now = Date.now()): Promise<string | null> {
  if (!env.FILES) return null;
  const res = await env.DB.batch(ALL_TABLES.map((t) => env.DB.prepare(`SELECT * FROM ${t}`)));
  const tables: Record<string, unknown[]> = {};
  ALL_TABLES.forEach((t, i) => (tables[t] = res[i]!.results));
  const key = `backups/todont-${new Date(now).toISOString().replace(/[:.]/g, '-')}.json.gz`;
  await env.FILES.put(key, await gzip(JSON.stringify({ format: 'todont-backup', version: 1, at: now, tables })), {
    httpMetadata: { contentType: 'application/gzip' },
  });
  const keep = Math.max(1, Number(env.BACKUP_KEEP ?? 14) || 14);
  const list = await env.FILES.list({ prefix: 'backups/' });
  const old = list.objects.map((o) => o.key).sort().reverse().slice(keep);
  if (old.length) await env.FILES.delete(old);
  await setMeta(env.DB, 'backupAt', now);
  return key;
}

export async function daily(env: Env, now = Date.now()): Promise<void> {
  await cleanUp(env, now);
  const every = Number(env.BACKUP_EVERY_DAYS ?? 1);
  if (env.FILES && every > 0) {
    const last = (await getMeta<number>(env.DB, 'backupAt')) ?? 0;
    if (now - last >= every * DAY - 3_600_000) await writeBackup(env, now);
  }
}
