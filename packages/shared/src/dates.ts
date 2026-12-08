// Calendar-date arithmetic on YYYY-MM-DD strings. No time zones are involved:
// a due date is a local calendar day wherever the user happens to be.

export type DateStr = string;

const DAY_MS = 86_400_000;

export function pad2(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}

export function ymd(y: number, m: number, d: number): DateStr {
  return `${String(y).padStart(4, '0')}-${pad2(m)}-${pad2(d)}`;
}

export function parts(date: DateStr): { y: number; m: number; d: number } {
  return { y: +date.slice(0, 4), m: +date.slice(5, 7), d: +date.slice(8, 10) };
}

/** Days since 1970-01-01. */
export function toDayNum(date: DateStr): number {
  const { y, m, d } = parts(date);
  return Math.round(Date.UTC(y, m - 1, d) / DAY_MS);
}

export function fromDayNum(n: number): DateStr {
  const dt = new Date(n * DAY_MS);
  return ymd(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

export function addDays(date: DateStr, n: number): DateStr {
  return fromDayNum(toDayNum(date) + n);
}

export function diffDays(a: DateStr, b: DateStr): number {
  return toDayNum(a) - toDayNum(b);
}

/** 0 = Monday … 6 = Sunday. */
export function weekday(date: DateStr): number {
  // 1970-01-01 was a Thursday (3).
  return (((toDayNum(date) + 3) % 7) + 7) % 7;
}

export function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** Day `d` of the month, clamped to the month's length; -1 means the last day. */
export function clampDay(y: number, m: number, d: number): DateStr {
  const len = daysInMonth(y, m);
  return ymd(y, m, d < 0 || d > len ? len : d);
}

/** Add months to a year/month pair. */
export function addMonthsYM(y: number, m: number, n: number): { y: number; m: number } {
  const idx = y * 12 + (m - 1) + n;
  return { y: Math.floor(idx / 12), m: (((idx % 12) + 12) % 12) + 1 };
}

export function addMonths(date: DateStr, n: number): DateStr {
  const { y, m, d } = parts(date);
  const t = addMonthsYM(y, m, n);
  return clampDay(t.y, t.m, d);
}

export function isValidDate(y: number, m: number, d: number): boolean {
  return m >= 1 && m <= 12 && d >= 1 && d <= daysInMonth(y, m);
}

/** Monday of the week containing `date`. */
export function startOfWeek(date: DateStr): DateStr {
  return addDays(date, -weekday(date));
}

/** Today's date in a given IANA time zone. */
export function todayIn(timezone: string | undefined, now: number = Date.now()): DateStr {
  return localParts(timezone, now).date;
}

/** Local date and HH:MM for an instant in a given IANA time zone. */
export function localParts(
  timezone: string | undefined,
  now: number = Date.now(),
): { date: DateStr; time: string } {
  // An unknown zone (a bad setting) counts as UTC rather than throwing, as the Android port does.
  let zone: string | undefined = timezone || undefined;
  try {
    if (zone) new Intl.DateTimeFormat('en', { timeZone: zone });
  } catch {
    zone = 'UTC';
  }
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const p: Record<string, string> = {};
  for (const part of fmt.formatToParts(new Date(now))) p[part.type] = part.value;
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}

/**
 * The instant (ms since epoch) at which the wall clock in `timezone` shows
 * `date` `time`. On a DST gap this lands on the first instant after it.
 */
export function zonedToUtc(date: DateStr, time: string, timezone: string | undefined): number {
  const { y, m, d } = parts(date);
  const hh = +time.slice(0, 2);
  const mm = +time.slice(3, 5);
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  if (!timezone) return guess;
  // Find the zone offset at the guess, then correct once more in case the
  // correction itself crossed a DST change.
  let t = guess;
  for (let i = 0; i < 2; i++) {
    const lp = localParts(timezone, t);
    const { y: ly, m: lm, d: ld } = parts(lp.date);
    const shown = Date.UTC(ly, lm - 1, ld, +lp.time.slice(0, 2), +lp.time.slice(3, 5));
    t += guess - shown;
  }
  return t;
}

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS_LONG = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

/** Short human label for a due date relative to today: "Today", "Fri", "12 Dec". */
export function formatDue(date: DateStr, today: DateStr, time?: string | null): string {
  const diff = diffDays(date, today);
  let s: string;
  if (diff === 0) s = 'Today';
  else if (diff === 1) s = 'Tomorrow';
  else if (diff === -1) s = 'Yesterday';
  else if (diff > 1 && diff < 7) s = DAYS_LONG[weekday(date)]!;
  else {
    const { y, m, d } = parts(date);
    s = `${d} ${MONTHS_SHORT[m - 1]}`;
    if (y !== parts(today).y) s += ` ${y}`;
  }
  return time ? `${s} ${time}` : s;
}
