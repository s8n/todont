// Saved-filter query language, close to Todoist's:
//
//   p1 & today
//   (@waiting | @next) & #work & !subtask
//   overdue, today, no date        <- commas make separate groups
//
// See docs/FILTERS.md for the full list of terms.

import type { Task } from './model';
import { type DateStr, addDays } from './dates';
import { matchDate } from './nldate';

export interface FilterContext {
  today: DateStr;
  /** The user running the filter. */
  me: string;
  projectName: (id: string) => string | undefined;
  sectionName: (id: string) => string | undefined;
  userName: (id: string) => string | undefined;
  /** Whether the project has more than one member. */
  isShared: (projectId: string) => boolean;
  /** Local calendar date of a timestamp, for `created:` terms. */
  dateOf: (ms: number) => DateStr;
}

export type Pred = (t: Task, ctx: FilterContext) => boolean;

export interface FilterGroup {
  /** The source text of this comma-separated part. */
  text: string;
  test: Pred;
}

export class FilterError extends Error {}

type Tok = { k: '&' | '|' | '!' | '(' | ')' } | { k: 'term'; text: string };

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let buf = '';
  const flush = () => {
    const t = buf.trim();
    if (t) out.push({ k: 'term', text: t });
    buf = '';
  };
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!;
    if (c === '\\' && i + 1 < src.length) {
      buf += src[++i];
    } else if (c === '&' || c === '|' || c === '(' || c === ')') {
      flush();
      out.push({ k: c });
    } else if (c === '!' && !buf.trim()) {
      out.push({ k: '!' });
    } else {
      buf += c;
    }
  }
  flush();
  return out;
}

function wildcard(pattern: string): (s: string | undefined) => boolean {
  const p = pattern.trim().toLowerCase();
  if (!p.includes('*')) return (s) => s?.trim().toLowerCase() === p;
  const re = new RegExp('^' + p.split('*').map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$');
  return (s) => s !== undefined && re.test(s.trim().toLowerCase());
}

function dateArg(text: string, today: DateStr): DateStr {
  const s = text.trim().toLowerCase();
  const rel = /^([+-]?\d+)\s+days?$/.exec(s);
  if (rel) return addDays(today, +rel[1]!);
  const m = matchDate(s, today);
  if (!m || m[0] !== s.length) throw new FilterError(`"${text.trim()}" is not a date`);
  return m[1];
}

function term(raw: string): Pred {
  const s = raw.toLowerCase().replace(/\s+/g, ' ').trim();

  if (s === 'all' || s === 'view all') return () => true;
  if (s === 'overdue' || s === 'over due' || s === 'od') return (t, c) => !!t.dueDate && t.dueDate < c.today;
  if (s === 'no date' || s === 'no due date') return (t) => !t.dueDate;
  if (s === 'no time') return (t) => !!t.dueDate && !t.dueTime;
  if (s === 'recurring') return (t) => !!t.recurrence;
  if (s === 'no priority') return (t) => t.priority === 4;
  if (s === 'no labels' || s === 'no label') return (t) => t.labels.length === 0;
  if (s === 'no section') return (t) => !t.sectionId;
  if (s === 'no deadline') return (t) => !t.deadline;
  if (s === 'subtask') return (t) => !!t.parentId;
  if (s === 'assigned') return (t) => !!t.assigneeId;
  if (s === 'shared') return (t, c) => c.isShared(t.projectId);

  let m: RegExpExecArray | null;
  if ((m = /^p([1-4])$/.exec(s))) {
    const p = +m[1]!;
    return (t) => t.priority === p;
  }
  if (s.startsWith('@')) {
    const w = wildcard(s.slice(1));
    return (t) => t.labels.some((l) => w(l));
  }
  if (s.startsWith('#')) {
    const w = wildcard(s.replace(/^#+/, ''));
    return (t, c) => w(c.projectName(t.projectId));
  }
  if (s.startsWith('/')) {
    const w = wildcard(s.slice(1));
    return (t, c) => !!t.sectionId && w(c.sectionName(t.sectionId));
  }
  if ((m = /^search:(.*)$/.exec(s))) {
    const q = m[1]!.trim();
    return (t) => t.title.toLowerCase().includes(q) || t.description.toLowerCase().includes(q);
  }
  if ((m = /^assigned to:(.*)$/.exec(s))) {
    const who = m[1]!.trim();
    if (who === 'me') return (t, c) => t.assigneeId === c.me;
    if (who === 'others') return (t, c) => !!t.assigneeId && t.assigneeId !== c.me;
    const w = wildcard(who);
    return (t, c) => !!t.assigneeId && w(c.userName(t.assigneeId));
  }
  if ((m = /^(?:next )?(\d+) days?$/.exec(s))) {
    const n = +m[1]!;
    return (t, c) => !!t.dueDate && t.dueDate >= c.today && t.dueDate < addDays(c.today, n);
  }
  if ((m = /^-(\d+) days?$/.exec(s))) {
    const n = +m[1]!;
    return (t, c) => !!t.dueDate && t.dueDate < c.today && t.dueDate >= addDays(c.today, -n);
  }
  if ((m = /^(due|date|deadline|created)(?: (before|after))?:(.*)$/.exec(s))) {
    const field = m[1]!;
    const rel = m[2];
    const arg = m[3]!;
    dateArg(arg, '2000-01-01'); // surface a bad date when the filter is saved, not when it runs
    return (t, c) => {
      const v = field === 'deadline' ? t.deadline : field === 'created' ? c.dateOf(t.createdAt) : t.dueDate;
      if (!v) return false;
      const d = dateArg(arg, c.today);
      return rel === 'before' ? v < d : rel === 'after' ? v > d : v === d;
    };
  }
  // Anything else has to be a date: "today", "fri", "12 dec", "next week".
  dateArg(s, '2000-01-01');
  return (t, c) => t.dueDate === dateArg(s, c.today);
}

function parseExpr(toks: Tok[]): Pred {
  let i = 0;
  const peek = () => toks[i];
  function or(): Pred {
    let left = and();
    while (peek()?.k === '|') {
      i++;
      const l = left;
      const r = and();
      left = (t, c) => l(t, c) || r(t, c);
    }
    return left;
  }
  function and(): Pred {
    let left = not();
    while (peek()?.k === '&') {
      i++;
      const l = left;
      const r = not();
      left = (t, c) => l(t, c) && r(t, c);
    }
    return left;
  }
  function not(): Pred {
    const t = peek();
    if (!t) throw new FilterError('The filter ends where a term was expected');
    if (t.k === '!') {
      i++;
      const inner = not();
      return (task, c) => !inner(task, c);
    }
    if (t.k === '(') {
      i++;
      const inner = or();
      if (peek()?.k !== ')') throw new FilterError('Missing closing bracket');
      i++;
      return inner;
    }
    if (t.k === 'term') {
      i++;
      return term(t.text);
    }
    throw new FilterError(`Unexpected "${t.k}"`);
  }
  const p = or();
  if (i < toks.length) throw new FilterError(`Unexpected "${(toks[i] as { k: string }).k}"`);
  return p;
}

/** Split on top-level commas (not inside brackets, not escaped). */
function splitGroups(src: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let buf = '';
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!;
    if (c === '\\' && i + 1 < src.length) {
      buf += c + src[++i];
      continue;
    }
    if (c === '(') depth++;
    if (c === ')') depth--;
    if (c === ',' && depth === 0) {
      out.push(buf);
      buf = '';
    } else buf += c;
  }
  out.push(buf);
  return out.map((x) => x.trim()).filter(Boolean);
}

/** Parse a filter query. Throws FilterError with a message fit to show the user. */
export function parseFilter(query: string): FilterGroup[] {
  const groups = splitGroups(query);
  if (!groups.length) throw new FilterError('The filter is empty');
  return groups.map((text) => ({ text, test: parseExpr(tokenize(text)) }));
}

/** Returns null if the query is valid, otherwise the reason it is not. */
export function filterError(query: string): string | null {
  try {
    parseFilter(query);
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}
