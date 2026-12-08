import type { Recurrence } from './model';
import {
  type DateStr,
  addDays,
  addMonthsYM,
  clampDay,
  diffDays,
  parts,
  startOfWeek,
  weekday,
} from './dates';

function later(a: DateStr, b: DateStr): DateStr {
  return a > b ? a : b;
}

/**
 * The date a recurring task moves to when it is completed.
 *
 * `due` is the task's current due date, `today` the day it was completed.
 * Normal rules keep their rhythm from the due date and skip anything that is
 * not after today, so completing an overdue daily task lands on tomorrow.
 * "every!" rules count from the completion day instead.
 * Returns null when the rule has run past its `until` date.
 */
export function nextOccurrence(rule: Recurrence, due: DateStr | null, today: DateStr): DateStr | null {
  const anchor = rule.fromCompletion ? today : (due ?? today);
  const after = rule.fromCompletion ? today : later(anchor, today);
  const interval = Math.max(1, Math.floor(rule.interval || 1));
  let result: DateStr | null = null;

  if (rule.freq === 'day' || (rule.freq === 'week' && !rule.weekdays?.length)) {
    const step = rule.freq === 'day' ? interval : interval * 7;
    const k = Math.max(1, Math.floor(diffDays(after, anchor) / step) + 1);
    result = addDays(anchor, k * step);
  } else if (rule.freq === 'week') {
    const days = rule.weekdays!;
    const anchorWeek = startOfWeek(anchor);
    let d = addDays(after, 1);
    for (let i = 0; i < 7 * interval + 7; i++) {
      const weeks = Math.floor(diffDays(startOfWeek(d), anchorWeek) / 7);
      if (days.includes(weekday(d)) && weeks % interval === 0) {
        result = d;
        break;
      }
      d = addDays(d, 1);
    }
  } else if (rule.freq === 'month') {
    const a = parts(anchor);
    const day = rule.monthDay ?? a.d;
    for (let k = 0; k < 1200; k++) {
      const t = addMonthsYM(a.y, a.m, k * interval);
      const cand = clampDay(t.y, t.m, day);
      if (cand > after) {
        result = cand;
        break;
      }
    }
  } else {
    const a = parts(anchor);
    const month = rule.month ?? a.m;
    const day = rule.monthDay ?? a.d;
    for (let k = 0; k < 400; k++) {
      const cand = clampDay(a.y + k * interval, month, day);
      if (cand > after) {
        result = cand;
        break;
      }
    }
  }

  if (result && rule.until && result > rule.until) return null;
  return result;
}

/**
 * A monthly or yearly rule written without a day ("every month") takes its
 * day, and for yearly its month, from the date it is first applied to. Without
 * this the day would come from the last due date, which may have been clamped
 * (Jan 31 -> Feb 28), and the rule would stay on the 28th from then on.
 */
export function anchorRule(rule: Recurrence, due: DateStr | null): Recurrence {
  if (!due || (rule.freq !== 'month' && rule.freq !== 'year')) return rule;
  const p = parts(due);
  if (rule.freq === 'month') return rule.monthDay != null ? rule : { ...rule, monthDay: p.d };
  return { ...rule, month: rule.month ?? p.m, monthDay: rule.monthDay ?? p.d };
}

/** The first date a newly written rule falls on, counting today itself. */
export function firstOccurrence(rule: Recurrence, today: DateStr): DateStr {
  if (rule.freq === 'week' && rule.weekdays?.length) {
    let d = today;
    for (let i = 0; i < 7; i++) {
      if (rule.weekdays.includes(weekday(d))) return d;
      d = addDays(d, 1);
    }
    return today;
  }
  const t = parts(today);
  if (rule.freq === 'month' && rule.monthDay != null) {
    for (let k = 0; k < 3; k++) {
      const ym = addMonthsYM(t.y, t.m, k);
      const cand = clampDay(ym.y, ym.m, rule.monthDay);
      if (cand >= today) return cand;
    }
  }
  if (rule.freq === 'year' && rule.month != null) {
    for (let k = 0; k < 3; k++) {
      const cand = clampDay(t.y + k, rule.month, rule.monthDay ?? 1);
      if (cand >= today) return cand;
    }
  }
  return today;
}
