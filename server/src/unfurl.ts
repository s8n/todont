// Link titles: when a task or comment contains a bare URL, fetch the page and
// rewrite the URL as a markdown link carrying the page's title.

import { applyLinkTitles, findBareUrls, type SettingsData, type TableName } from '@todont/shared';
import type { Env } from './env';
import { BUMP_SEQ, SEQ } from './db';

const MAX_BYTES = 512 * 1024;
const WEEK = 7 * 86_400_000;

const ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…',
  laquo: '«', raquo: '»', middot: '·', bull: '•', copy: '©', reg: '®', trade: '™', rsquo: '’', lsquo: '‘',
  rdquo: '”', ldquo: '“', auml: 'ä', ouml: 'ö', uuml: 'ü', Auml: 'Ä', Ouml: 'Ö', Uuml: 'Ü', szlig: 'ß',
  eacute: 'é', egrave: 'è', aacute: 'á', iacute: 'í', oacute: 'ó', uacute: 'ú', ntilde: 'ñ', ccedil: 'ç',
};

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, body: string) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return ENTITIES[body] ?? whole;
  });
}

/** Pull a title out of the start of an HTML document. */
export function extractTitle(html: string): string | null {
  const title = /<title[^>]*>([^<]*)<\/title>/i.exec(html)?.[1];
  const og =
    /<meta[^>]+property=["']og:title["'][^>]*content=["']([^"']*)["']/i.exec(html)?.[1] ??
    /<meta[^>]+content=["']([^"']*)["'][^>]*property=["']og:title["']/i.exec(html)?.[1];
  const raw = (title?.trim() ? title : og) ?? '';
  const clean = decodeEntities(raw).replace(/\s+/g, ' ').trim();
  return clean ? clean.slice(0, 300) : null;
}

/** Hosts that are never worth asking, or that would point back at private space. */
export function fetchable(url: string): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
  const h = u.hostname.toLowerCase();
  if (h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal') || h.endsWith('.lan')) return false;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(h) || h.includes(':') || !h.includes('.')) return false;
  return true;
}

export async function fetchTitle(url: string): Promise<string | null> {
  if (!fetchable(url)) return null;
  try {
    const res = await fetch(url, {
      redirect: 'follow',
      signal: AbortSignal.timeout(6000),
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; todont-link-titles/1.0)',
        Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1',
        'Accept-Language': 'en,de;q=0.8',
      },
    });
    const type = res.headers.get('content-type') ?? '';
    if (!res.ok || !res.body || !/html/i.test(type)) {
      await res.body?.cancel();
      return null;
    }
    const charset = /charset=["']?([\w-]+)/i.exec(type)?.[1] ?? 'utf-8';
    let decoder: TextDecoder;
    try {
      decoder = new TextDecoder(charset);
    } catch {
      decoder = new TextDecoder();
    }
    // The title is in the head; stop as soon as it has gone by.
    const reader = res.body.getReader();
    let html = '';
    let bytes = 0;
    while (bytes < MAX_BYTES) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.length;
      html += decoder.decode(value, { stream: true });
      if (/<\/title>/i.test(html) || /<\/head>/i.test(html)) break;
    }
    await reader.cancel().catch(() => {});
    return extractTitle(html);
  } catch {
    return null;
  }
}

const TEXT_COLS: Partial<Record<TableName, string[]>> = { tasks: ['title', 'description'], comments: ['content'] };

/**
 * Fetch titles for the bare URLs in the given rows and write them in.
 * The rows are re-read before writing, so an edit made while the pages were
 * loading is kept. Returns the projects that changed.
 */
export async function unfurlRows(env: Env, rows: [TableName, string][], settings: SettingsData | undefined): Promise<Set<string>> {
  const changed = new Set<string>();
  if (settings?.unfurl === false || !rows.length) return changed;
  const db = env.DB;

  const read = async (): Promise<{ table: TableName; row: Record<string, any> }[]> => {
    const out: { table: TableName; row: Record<string, any> }[] = [];
    for (const table of ['tasks', 'comments'] as const) {
      const ids = rows.filter(([t]) => t === table).map(([, id]) => id);
      if (!ids.length) continue;
      const res = await db
        .prepare(`SELECT * FROM ${table} WHERE deletedAt IS NULL AND id IN (SELECT value FROM json_each(?1))`)
        .bind(JSON.stringify(ids))
        .all<Record<string, any>>();
      for (const row of res.results) out.push({ table, row });
    }
    return out;
  };

  const urls = new Set<string>();
  for (const { table, row } of await read()) {
    for (const col of TEXT_COLS[table]!) for (const u of findBareUrls(row[col] ?? '')) urls.add(u.url);
  }
  if (!urls.size) return changed;
  const wanted = [...urls].slice(0, 10);

  const titles: Record<string, string | null> = {};
  const cached = await db
    .prepare('SELECT url, title FROM link_titles WHERE fetchedAt > ?2 AND url IN (SELECT value FROM json_each(?1))')
    .bind(JSON.stringify(wanted), Date.now() - WEEK)
    .all<{ url: string; title: string | null }>();
  for (const r of cached.results) titles[r.url] = r.title;
  const missing = wanted.filter((u) => !(u in titles));
  const fetched = await Promise.all(missing.map(async (u) => [u, await fetchTitle(u)] as const));
  for (const [u, t] of fetched) titles[u] = t;

  const now = Date.now();
  const stmts: D1PreparedStatement[] = fetched.map(([u, t]) =>
    db
      .prepare('INSERT INTO link_titles (url, title, fetchedAt) VALUES (?1, ?2, ?3) ON CONFLICT (url) DO UPDATE SET title = excluded.title, fetchedAt = excluded.fetchedAt')
      .bind(u, t, now),
  );
  const updates: D1PreparedStatement[] = [];
  for (const { table, row } of await read()) {
    for (const col of TEXT_COLS[table]!) {
      const next = applyLinkTitles(row[col] ?? '', titles);
      if (next !== row[col]) {
        // Only if the text is still what we read: never overwrite a newer edit.
        updates.push(
          db
            .prepare(`UPDATE ${table} SET ${col} = ?1, updatedAt = ?2, seq = ${SEQ} WHERE id = ?3 AND ${col} = ?4`)
            .bind(next, now, row.id, row[col]),
        );
        changed.add(row.projectId);
      }
    }
  }
  if (updates.length) stmts.push(db.prepare(BUMP_SEQ), ...updates);
  if (stmts.length) await db.batch(stmts);
  return changed;
}
