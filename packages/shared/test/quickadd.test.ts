import { describe, expect, it } from 'vitest';
import { parseQuickAdd } from '../src/quickadd';

const ctx = {
  today: '2026-12-08',
  projects: [
    { id: 'p-shop', name: 'shopping list' },
    { id: 'p-shop2', name: 'shopping' },
    { id: 'p-ham', name: 'hamburg list' },
  ],
  sections: [
    { id: 's-ikea', name: 'ikea', projectId: 'p-ham' },
    { id: 's-other', name: 'other stores', projectId: 'p-ham' },
    { id: 's-dairy', name: 'dairy', projectId: 'p-shop' },
  ],
  users: [{ id: 'u-kiwi', name: 'kiwi' }],
  defaultProjectId: 'p-inbox',
};
const q = (text: string, extra = {}) => parseQuickAdd(text, { ...ctx, ...extra });

describe('quick add', () => {
  it('leaves plain text alone', () => {
    const r = q('green tea');
    expect(r).toMatchObject({ title: 'green tea', projectId: null, dueDate: null, labels: [], priority: null });
    expect(r.spans).toEqual([]);
  });
  it('picks everything out of one line', () => {
    const r = q('buy milk tomorrow 5pm #shopping list /dairy @errand p2 {fri} !30m for 20m +kiwi');
    expect(r).toMatchObject({
      title: 'buy milk',
      projectId: 'p-shop',
      sectionId: 's-dairy',
      labels: ['errand'],
      priority: 2,
      dueDate: '2026-12-09',
      dueTime: '17:00',
      deadline: '2026-12-11',
      durationMin: 20,
      assigneeId: 'u-kiwi',
      reminders: [{ kind: 'before', at: null, minutesBefore: 30 }],
    });
  });
  it('matches the longest project name', () => {
    expect(q('eggs #shopping list').projectId).toBe('p-shop');
    expect(q('eggs #shopping').projectId).toBe('p-shop2');
    expect(q('eggs #Shopping List now').title).toBe('eggs now');
  });
  it('matches sections of the chosen project only', () => {
    expect(q('shelf #hamburg list /other stores')).toMatchObject({ title: 'shelf', sectionId: 's-other' });
    expect(q('shelf /ikea')).toMatchObject({ title: 'shelf /ikea', sectionId: null });
    expect(q('shelf /ikea', { defaultProjectId: 'p-ham' })).toMatchObject({ title: 'shelf', sectionId: 's-ikea' });
  });
  it('leaves unknown projects and odd tokens in the title', () => {
    expect(q('tent lamp #2').title).toBe('tent lamp #2');
    expect(q('ask about p5 and 1/2 onion').title).toBe('ask about p5 and 1/2 onion');
    expect(q('450g of "meat"').title).toBe('450g of "meat"');
  });
  it('does not turn ordinary words into dates', () => {
    for (const t of ['sun cream for kiwi', 'sat nav cable', 'tom yum paste', '2 cans corn', 'blood tension thing']) {
      expect(q(t)).toMatchObject({ title: t, dueDate: null });
    }
    expect(q('call mum sun')).toMatchObject({ title: 'call mum', dueDate: '2026-12-13' });
    expect(q('sun 10am call mum')).toMatchObject({ title: 'call mum', dueDate: '2026-12-13', dueTime: '10:00' });
  });
  it('handles recurring dates', () => {
    const r = q('water plants every 3 days');
    expect(r).toMatchObject({ title: 'water plants', dueDate: '2026-12-08' });
    expect(r.recurrence).toMatchObject({ freq: 'day', interval: 3, text: 'every 3 days' });
  });
  it('leaves links alone', () => {
    const r = q('read https://example.com/a#today @later');
    expect(r).toMatchObject({ title: 'read https://example.com/a#today', labels: ['later'], dueDate: null });
  });
  it('can be told to skip dates or single phrases', () => {
    expect(q('lunch tomorrow', { dates: false })).toMatchObject({ title: 'lunch tomorrow', dueDate: null });
    expect(q('lunch tomorrow p1', { ignore: ['tomorrow'] })).toMatchObject({
      title: 'lunch tomorrow', dueDate: null, priority: 1,
    });
  });
  it('reports spans', () => {
    expect(q('a fri p1').spans).toEqual([
      { start: 2, end: 5, kind: 'date' },
      { start: 6, end: 8, kind: 'priority' },
    ]);
  });
  it('takes an absolute reminder', () => {
    expect(q('dentist fri 3pm !fri 2pm').reminders).toEqual([{ kind: 'at', at: '2026-12-11T14:00', minutesBefore: null }]);
  });
});
