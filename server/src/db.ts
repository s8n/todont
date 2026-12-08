// Moving rows between their wire shape and SQLite, and the one upsert
// statement per table that the sync engine writes with.

import { TABLES, type ColType, type TableName } from '@todont/shared';

export type AnyRow = Record<string, any> & { id: string };

/** Reads the change counter inside a write batch (after the batch has bumped it). */
export const SEQ = "(SELECT value FROM meta WHERE key = 'seq')";
export const BUMP_SEQ = "UPDATE meta SET value = value + 1 WHERE key = 'seq'";

const COMMON: Record<string, ColType> = { id: 'text', seq: 'int', updatedAt: 'int', deletedAt: 'int' };

export function colsOf(table: TableName): Record<string, ColType> {
  return TABLES[table].cols;
}

export function fromDb<T = AnyRow>(table: TableName, row: Record<string, unknown>): T {
  const out: Record<string, unknown> = {};
  const cols = { ...COMMON, ...colsOf(table) };
  for (const [k, type] of Object.entries(cols)) {
    const v = row[k];
    if (type === 'bool') out[k] = !!v;
    else if (type === 'json') out[k] = v == null ? null : JSON.parse(v as string);
    else out[k] = v ?? null;
  }
  return out as T;
}

function toDb(table: TableName, row: AnyRow): Record<string, unknown> {
  const out: Record<string, unknown> = { id: row.id, deletedAt: row.deletedAt ?? null };
  for (const [k, type] of Object.entries(colsOf(table))) {
    const v = row[k];
    if (type === 'bool') out[k] = v ? 1 : 0;
    else if (type === 'json') out[k] = v == null ? null : JSON.stringify(v);
    else out[k] = v ?? null;
  }
  return out;
}

const upsertCache = new Map<TableName, string>();

/**
 * One statement that writes any number of rows of a table, passed as a single
 * JSON parameter. This keeps a push of many ops to a handful of queries, which
 * matters on the Workers free plan (50 D1 queries per request).
 * Parameters: ?1 = JSON array of rows, ?2 = updatedAt.
 */
function upsertSql(table: TableName): string {
  let sql = upsertCache.get(table);
  if (!sql) {
    const cols = Object.keys(colsOf(table));
    const all = ['id', 'seq', 'updatedAt', 'deletedAt', ...cols];
    const select = [
      "j.value ->> 'id'",
      SEQ,
      '?2',
      "j.value ->> 'deletedAt'",
      ...cols.map((c) => `j.value ->> '${c}'`),
    ];
    const update = all.filter((c) => c !== 'id').map((c) => `${c} = excluded.${c}`);
    sql =
      `INSERT INTO ${table} (${all.join(', ')}) SELECT ${select.join(', ')} FROM json_each(?1) j WHERE true ` +
      `ON CONFLICT (id) DO UPDATE SET ${update.join(', ')}`;
    upsertCache.set(table, sql);
  }
  return sql;
}

export function upsert(db: D1Database, table: TableName, rows: AnyRow[], now: number): D1PreparedStatement {
  return db.prepare(upsertSql(table)).bind(JSON.stringify(rows.map((r) => toDb(table, r))), now);
}

export function selectByIds(db: D1Database, table: TableName, ids: Iterable<string>): D1PreparedStatement {
  return db
    .prepare(`SELECT * FROM ${table} WHERE id IN (SELECT value FROM json_each(?1))`)
    .bind(JSON.stringify([...ids]));
}

export async function getMeta<T = unknown>(db: D1Database, key: string): Promise<T | null> {
  const row = await db.prepare('SELECT value FROM meta WHERE key = ?').bind(key).first<{ value: unknown }>();
  if (!row || row.value == null) return null;
  return (typeof row.value === 'string' ? safeJson(row.value) : row.value) as T;
}

export async function setMeta(db: D1Database, key: string, value: unknown): Promise<void> {
  await db
    .prepare('INSERT INTO meta (key, value) VALUES (?1, ?2) ON CONFLICT (key) DO UPDATE SET value = excluded.value')
    .bind(key, JSON.stringify(value))
    .run();
}

function safeJson(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    return s;
  }
}

export async function sha256(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return b64url(new Uint8Array(buf));
}

export function b64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromB64url(text: string): Uint8Array {
  const s = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

export function randomToken(bytes = 32): string {
  const b = new Uint8Array(bytes);
  crypto.getRandomValues(b);
  return b64url(b);
}
