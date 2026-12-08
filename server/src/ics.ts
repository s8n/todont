// Calendar feed: open tasks with a date, as iCalendar.

import { addDays, plainText, type Recurrence } from '@todont/shared';
import type { Env } from './env';
import { sha256 } from './db';
import { loadWorld } from './service';

function esc(s: string): string {
  // Line breaks of any kind become escaped newlines and other control characters go, so text can't start a line of its own.
  return s.replace(/\\/g, '\\\\').replace(/\r\n|\r|\n/g, '\\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').replace(/([,;])/g, '\\$1');
}

/** Lines longer than 75 octets are folded. */
function fold(line: string): string {
  const bytes = new TextEncoder().encode(line);
  if (bytes.length <= 75) return line;
  const out: string[] = [];
  let cur = '';
  let len = 0;
  for (const ch of line) {
    const n = new TextEncoder().encode(ch).length;
    if (len + n > (out.length ? 74 : 75)) {
      out.push(cur);
      cur = '';
      len = 0;
    }
    cur += ch;
    len += n;
  }
  out.push(cur);
  return out.join('\r\n ');
}

const DAYS = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];

export function rrule(r: Recurrence): string | null {
  // "every!" depends on when the task gets done, which a calendar cannot know.
  if (r.fromCompletion) return null;
  const parts = [`FREQ=${{ day: 'DAILY', week: 'WEEKLY', month: 'MONTHLY', year: 'YEARLY' }[r.freq]}`];
  if (r.interval > 1) parts.push(`INTERVAL=${r.interval}`);
  if (r.freq === 'week' && r.weekdays?.length) parts.push(`BYDAY=${r.weekdays.map((d) => DAYS[d]).join(',')}`);
  if (r.freq === 'year' && r.month) parts.push(`BYMONTH=${r.month}`);
  if ((r.freq === 'month' || r.freq === 'year') && r.monthDay) parts.push(`BYMONTHDAY=${r.monthDay}`);
  if (r.until) parts.push(`UNTIL=${r.until.replace(/-/g, '')}`);
  return parts.join(';');
}

export async function calendarFeed(env: Env, token: string): Promise<Response> {
  const row = await env.DB
    .prepare("SELECT userId FROM sessions WHERE hash = ?1 AND scope = 'ical'")
    .bind(await sha256(token))
    .first<{ userId: string }>();
  if (!row) return new Response('No such calendar', { status: 404 });
  const w = await loadWorld(env, row.userId);
  const stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//todont//EN', 'CALSCALE:GREGORIAN', 'X-WR-CALNAME:todont'];
  for (const t of w.tasks.values()) {
    if (!t.dueDate || t.completedAt || w.projects.get(t.projectId)?.archivedAt) continue;
    const d = t.dueDate.replace(/-/g, '');
    lines.push('BEGIN:VEVENT', `UID:${t.id}@todont`, `DTSTAMP:${stamp}`);
    if (t.dueTime) {
      // Floating local time: the task is due at this wall-clock time wherever the user is.
      const start = `${d}T${t.dueTime.replace(':', '')}00`;
      lines.push(`DTSTART:${start}`);
      const mins = t.durationMin ?? 30;
      const [h, m] = t.dueTime.split(':').map(Number) as [number, number];
      const total = h * 60 + m + mins;
      const endDay = addDays(t.dueDate, Math.floor(total / 1440)).replace(/-/g, '');
      const pad = (n: number) => String(n).padStart(2, '0');
      lines.push(`DTEND:${endDay}T${pad(Math.floor((total % 1440) / 60))}${pad(total % 60)}00`);
    } else {
      lines.push(`DTSTART;VALUE=DATE:${d}`, `DTEND;VALUE=DATE:${addDays(t.dueDate, 1).replace(/-/g, '')}`);
    }
    const rule = t.recurrence ? rrule(t.recurrence) : null;
    if (rule) lines.push(`RRULE:${rule}`);
    lines.push(fold(`SUMMARY:${esc(plainText(t.title))}`));
    const project = w.projects.get(t.projectId)?.name ?? '';
    const desc = [t.description, project ? `Project: ${project}` : ''].filter(Boolean).join('\n\n');
    if (desc) lines.push(fold(`DESCRIPTION:${esc(desc)}`));
    if (t.labels.length) lines.push(fold(`CATEGORIES:${t.labels.map(esc).join(',')}`));
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return new Response(lines.join('\r\n') + '\r\n', {
    headers: { 'Content-Type': 'text/calendar; charset=utf-8', 'Cache-Control': 'private, max-age=300' },
  });
}
