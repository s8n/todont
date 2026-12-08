// Golden files for the Android port. The Kotlin implementations of the date
// parser, Quick Add, recurrence, filters and link handling replay these and
// must produce the same output. Regenerate with:
//   UPDATE_FIXTURES=1 pnpm --filter @todont/shared test

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseDate } from '../src/nldate';
import { parseQuickAdd } from '../src/quickadd';
import { anchorRule, firstOccurrence, nextOccurrence } from '../src/recurrence';
import { parseFilter, filterError, type FilterContext } from '../src/filter';
import { applyLinkTitles, findBareUrls, parseInline, plainText } from '../src/links';
import { formatDue } from '../src/dates';
import type { Recurrence, Task } from '../src/model';

const TODAY = '2026-12-08'; // a Tuesday

const dateInputs = [
  'today', 'tod', 'tomorrow', 'tom', 'tom 5pm', 'at 9 tomorrow', 'at 10', 'every 2nd monday', 'every month', 'every year', 'tmr', 'tmrw 5pm', 'yesterday', 'mon', 'tue', 'wednesday', 'thu 9am', 'fri', 'saturday', 'sun',
  'next mon', 'next friday', 'this friday', 'on friday', 'next week', 'next month', 'weekend', 'this weekend', 'next weekend',
  'end of month', 'eom', 'in 3 days', 'in 1 day', 'in 2 weeks', 'in a week', 'in a month', 'in 2 months', 'in a year',
  '12 dec', '1 dec', 'dec 24', 'dec 24th', '3rd march 2028', 'march 3, 2028', '24.12.', '24.12.2027', '1.1.27', '2027-02-03',
  '5pm', '5:30pm', '5 pm', '17:30', '9am tomorrow', 'noon', 'midnight', '12am', '12pm', 'fri 9:15am', 'tomorrow at 5', 'tomorrow at 17',
  'today 23:59', 'at 5pm', '29 feb', 'feb 29 2028',
  'every day', 'daily', 'weekly', 'monthly', 'yearly', 'every 3 days', 'every other day', 'every other week', 'every 2 weeks',
  'every! 2 weeks', 'every! day', 'every monday', 'every mon, wed and fri', 'every mon and thu', 'every tue, thu', 'every other fri',
  'every weekday', 'every workday', 'every weekend', 'every 15th', 'every 1st', 'every 31', 'every last day', 'every last day of the month',
  'every 24 dec', 'every dec 24', 'every 24th of december', 'every month', 'every 3 months', 'every year', 'every morning',
  'every evening', 'every day at 9am', 'every monday 18:00', 'every 3 days starting 12 dec', 'every day until 24 dec',
  'every week from next mon until end of month', 'ev day', 'each friday',
  '', 'milk', '30.02.', '25:00', '1/2', '24.12', 'at 5', 'feb 30 2027', 'every', 'every thing', 'every 40th', 'next', 'in days', '13pm',
];

const qaCtx = {
  today: TODAY,
  projects: [
    { id: 'p-shop', name: 'shopping list' },
    { id: 'p-shop2', name: 'shopping' },
    { id: 'p-ham', name: 'hamburg list' },
    { id: 'p-why', name: 'why 2025 (formerly emf camp 2024)' },
  ],
  sections: [
    { id: 's-ikea', name: 'ikea', projectId: 'p-ham' },
    { id: 's-other', name: 'other stores', projectId: 'p-ham' },
    { id: 's-dairy', name: 'dairy', projectId: 'p-shop' },
  ],
  users: [{ id: 'u-kiwi', name: 'kiwi' }, { id: 'u-dx', name: 'dx' }],
  defaultProjectId: 'p-inbox',
};

const qaInputs: { text: string; ctx?: Record<string, unknown> }[] = [
  { text: 'green tea' },
  { text: 'buy milk tomorrow 5pm #shopping list /dairy @errand p2 {fri} !30m for 20m +kiwi' },
  { text: 'eggs #shopping list' }, { text: 'eggs #shopping' }, { text: 'eggs #Shopping List now' }, { text: '#hamburg list bedside lights?' },
  { text: 'tent #why 2025 (formerly emf camp 2024) p1' },
  { text: 'shelf #hamburg list /other stores' }, { text: 'shelf /ikea' }, { text: 'shelf /ikea', ctx: { defaultProjectId: 'p-ham' } },
  { text: 'tent lamp #2' }, { text: 'ask about p5 and 1/2 onion' }, { text: '450g of "meat"' }, { text: 'sun cream for kiwi' },
  { text: 'Call Tom' }, { text: 'call tom 5pm' }, { text: 'Check email at 9 tomorrow' }, { text: 'meet at 10' }, { text: 'Team sync every 2nd monday' },
  { text: 'sat nav cable' }, { text: 'tom yum paste' }, { text: '2 cans corn' }, { text: 'call mum sun' }, { text: 'sun 10am call mum' },
  { text: 'a fri p1' }, { text: 'water plants every 3 days' }, { text: 'bins every other mon at 7am @home' },
  { text: 'read https://example.com/a#today @later' }, { text: '[notes](https://example.com/p1) p3' },
  { text: 'lunch tomorrow', ctx: { dates: false } }, { text: 'lunch tomorrow p1', ctx: { ignore: ['tomorrow'] } },
  { text: 'dentist fri 3pm !fri 2pm' }, { text: 'dentist fri 3pm !1h !10m' }, { text: 'pay rent {end of month} every 1st' },
  { text: 'run for 45 min tomorrow' }, { text: 'wait for 2h' }, { text: 'look for 3 apartments' },
  { text: 'p1 p2 only the first counts' }, { text: '@a @b @a labels' }, { text: 'email@example.com is not a label' },
  { text: 'for dx +dx' }, { text: '  spaced   out   today  ' }, { text: 'today' }, { text: 'meet at 5' }, { text: 'ikea meatballs' },
  { text: 'rundfunkbeitrag 15.1.' }, { text: 'two dates tomorrow and fri' }, { text: '!nope and {nope} stay' },
];

const recur = (x: Partial<Recurrence>): Recurrence => ({ freq: 'day', interval: 1, text: '', ...x });
const recurCases: { rule: Recurrence; due: string | null; today: string }[] = [];
for (const rule of [
  recur({}), recur({ interval: 3 }), recur({ freq: 'week' }), recur({ freq: 'week', interval: 2 }),
  recur({ freq: 'week', weekdays: [0, 4] }), recur({ freq: 'week', interval: 2, weekdays: [0] }), recur({ freq: 'week', weekdays: [5, 6] }),
  recur({ freq: 'month' }), recur({ freq: 'month', monthDay: 15 }), recur({ freq: 'month', monthDay: 31 }), recur({ freq: 'month', monthDay: -1 }),
  recur({ freq: 'month', interval: 3 }), recur({ freq: 'year' }), recur({ freq: 'year', month: 2, monthDay: 29 }), recur({ freq: 'year', month: 12, monthDay: 24 }),
  recur({ interval: 2, fromCompletion: true }), recur({ freq: 'week', interval: 2, fromCompletion: true }), recur({ freq: 'month', fromCompletion: true }),
  recur({ until: '2026-12-20' }), recur({ freq: 'week', weekdays: [2], until: '2026-12-09' }),
]) {
  for (const [due, today] of [
    ['2026-12-08', TODAY], ['2026-12-01', TODAY], ['2026-12-20', TODAY], [null, TODAY], ['2026-01-31', '2026-01-31'], ['2027-12-31', '2027-12-31'], ['2028-02-29', '2028-02-29'],
  ] as const) {
    recurCases.push({ rule, due, today });
  }
}

const baseTask: Task = {
  id: 't', projectId: 'p-work', sectionId: null, parentId: null, title: 'Write report', description: 'for the board', priority: 4,
  labels: [], dueDate: null, dueTime: null, recurrence: null, deadline: null, durationMin: null, assigneeId: null, sortOrder: 1,
  collapsed: false, completedAt: null, completedBy: null, createdBy: 'me', createdAt: Date.UTC(2026, 11, 1, 12),
};
const filterTasks: Partial<Task>[] = [
  {}, { dueDate: '2026-12-08' }, { dueDate: '2026-12-08', dueTime: '17:00', priority: 1 }, { dueDate: '2026-12-07', priority: 2 },
  { dueDate: '2026-12-09', labels: ['waiting'] }, { dueDate: '2026-12-14', labels: ['Waiting', 'next'], projectId: 'p-home' },
  { dueDate: '2026-12-15', sectionId: 's1' }, { parentId: 'x', assigneeId: 'me' }, { assigneeId: 'k', projectId: 'p-home', deadline: '2026-12-08' },
  { recurrence: recur({ text: 'every day' }), dueDate: '2026-12-11', priority: 3 }, { createdAt: Date.UTC(2026, 11, 8, 12), title: 'Fix bike' },
];
const filterQueries = [
  'all', 'today', 'tomorrow', 'overdue', 'od', 'no date', 'no due date', 'no time', 'recurring', 'p1', 'p4', 'no priority', '@waiting', '@wait*',
  'no labels', '#work', '##work', '#home stuff', '#*stuff', '/waiting', 'no section', 'search: report', 'search: BIKE', 'assigned', 'assigned to: me',
  'assigned to: kiwi', 'assigned to: others', 'shared', 'subtask', '!subtask', '7 days', 'next 7 days', '-7 days', 'due before: 12 dec',
  'due after: +3 days', 'due: fri', 'date: today', 'fri', 'next week', 'deadline: today', 'no deadline', 'created: today', 'created before: -3 days',
  'p1 & today', 'p1 | today', '!no date & !p4', '(p1 | p2) & #work', '(p1 | p2) & !#work', 'p1 | p2 & no date', '!(today | overdue)',
  'today & (@waiting | @next)', 'overdue, today & p1', 'p1 &', '(p1', 'florp', 'due before: florp', '', 'p1 )', '& p1',
];
const filterCtx: FilterContext = {
  today: TODAY,
  me: 'me',
  projectName: (id) => ({ 'p-work': 'Work', 'p-home': 'home stuff' })[id],
  sectionName: (id) => ({ s1: 'Waiting' })[id],
  userName: (id) => ({ me: 'ave', k: 'kiwi' })[id],
  isShared: (id) => id === 'p-home',
  dateOf: (ms) => new Date(ms).toISOString().slice(0, 10),
};

const linkTexts = [
  'see https://a.example/x, and [t](https://b.example) and <https://c.example> (https://d.example/y).',
  'https://en.wikipedia.org/wiki/Lasagna_(dish)', 'no links here', 'https://a.example', 'two https://a.example/1 https://a.example/2!',
  'a **b** [c \\[d\\]](https://e.example) `f` https://g.example.', '[x](javascript:alert(1))', '**450g** of [mozz](https://x.example)',
  '2 * 3 * 4', '*italic* and ~~gone~~ and **bold *both***', 'some from https://a.example/x.', 'http://', 'trailing https://a.example/(x)',
];
const linkTitles = {
  'https://a.example/x': 'Easy [Lasagna]\n Recipe', 'https://a.example': 'A', 'https://a.example/1': 'One', 'https://a.example/(x)': 'Paren',
  'https://en.wikipedia.org/wiki/Lasagna_(dish)': 'Lasagna - Wikipedia',
};

function build() {
  return {
    nldate: { today: TODAY, cases: dateInputs.map((input) => ({ input, out: parseDate(input, TODAY) })) },
    quickadd: {
      context: qaCtx,
      cases: qaInputs.map(({ text, ctx }) => ({ text, ctx: ctx ?? null, out: parseQuickAdd(text, { ...qaCtx, ...(ctx ?? {}) } as any) })),
    },
    recurrence: {
      next: recurCases.map((c) => ({ ...c, out: nextOccurrence(c.rule, c.due, c.today) })),
      first: recurCases.filter((c) => c.due === '2026-12-08').map((c) => ({ rule: c.rule, today: c.today, out: firstOccurrence(c.rule, c.today) })),
      anchor: recurCases.map((c) => ({ rule: c.rule, due: c.due, out: anchorRule(c.rule, c.due) })),
      formatDue: [
        ['2026-12-08', null], ['2026-12-09', '17:00'], ['2026-12-07', null], ['2026-12-11', null], ['2026-12-14', '09:05'], ['2026-12-15', null],
        ['2026-12-24', null], ['2027-01-24', null], ['2026-11-30', null], ['2025-12-08', null],
      ].map(([date, time]) => ({ date, time, today: TODAY, out: formatDue(date!, TODAY, time) })),
    },
    filter: {
      today: TODAY,
      me: 'me',
      projects: { 'p-work': 'Work', 'p-home': 'home stuff' },
      sections: { s1: 'Waiting' },
      users: { me: 'ave', k: 'kiwi' },
      shared: ['p-home'],
      base: baseTask,
      tasks: filterTasks,
      cases: filterQueries.map((query) => {
        const error = filterError(query);
        if (error) return { query, error, groups: null, matches: null };
        const groups = parseFilter(query);
        return {
          query,
          error: null,
          groups: groups.map((g) => g.text),
          // For each group, the indexes of the tasks it matches.
          matches: groups.map((g) => filterTasks.map((t, i) => (g.test({ ...baseTask, ...t }, filterCtx) ? i : -1)).filter((i) => i >= 0)),
        };
      }),
    },
    links: {
      titles: linkTitles,
      cases: linkTexts.map((text) => ({
        text,
        bare: findBareUrls(text),
        titled: applyLinkTitles(text, linkTitles),
        inline: parseInline(text),
        plain: plainText(text),
      })),
    },
  };
}

describe('fixtures for the Android port', () => {
  const built = build();
  for (const [name, data] of Object.entries(built)) {
    it(`fixtures/${name}.json is current`, () => {
      const path = fileURLToPath(new URL(`../../../fixtures/${name}.json`, import.meta.url));
      const text = JSON.stringify(data, null, 1) + '\n';
      if (process.env.UPDATE_FIXTURES || !existsSync(path)) writeFileSync(path, text);
      expect(readFileSync(path, 'utf8')).toBe(text);
    });
  }
});
