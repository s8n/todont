import { describe, expect, it } from 'vitest';
import { parseDate } from '../src/nldate';

const today = '2026-12-08'; // Tuesday
const d = (s: string) => {
  const m = parseDate(s, today);
  return m ? [m.date, m.time].filter(Boolean).join(' ') : null;
};
const rec = (s: string) => parseDate(s, today)?.recurrence ?? null;

describe('dates', () => {
  it.each([
    ['today', '2026-12-08'],
    ['Tomorrow', '2026-12-09'],
    ['tmr 5pm', '2026-12-09 17:00'],
    ['tomorrow at 5', '2026-12-09 05:00'],
    ['fri', '2026-12-11'],
    ['tuesday', '2026-12-15'],
    ['next friday', '2026-12-18'],
    ['next week', '2026-12-14'],
    ['next month', '2027-01-01'],
    ['weekend', '2026-12-12'],
    ['end of month', '2026-12-31'],
    ['in 3 days', '2026-12-11'],
    ['in 2 weeks', '2026-12-22'],
    ['in a month', '2027-01-08'],
    ['12 dec', '2026-12-12'],
    ['1 dec', '2027-12-01'],
    ['dec 24th', '2026-12-24'],
    ['3rd march 2028', '2028-03-03'],
    ['24.12.', '2026-12-24'],
    ['24.12.2027', '2027-12-24'],
    ['2027-02-03', '2027-02-03'],
    ['5pm', '2026-12-08 17:00'],
    ['17:30', '2026-12-08 17:30'],
    ['9am tomorrow', '2026-12-09 09:00'],
    ['noon', '2026-12-08 12:00'],
    ['12am', '2026-12-08 00:00'],
    ['fri 9:15am', '2026-12-11 09:15'],
  ])('%s', (input, want) => expect(d(input)).toBe(want));

  it.each(['', 'milk', '30.02.', '25:00', '1/2', '24.12', 'at 5', 'feb 30 2027'])('rejects %j', (input) =>
    expect(d(input)).toBeNull(),
  );
});

describe('recurring', () => {
  it('parses rules', () => {
    expect(rec('every day')).toMatchObject({ freq: 'day', interval: 1 });
    expect(rec('daily')).toMatchObject({ freq: 'day', interval: 1 });
    expect(rec('every 3 days')).toMatchObject({ freq: 'day', interval: 3 });
    expect(rec('every other week')).toMatchObject({ freq: 'week', interval: 2 });
    expect(rec('every! 2 weeks')).toMatchObject({ freq: 'week', interval: 2, fromCompletion: true });
    expect(rec('every monday')).toMatchObject({ freq: 'week', weekdays: [0] });
    expect(rec('every mon, wed and fri')).toMatchObject({ freq: 'week', weekdays: [0, 2, 4] });
    expect(rec('every other fri')).toMatchObject({ freq: 'week', interval: 2, weekdays: [4] });
    expect(rec('every weekday')).toMatchObject({ weekdays: [0, 1, 2, 3, 4] });
    expect(rec('every 15th')).toMatchObject({ freq: 'month', monthDay: 15 });
    expect(rec('every last day')).toMatchObject({ freq: 'month', monthDay: -1 });
    expect(rec('every 24 dec')).toMatchObject({ freq: 'year', month: 12, monthDay: 24 });
    expect(rec('every dec 24')).toMatchObject({ freq: 'year', month: 12, monthDay: 24 });
    expect(rec('every month')).toMatchObject({ freq: 'month', interval: 1 });
  });
  it('sets the first date, time and bounds', () => {
    expect(d('every monday')).toBe('2026-12-14');
    expect(d('every day at 9am')).toBe('2026-12-08 09:00');
    expect(d('every morning')).toBe('2026-12-08 09:00');
    expect(d('every 3 days starting 12 dec')).toBe('2026-12-12');
    expect(rec('every day until 24 dec')).toMatchObject({ until: '2026-12-24', text: 'every day until 24 dec' });
    expect(d('every 15th 18:00')).toBe('2026-12-15 18:00');
  });
  it('rejects nonsense', () => {
    expect(rec('every')).toBeNull();
    expect(rec('every thing')).toBeNull();
    expect(rec('every 40th')).toBeNull();
  });
});
