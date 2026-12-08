// Quick Add: one line of text in, a task's fields out.
//
//   buy milk tomorrow 5pm #shopping list /dairy @errand p2 {fri} !30m for 20m
//
// Project and section names may contain spaces, so they are matched against
// the names that exist (longest first) rather than cut at the next space.

import type { Recurrence } from './model';
import type { DateStr } from './dates';
import { matchDate, matchDatePhrase, matchTime } from './nldate';

export interface QuickAddContext {
  today: DateStr;
  projects?: { id: string; name: string }[];
  /** Sections of every project; only those of the chosen project are matched. */
  sections?: { id: string; name: string; projectId: string }[];
  /** People who can be assigned with +name. */
  users?: { id: string; name: string }[];
  /** Project the task goes to when the text names none. */
  defaultProjectId?: string;
  /** Set to false to leave dates in the title. */
  dates?: boolean;
  /** Exact phrases (as matched) that should stay in the title. */
  ignore?: string[];
}

export type SpanKind =
  | 'project' | 'section' | 'label' | 'priority' | 'date' | 'deadline' | 'reminder' | 'duration' | 'assignee';

export interface Span {
  start: number;
  end: number;
  kind: SpanKind;
}

export interface QuickAddReminder {
  kind: 'at' | 'before';
  at: string | null;
  minutesBefore: number | null;
}

export interface QuickAddResult {
  title: string;
  projectId: string | null;
  sectionId: string | null;
  labels: string[];
  priority: 1 | 2 | 3 | 4 | null;
  dueDate: DateStr | null;
  dueTime: string | null;
  recurrence: Recurrence | null;
  deadline: DateStr | null;
  durationMin: number | null;
  assigneeId: string | null;
  reminders: QuickAddReminder[];
  /** Where each recognized piece sits in the input, for highlighting. */
  spans: Span[];
}

function isSpace(ch: string | undefined): boolean {
  return ch === undefined || /\s/.test(ch);
}

/** Longest candidate whose name the text continues with at `pos`, on a word boundary. */
function matchName<T extends { name: string }>(lower: string, pos: number, items: T[]): T | null {
  let best: T | null = null;
  for (const it of items) {
    const name = it.name.trim().toLowerCase();
    if (!name || !lower.startsWith(name, pos) || !isSpace(lower[pos + name.length])) continue;
    if (!best || name.length > best.name.trim().length) best = it;
  }
  return best;
}

function matchDuration(s: string): [number, number] | null {
  const m = /^(\d+(?:\.\d+)?)\s?(minutes?|mins?|m|hours?|hrs?|h)(?=\s|$)/.exec(s);
  if (!m) return null;
  const n = parseFloat(m[1]!);
  const min = m[2]!.startsWith('h') ? Math.round(n * 60) : Math.round(n);
  return min > 0 ? [m[0].length, min] : null;
}

export function parseQuickAdd(text: string, ctx: QuickAddContext): QuickAddResult {
  const lower = text.toLowerCase();
  const res: QuickAddResult = {
    title: '',
    projectId: null,
    sectionId: null,
    labels: [],
    priority: null,
    dueDate: null,
    dueTime: null,
    recurrence: null,
    deadline: null,
    durationMin: null,
    assigneeId: null,
    reminders: [],
    spans: [],
  };
  const ignore = new Set((ctx.ignore ?? []).map((x) => x.toLowerCase()));
  const ignored = (start: number, end: number) => ignore.has(lower.slice(start, end));
  const wordStarts: number[] = [];
  for (let i = 0; i < text.length; i++) {
    if (!isSpace(text[i]) && isSpace(text[i - 1])) wordStarts.push(i);
  }

  // The project decides which sections can match, so find it first.
  let projectSpan: Span | null = null;
  for (const i of wordStarts) {
    if (text[i] !== '#') continue;
    const p = matchName(lower, i + 1, ctx.projects ?? []);
    if (p && !ignored(i, i + 1 + p.name.trim().length)) {
      res.projectId = p.id;
      projectSpan = { start: i, end: i + 1 + p.name.trim().length, kind: 'project' };
      break;
    }
  }
  const projectId = res.projectId ?? ctx.defaultProjectId ?? null;
  const sections = (ctx.sections ?? []).filter((s) => s.projectId === projectId);

  let dateSeen = false;
  let pos = 0;
  for (const i of wordStarts) {
    if (i < pos) continue;
    const add = (len: number, kind: SpanKind): boolean => {
      if (ignored(i, i + len)) return false;
      res.spans.push({ start: i, end: i + len, kind });
      pos = i + len;
      return true;
    };
    if (projectSpan && i === projectSpan.start) {
      res.spans.push(projectSpan);
      pos = projectSpan.end;
      continue;
    }
    const ch = text[i]!;
    const rest = lower.slice(i);
    // Leave links alone; a URL can contain any of the trigger characters.
    if (/^(https?:\/\/|\[)/.test(rest)) continue;

    if (ch === '@') {
      const m = /^@([^\s@#]+)/.exec(text.slice(i));
      if (m && add(m[0].length, 'label')) {
        if (!res.labels.includes(m[1]!)) res.labels.push(m[1]!);
        continue;
      }
    }
    if (ch === '/' && res.sectionId === null) {
      const s = matchName(lower, i + 1, sections);
      if (s && add(1 + s.name.trim().length, 'section')) {
        res.sectionId = s.id;
        continue;
      }
    }
    if (ch === '+' && res.assigneeId === null) {
      const u = matchName(lower, i + 1, ctx.users ?? []);
      if (u && add(1 + u.name.trim().length, 'assignee')) {
        res.assigneeId = u.id;
        continue;
      }
    }
    if (res.priority === null) {
      const m = /^p([1-4])(?=\s|$)/.exec(rest);
      if (m && add(2, 'priority')) {
        res.priority = +m[1]! as 1 | 2 | 3 | 4;
        continue;
      }
    }
    if (ctx.dates === false) continue;

    if (ch === '{' && res.deadline === null) {
      const close = rest.indexOf('}');
      if (close > 1) {
        const inner = rest.slice(1, close).trim();
        const d = matchDate(inner, ctx.today);
        if (d && d[0] === inner.length && isSpace(rest[close + 1]) && add(close + 1, 'deadline')) {
          res.deadline = d[1];
          continue;
        }
      }
    }
    if (ch === '!' && rest.length > 1) {
      const body = rest.slice(1);
      const dur = matchDuration(body);
      if (dur && add(1 + dur[0], 'reminder')) {
        res.reminders.push({ kind: 'before', at: null, minutesBefore: dur[1] });
        continue;
      }
      const dm = matchDatePhrase(body, ctx.today);
      if (dm && !dm.recurrence && dm.date && dm.time && add(1 + dm.len, 'reminder')) {
        res.reminders.push({ kind: 'at', at: `${dm.date}T${dm.time}`, minutesBefore: null });
        continue;
      }
    }
    if (res.durationMin === null && rest.startsWith('for ')) {
      const dur = matchDuration(rest.slice(4));
      if (dur && add(4 + dur[0], 'duration')) {
        res.durationMin = dur[1];
        continue;
      }
    }
    if (!dateSeen) {
      const dm = matchDatePhrase(rest, ctx.today);
      if (dm && add(dm.len, 'date')) {
        dateSeen = true;
        res.dueDate = dm.date;
        res.dueTime = dm.time;
        res.recurrence = dm.recurrence;
        continue;
      }
    }
  }

  // The title is whatever was not recognized.
  let title = '';
  let at = 0;
  for (const sp of [...res.spans].sort((a, b) => a.start - b.start)) {
    title += text.slice(at, sp.start);
    at = sp.end;
  }
  title += text.slice(at);
  res.title = title.replace(/\s+/g, ' ').trim();
  res.spans.sort((a, b) => a.start - b.start);
  return res;
}

export { matchTime };
