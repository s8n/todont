import { describe, expect, it } from 'vitest';
import { addDays, addMonths, clampDay, formatDue, localParts, startOfWeek, weekday, zonedToUtc } from '../src/dates';
import { firstOccurrence, nextOccurrence } from '../src/recurrence';
import type { Recurrence } from '../src/model';

const r = (x: Partial<Recurrence>): Recurrence => ({ freq: 'day', interval: 1, text: '', ...x });

describe('dates', () => {
  it('does calendar arithmetic', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2028-03-01', -1)).toBe('2028-02-29');
    expect(weekday('2026-12-08')).toBe(1); // a Tuesday
    expect(startOfWeek('2026-12-08')).toBe('2026-12-07');
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(clampDay(2026, 2, -1)).toBe('2026-02-28');
  });
  it('converts wall-clock time in a zone to an instant', () => {
    const winter = zonedToUtc('2026-12-08', '09:00', 'Europe/Berlin');
    expect(new Date(winter).toISOString()).toBe('2026-12-08T08:00:00.000Z');
    const summer = zonedToUtc('2026-07-01', '09:00', 'Europe/Berlin');
    expect(new Date(summer).toISOString()).toBe('2026-07-01T07:00:00.000Z');
    expect(localParts('Europe/Berlin', winter)).toEqual({ date: '2026-12-08', time: '09:00' });
  });
  it('labels due dates', () => {
    expect(formatDue('2026-12-08', '2026-12-08')).toBe('Today');
    expect(formatDue('2026-12-09', '2026-12-08', '17:00')).toBe('Tomorrow 17:00');
    expect(formatDue('2026-12-11', '2026-12-08')).toBe('Friday');
    expect(formatDue('2026-12-24', '2026-12-08')).toBe('24 Dec');
    expect(formatDue('2027-01-24', '2026-12-08')).toBe('24 Jan 2027');
  });
});

describe('recurrence', () => {
  const today = '2026-12-08';
  it('daily', () => {
    expect(nextOccurrence(r({}), '2026-12-08', today)).toBe('2026-12-09');
    // overdue: skip to after today
    expect(nextOccurrence(r({}), '2026-12-01', today)).toBe('2026-12-09');
    // completed early: after the due date
    expect(nextOccurrence(r({}), '2026-12-10', today)).toBe('2026-12-11');
  });
  it('every 3 days keeps its rhythm', () => {
    expect(nextOccurrence(r({ interval: 3 }), '2026-12-01', today)).toBe('2026-12-10');
  });
  it('every! counts from completion', () => {
    expect(nextOccurrence(r({ freq: 'week', interval: 2, fromCompletion: true }), '2026-11-01', today)).toBe('2026-12-22');
  });
  it('weekdays', () => {
    const rule = r({ freq: 'week', weekdays: [0, 4] });
    expect(nextOccurrence(rule, '2026-12-07', today)).toBe('2026-12-11');
    expect(nextOccurrence(rule, '2026-12-11', '2026-12-11')).toBe('2026-12-14');
  });
  it('every other week on a weekday', () => {
    const rule = r({ freq: 'week', interval: 2, weekdays: [0] });
    expect(nextOccurrence(rule, '2026-12-07', '2026-12-07')).toBe('2026-12-21');
  });
  it('monthly', () => {
    expect(nextOccurrence(r({ freq: 'month', monthDay: 15 }), '2026-12-08', today)).toBe('2026-12-15');
    expect(nextOccurrence(r({ freq: 'month', monthDay: -1 }), '2027-01-31', '2027-01-31')).toBe('2027-02-28');
    expect(nextOccurrence(r({ freq: 'month' }), '2026-11-30', today)).toBe('2026-12-30');
  });
  it('yearly', () => {
    expect(nextOccurrence(r({ freq: 'year', month: 12, monthDay: 24 }), '2026-12-24', '2026-12-24')).toBe('2027-12-24');
  });
  it('stops at until', () => {
    expect(nextOccurrence(r({ until: '2026-12-08' }), '2026-12-08', today)).toBeNull();
  });
  it('first occurrence', () => {
    expect(firstOccurrence(r({ freq: 'week', weekdays: [0] }), today)).toBe('2026-12-14');
    expect(firstOccurrence(r({ freq: 'week', weekdays: [1] }), today)).toBe('2026-12-08');
    expect(firstOccurrence(r({ freq: 'month', monthDay: 1 }), today)).toBe('2027-01-01');
    expect(firstOccurrence(r({ freq: 'year', month: 3, monthDay: 5 }), today)).toBe('2027-03-05');
    expect(firstOccurrence(r({ interval: 3 }), today)).toBe(today);
  });
});
