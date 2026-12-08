import { describe, expect, it } from 'vitest';
import { applyLinkTitles, findBareUrls, parseInline, plainText } from '../src/links';
import { childrenIndex, descendants, duplicateOps, orderBetween } from '../src/tree';
import type { Task } from '../src/model';

describe('links', () => {
  it('finds bare urls only', () => {
    const text = 'see https://a.example/x, and [t](https://b.example) and <https://c.example> (https://d.example/y).';
    expect(findBareUrls(text).map((u) => u.url)).toEqual(['https://a.example/x', 'https://d.example/y']);
    expect(findBareUrls('https://en.wikipedia.org/wiki/Lasagna_(dish)')[0]!.url).toBe(
      'https://en.wikipedia.org/wiki/Lasagna_(dish)',
    );
  });
  it('applies titles', () => {
    expect(applyLinkTitles('some from https://a.example/x.', { 'https://a.example/x': 'Easy [Lasagna]\n Recipe' })).toBe(
      'some from [Easy \\[Lasagna\\] Recipe](https://a.example/x).',
    );
    expect(applyLinkTitles('https://a.example', {})).toBe('https://a.example');
    const once = applyLinkTitles('https://a.example/(x)', { 'https://a.example/(x)': 'T' });
    expect(once).toBe('[T](https://a.example/%28x%29)');
    expect(findBareUrls(once)).toEqual([]);
  });
  it('parses inline markdown', () => {
    expect(parseInline('a **b** [c \\[d\\]](https://e.example) `f` https://g.example.')).toEqual([
      { t: 'text', text: 'a ' },
      { t: 'bold', children: [{ t: 'text', text: 'b' }] },
      { t: 'text', text: ' ' },
      { t: 'link', text: 'c [d]', url: 'https://e.example' },
      { t: 'text', text: ' ' },
      { t: 'code', text: 'f' },
      { t: 'text', text: ' ' },
      { t: 'link', text: 'https://g.example', url: 'https://g.example' },
      { t: 'text', text: '.' },
    ]);
    expect(parseInline('[x](javascript:alert(1))')[0]).toMatchObject({ t: 'text' });
    expect(plainText('**450g** of [mozz](https://x.example)')).toBe('450g of mozz');
    expect(plainText('2 * 3 * 4')).toBe('2 * 3 * 4');
  });
});

describe('duplicate', () => {
  const t = (id: string, parentId: string | null, extra: Partial<Task> = {}): Task => ({
    id, projectId: 'recipes', sectionId: 'sec', parentId, title: id, description: `${id} notes`, priority: 4,
    labels: ['food'], dueDate: null, dueTime: null, recurrence: null, deadline: null, durationMin: null,
    assigneeId: 'kiwi', sortOrder: 1, collapsed: false, completedAt: null, completedBy: null, createdBy: 'ave',
    createdAt: 1, ...extra,
  });
  const tasks = [
    t('lasagna', null, { sortOrder: 5 }),
    t('mozz', 'lasagna', { sortOrder: 1, completedAt: 99, completedBy: 'ave' }),
    t('meat', 'lasagna', { sortOrder: 2 }),
    t('seitan', 'meat', { sortOrder: 1 }),
    t('gone', 'lasagna', { sortOrder: 3, deletedAt: 5 }),
    t('other', null),
  ];
  const index = childrenIndex(tasks);
  let n = 0;
  const opts = { now: 1000, userId: 'ave', makeId: () => `new${++n}` };
  const target = { projectId: 'shopping', sectionId: null, parentId: null, sortOrder: 10 };

  it('lists descendants parents first', () => {
    expect(descendants('lasagna', index).map((x) => x.id)).toEqual(['mozz', 'meat', 'seitan']);
  });
  it('deep-copies with new ids, uncompleted', () => {
    n = 0;
    const ops = duplicateOps(tasks[0]!, index, target, opts);
    expect(ops.map((o) => [o.id, o.fields.title, o.fields.parentId, o.fields.sortOrder])).toEqual([
      ['new1', 'lasagna', null, 10],
      ['new2', 'mozz', 'new1', 1],
      ['new3', 'meat', 'new1', 2],
      ['new4', 'seitan', 'new3', 1],
    ]);
    for (const o of ops) {
      expect(o.fields).toMatchObject({ projectId: 'shopping', sectionId: null, completedAt: null, assigneeId: null });
    }
    expect(ops[1]!.fields).toMatchObject({ description: 'mozz notes', labels: ['food'] });
  });
  it('copies subtasks only as top-level tasks', () => {
    n = 0;
    const ops = duplicateOps(tasks[0]!, index, target, { ...opts, subtasksOnly: true });
    expect(ops.map((o) => [o.fields.title, o.fields.parentId, o.fields.sortOrder])).toEqual([
      ['mozz', null, 10],
      ['meat', null, 11],
      ['seitan', 'new2', 1],
    ]);
  });
  it('keeps the assignee inside the same project', () => {
    const ops = duplicateOps(tasks[5]!, index, { ...target, projectId: 'recipes' }, opts);
    expect(ops[0]!.fields.assigneeId).toBe('kiwi');
  });
  it('orders between neighbours', () => {
    expect(orderBetween(1, 2)).toBe(1.5);
    expect(orderBetween(undefined, 2)).toBe(1);
    expect(orderBetween(3, undefined)).toBe(4);
  });
});
