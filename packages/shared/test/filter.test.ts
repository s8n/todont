import { describe, expect, it } from 'vitest';
import { filterError, parseFilter, type FilterContext } from '../src/filter';
import type { Task } from '../src/model';

const base: Task = {
  id: 't', projectId: 'p-work', sectionId: null, parentId: null, title: 'Write report', description: '',
  priority: 4, labels: [], dueDate: null, dueTime: null, recurrence: null, deadline: null, durationMin: null,
  assigneeId: null, sortOrder: 1, collapsed: false, completedAt: null, completedBy: null, createdBy: 'me',
  createdAt: Date.UTC(2026, 11, 1),
};
const ctx: FilterContext = {
  today: '2026-12-08',
  me: 'me',
  projectName: (id) => ({ 'p-work': 'Work', 'p-home': 'home stuff' })[id],
  sectionName: (id) => ({ s1: 'Waiting' })[id],
  userName: (id) => ({ me: 'ave', k: 'kiwi' })[id],
  isShared: (id) => id === 'p-home',
  dateOf: (ms) => new Date(ms).toISOString().slice(0, 10),
};
const hit = (query: string, t: Partial<Task>) => parseFilter(query).some((g) => g.test({ ...base, ...t }, ctx));

describe('filters', () => {
  it('dates', () => {
    expect(hit('today', { dueDate: '2026-12-08' })).toBe(true);
    expect(hit('today', { dueDate: '2026-12-09' })).toBe(false);
    expect(hit('overdue', { dueDate: '2026-12-07' })).toBe(true);
    expect(hit('no date', {})).toBe(true);
    expect(hit('7 days', { dueDate: '2026-12-14' })).toBe(true);
    expect(hit('7 days', { dueDate: '2026-12-15' })).toBe(false);
    expect(hit('due before: 12 dec', { dueDate: '2026-12-10' })).toBe(true);
    expect(hit('due after: +3 days', { dueDate: '2026-12-10' })).toBe(false);
    expect(hit('fri', { dueDate: '2026-12-11' })).toBe(true);
    expect(hit('created before: -3 days', {})).toBe(true);
    expect(hit('deadline: today', { deadline: '2026-12-08' })).toBe(true);
  });
  it('fields', () => {
    expect(hit('p1', { priority: 1 })).toBe(true);
    expect(hit('@waiting', { labels: ['Waiting'] })).toBe(true);
    expect(hit('@wait*', { labels: ['waiting'] })).toBe(true);
    expect(hit('#work', {})).toBe(true);
    expect(hit('#home stuff', { projectId: 'p-home' })).toBe(true);
    expect(hit('/waiting', { sectionId: 's1' })).toBe(true);
    expect(hit('search: report', {})).toBe(true);
    expect(hit('assigned to: me', { assigneeId: 'me' })).toBe(true);
    expect(hit('assigned to: kiwi', { assigneeId: 'k' })).toBe(true);
    expect(hit('assigned to: others', { assigneeId: 'me' })).toBe(false);
    expect(hit('shared', { projectId: 'p-home' })).toBe(true);
    expect(hit('subtask', { parentId: 'x' })).toBe(true);
    expect(hit('recurring', {})).toBe(false);
  });
  it('operators', () => {
    expect(hit('p1 & today', { priority: 1, dueDate: '2026-12-08' })).toBe(true);
    expect(hit('p1 & today', { priority: 1 })).toBe(false);
    expect(hit('p1 | today', { priority: 1 })).toBe(true);
    expect(hit('!subtask & !no date', { dueDate: '2026-12-08' })).toBe(true);
    expect(hit('(p1 | p2) & #work', { priority: 2 })).toBe(true);
    expect(hit('(p1 | p2) & !#work', { priority: 2 })).toBe(false);
    expect(hit('p1 | p2 & no date', { priority: 1, dueDate: '2026-12-08' })).toBe(true);
  });
  it('comma groups', () => {
    const groups = parseFilter('overdue, today & p1');
    expect(groups.map((g) => g.text)).toEqual(['overdue', 'today & p1']);
  });
  it('reports errors', () => {
    expect(filterError('p1 &')).toMatch(/expected/);
    expect(filterError('(p1')).toMatch(/bracket/);
    expect(filterError('florp')).toMatch(/not a date/);
    expect(filterError('due before: florp')).toMatch(/not a date/);
    expect(filterError('')).toMatch(/empty/);
    expect(filterError('p1 & today')).toBeNull();
  });
});
