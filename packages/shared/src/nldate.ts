// Natural-language dates: "tomorrow 5pm", "fri", "12 dec", "in 3 days",
// "every other monday at 9", "every! 2 weeks".
//
// Everything works on a lowercased string and matches at its start, so a
// caller can try each word position in a longer text. The Android app has a
// line-for-line port of this file; fixtures/nldate.json keeps the two honest.

import type { Recurrence } from './model';
import {
  type DateStr,
  addDays,
  addMonths,
  clampDay,
  isValidDate,
  pad2,
  parts,
  startOfWeek,
  weekday,
  ymd,
} from './dates';
import { firstOccurrence } from './recurrence';

export interface DateMatch {
  /** How many characters of the input the phrase covers. */
  len: number;
  date: DateStr | null;
  time: string | null;
  recurrence: Recurrence | null;
}

const B = '(?=\\s|$)';
const WD = '(monday|mon|tuesday|tues|tue|wednesday|wed|thursday|thurs|thur|thu|friday|fri|saturday|sat|sunday|sun)';
const MON =
  '(january|jan|february|feb|march|mar|april|apr|may|june|jun|july|jul|august|aug|september|sept|sep|october|oct|november|nov|december|dec)';
const ORD = '(?:st|nd|rd|th)';

const WD_KEYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const MON_KEYS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

function wdIndex(word: string): number {
  return WD_KEYS.indexOf(word.slice(0, 3));
}
function monIndex(word: string): number {
  return MON_KEYS.indexOf(word.slice(0, 3)) + 1;
}

const cache = new Map<string, RegExp>();
function rx(src: string): RegExp {
  let r = cache.get(src);
  if (!r) cache.set(src, (r = new RegExp('^' + src)));
  return r;
}

function skipSpace(s: string, pos: number): number {
  while (pos < s.length && /\s/.test(s[pos]!)) pos++;
  return pos;
}

function hm(h: number, m: number): string | null {
  return h >= 0 && h <= 23 && m >= 0 && m <= 59 ? `${pad2(h)}:${pad2(m)}` : null;
}

/** A clock time at the start of `s`. `bareHour` also accepts "at 5". */
export function matchTime(s: string, bareHour: boolean): [number, string] | null {
  let m: RegExpExecArray | null;
  let prefix = 0;
  if ((m = rx('(?:at|@)\\s+').exec(s))) prefix = m[0].length;
  const r = s.slice(prefix);
  if ((m = rx(`(\\d{1,2})(?:[:.](\\d{2}))?\\s?(am|pm)${B}`).exec(r))) {
    let h = +m[1]!;
    if (h < 1 || h > 12) return null;
    if (m[3] === 'pm' && h < 12) h += 12;
    if (m[3] === 'am' && h === 12) h = 0;
    const t = hm(h, m[2] ? +m[2] : 0);
    return t ? [prefix + m[0].length, t] : null;
  }
  if ((m = rx(`(\\d{1,2}):(\\d{2})${B}`).exec(r))) {
    const t = hm(+m[1]!, +m[2]!);
    return t ? [prefix + m[0].length, t] : null;
  }
  if ((m = rx(`(noon|midday)${B}`).exec(r))) return [prefix + m[0].length, '12:00'];
  if ((m = rx(`midnight${B}`).exec(r))) return [prefix + m[0].length, '00:00'];
  if (prefix && bareHour && (m = rx(`(\\d{1,2})${B}`).exec(r))) {
    const t = hm(+m[1]!, 0);
    return t ? [prefix + m[0].length, t] : null;
  }
  return null;
}

/** The next date on or after `today` that is day `d` of month `mo`. */
function upcoming(mo: number, d: number, today: DateStr): DateStr | null {
  const y = parts(today).y;
  for (let k = 0; k < 8; k++) {
    if (isValidDate(y + k, mo, d)) {
      const cand = ymd(y + k, mo, d);
      if (cand >= today) return cand;
    }
  }
  return null;
}

function fullYear(text: string): number {
  const n = +text;
  return text.length === 2 ? 2000 + n : n;
}

/** A time (as matchTime reads one, bare hours included) follows position `at`. */
function timeFollows(s: string, at: number): boolean {
  const next = skipSpace(s, at);
  return next > at && !!matchTime(s.slice(next), true);
}

/** A calendar date at the start of `s`. */
export function matchDate(s: string, today: DateStr): [number, DateStr] | null {
  let m: RegExpExecArray | null;

  if ((m = rx(`(today|tod)${B}`).exec(s))) {
    if (m[1] === 'tod' && !edgeOrTime(s, m[0].length)) return null;
    return [m[0].length, today];
  }
  if ((m = rx(`(tomorrow|tmrw|tmr|tom)${B}`).exec(s))) {
    // "tom" is also a name ("Call Tom"): it only means tomorrow when a time follows.
    if (m[1] === 'tom' && !timeFollows(s, m[0].length)) return null;
    return [m[0].length, addDays(today, 1)];
  }
  if ((m = rx(`yesterday${B}`).exec(s))) return [m[0].length, addDays(today, -1)];

  if ((m = rx(`next\\s+week${B}`).exec(s))) return [m[0].length, addDays(startOfWeek(today), 7)];
  if ((m = rx(`next\\s+month${B}`).exec(s))) {
    const t = parts(today);
    return [m[0].length, addMonths(ymd(t.y, t.m, 1), 1)];
  }
  if ((m = rx(`(next\\s+|this\\s+)?weekend${B}`).exec(s))) {
    let sat = addDays(startOfWeek(today), 5);
    if (sat < today) sat = addDays(sat, 7);
    if (m[1]?.startsWith('next')) sat = addDays(sat, 7);
    return [m[0].length, sat];
  }
  if ((m = rx(`(end\\s+of\\s+(the\\s+)?month|eom)${B}`).exec(s))) {
    const t = parts(today);
    return [m[0].length, clampDay(t.y, t.m, -1)];
  }

  if ((m = rx(`next\\s+${WD}${B}`).exec(s))) {
    return [m[0].length, addDays(startOfWeek(today), 7 + wdIndex(m[1]!))];
  }
  if ((m = rx(`(this\\s+|on\\s+)?${WD}${B}`).exec(s))) {
    const word = m[2]!;
    // A bare short form ("sun", "sat") is too easy to hit by accident in the
    // middle of a title, so it only counts at the end or before a time.
    if (!m[1] && word.length <= 3 && !edgeOrTime(s, m[0].length)) return null;
    const delta = (wdIndex(word) - weekday(today) + 7) % 7 || 7;
    return [m[0].length, addDays(today, delta)];
  }

  if ((m = rx(`in\\s+(\\d+|a|an)\\s+(days?|d|weeks?|w|months?|mo|years?|y)${B}`).exec(s))) {
    const n = m[1] === 'a' || m[1] === 'an' ? 1 : +m[1]!;
    const u = m[2]!;
    let date: DateStr;
    if (u.startsWith('d')) date = addDays(today, n);
    else if (u.startsWith('w')) date = addDays(today, n * 7);
    else if (u.startsWith('mo')) date = addMonths(today, n);
    else date = addMonths(today, n * 12);
    return [m[0].length, date];
  }

  if ((m = rx(`(\\d{4})-(\\d{2})-(\\d{2})${B}`).exec(s))) {
    return isValidDate(+m[1]!, +m[2]!, +m[3]!) ? [m[0].length, ymd(+m[1]!, +m[2]!, +m[3]!)] : null;
  }
  // 24.12. and 24.12.2026 (day first). A trailing dot or a year is required,
  // otherwise prices like 24.12 would turn into dates.
  if ((m = rx(`(\\d{1,2})\\.(\\d{1,2})\\.(\\d{4}|\\d{2})?${B}`).exec(s))) {
    const d = +m[1]!;
    const mo = +m[2]!;
    if (m[3]) {
      const y = fullYear(m[3]);
      return isValidDate(y, mo, d) ? [m[0].length, ymd(y, mo, d)] : null;
    }
    const date = upcoming(mo, d, today);
    return date ? [m[0].length, date] : null;
  }
  if (
    (m = rx(`(\\d{1,2})${ORD}?\\s+${MON}(?:\\s+(\\d{4}))?${B}`).exec(s)) ||
    (m = rx(`${MON}\\s+(\\d{1,2})${ORD}?(?:,?\\s+(\\d{4}))?${B}`).exec(s))
  ) {
    const dayFirst = /\d/.test(m[1]!);
    const d = +(dayFirst ? m[1]! : m[2]!);
    const mo = monIndex(dayFirst ? m[2]! : m[1]!);
    if (m[3]) {
      return isValidDate(+m[3], mo, d) ? [m[0].length, ymd(+m[3], mo, d)] : null;
    }
    const date = upcoming(mo, d, today);
    return date ? [m[0].length, date] : null;
  }
  return null;
}

function edgeOrTime(s: string, pos: number): boolean {
  // "At the end" includes being followed only by other Quick Add markers.
  const rest = s.slice(skipSpace(s, pos));
  return rest === '' || matchTime(rest, true) !== null || /^([#@/+!{]|p[1-4](?=\s|$))/.test(rest);
}

const PERIOD_TIME: Record<string, string> = { mor: '09:00', aft: '15:00', eve: '19:00', nig: '21:00' };

function matchRecurrence(s: string, today: DateStr): DateMatch | null {
  let m: RegExpExecArray | null;
  let pos = 0;
  let rule: Omit<Recurrence, 'text'> | null = null;
  let time: string | null = null;

  if ((m = rx(`(daily|weekly|monthly|yearly|annually)${B}`).exec(s))) {
    const freq = ({ d: 'day', w: 'week', m: 'month', y: 'year', a: 'year' } as const)[m[1]![0] as 'd'];
    rule = { freq, interval: 1 };
    pos = m[0].length;
  } else if ((m = rx('(every|ev|each)(!)?\\s+').exec(s))) {
    const fromCompletion = m[2] === '!';
    pos = m[0].length;
    const r = s.slice(pos);
    let b: RegExpExecArray | null;
    if (
      (b = rx(
        `(?:(\\d+)\\s+|(other)\\s+)?(days?|weeks?|months?|years?|mornings?|afternoons?|evenings?|nights?)${B}`,
      ).exec(r))
    ) {
      const interval = b[1] ? +b[1] : b[2] ? 2 : 1;
      const u = b[3]!;
      const freq = u.startsWith('w') ? 'week' : u.startsWith('mon') ? 'month' : u.startsWith('y') ? 'year' : 'day';
      rule = { freq, interval };
      time = PERIOD_TIME[u.slice(0, 3)] ?? null;
    } else if ((b = rx(`(?:weekday|workday)s?${B}`).exec(r))) {
      rule = { freq: 'week', interval: 1, weekdays: [0, 1, 2, 3, 4] };
    } else if ((b = rx(`weekends?${B}`).exec(r))) {
      rule = { freq: 'week', interval: 1, weekdays: [5] };
    } else if ((b = rx(`(other\\s+)?${WD}((?:(?:\\s*,\\s*and\\s+|\\s*,\\s*|\\s+and\\s+)${WD})*)${B}`).exec(r))) {
      const days = new Set<number>([wdIndex(b[2]!)]);
      for (const w of b[3]!.split(/\s*,\s*and\s+|\s*,\s*|\s+and\s+/)) if (w) days.add(wdIndex(w));
      rule = { freq: 'week', interval: b[1] ? 2 : 1, weekdays: [...days].sort((x, y) => x - y) };
    } else if ((b = rx(`last\\s+day(?:\\s+of\\s+(?:the\\s+)?month)?${B}`).exec(r))) {
      rule = { freq: 'month', interval: 1, monthDay: -1 };
    } else if ((b = rx(`(\\d{1,2})${ORD}?(?:\\s+(?:of\\s+)?${MON})?${B}`).exec(r))) {
      const d = +b[1]!;
      if (d < 1 || d > 31) return null;
      // "every 2nd monday" (a weekday of the month) isn't supported; better left as text than read as the 2nd.
      if (!b[2] && rx(`\\s*${WD}${B}`).test(r.slice(b[0].length))) return null;
      rule = b[2]
        ? { freq: 'year', interval: 1, month: monIndex(b[2]), monthDay: d }
        : { freq: 'month', interval: 1, monthDay: d };
    } else if ((b = rx(`${MON}\\s+(\\d{1,2})${ORD}?${B}`).exec(r))) {
      const d = +b[2]!;
      if (d < 1 || d > 31) return null;
      rule = { freq: 'year', interval: 1, month: monIndex(b[1]!), monthDay: d };
    } else {
      return null;
    }
    pos += b[0].length;
    if (fromCompletion) rule.fromCompletion = true;
  } else {
    return null;
  }

  // Optional tail: a time, a start date, an end date.
  let start: DateStr | null = null;
  let next = skipSpace(s, pos);
  const t = matchTime(s.slice(next), true);
  if (t) {
    time = t[1];
    pos = next + t[0];
    next = skipSpace(s, pos);
  }
  if ((m = rx('(?:starting|from)\\s+').exec(s.slice(next)))) {
    const d = matchDate(s.slice(next + m[0].length), today);
    if (d) {
      start = d[1];
      pos = next + m[0].length + d[0];
      next = skipSpace(s, pos);
    }
  }
  if ((m = rx('(?:until|till|ending)\\s+').exec(s.slice(next)))) {
    const d = matchDate(s.slice(next + m[0].length), today);
    if (d) {
      rule.until = d[1];
      pos = next + m[0].length + d[0];
    }
  }

  const recurrence: Recurrence = { ...rule, text: s.slice(0, pos).trim() };
  return { len: pos, date: start ?? firstOccurrence(recurrence, today), time, recurrence };
}

/**
 * A date phrase at the start of `s` (which must already be lowercase).
 * Returns null if `s` does not start with one.
 */
export function matchDatePhrase(s: string, today: DateStr): DateMatch | null {
  const rec = matchRecurrence(s, today);
  if (rec) return rec;

  const d = matchDate(s, today);
  if (d) {
    const next = skipSpace(s, d[0]);
    const t = next > d[0] ? matchTime(s.slice(next), true) : null;
    return t
      ? { len: next + t[0], date: d[1], time: t[1], recurrence: null }
      : { len: d[0], date: d[1], time: null, recurrence: null };
  }

  // "at 9 tomorrow": a bare hour counts only after "at" and with a date after it,
  // so numbers in titles ("meet at 10", "room 9") stay text.
  const bare = /^at\s/.test(s) ? matchTime(s, true) : null;
  if (bare) {
    const next = skipSpace(s, bare[0]);
    const d2 = next > bare[0] ? matchDate(s.slice(next), today) : null;
    if (d2) return { len: next + d2[0], date: d2[1], time: bare[1], recurrence: null };
  }
  const t = matchTime(s, false);
  if (t) {
    const next = skipSpace(s, t[0]);
    const d2 = next > t[0] ? matchDate(s.slice(next), today) : null;
    return d2
      ? { len: next + d2[0], date: d2[1], time: t[1], recurrence: null }
      : { len: t[0], date: today, time: t[1], recurrence: null };
  }
  return null;
}

/** Parse a whole string as a date phrase, as typed into a date field. */
export function parseDate(text: string, today: DateStr): DateMatch | null {
  const s = text.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!s) return null;
  const m = matchDatePhrase(s, today);
  return m && m.len === s.length ? m : null;
}
