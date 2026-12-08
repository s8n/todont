import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { parseCsv, readZipText, todoistExportToChanges } from '../src/todoistCsv';

const HEADER = 'TYPE,CONTENT,DESCRIPTION,ICON,IS_COLLAPSED,PRIORITY,INDENT,AUTHOR,RESPONSIBLE,DATE,DATE_LANG,TIMEZONE,DURATION,DURATION_UNIT,DEADLINE,DEADLINE_LANG,REMINDER_TYPE,REMINDER_OFFSET,REMINDER_DATE,REMINDER_DATE_LANG';
const recipes = `${HEADER}
meta,view_style=list,,,,,,,,,,,,,,,,,,
,,,,,,,,,,,,,,,,,,,
task,lasagna,[Easy Homemade Lasagna Recipe - Spend With Pennies](https://www.spendwithpennies.com/easy-homemade-lasagna/),,,4,1,ave (38190742),,,,Europe/Berlin,,,,,,,,
task,450g of mozz,,,,4,2,ave (38190742),,,,Europe/Berlin,,,,,,,,
task,"450g of ""meat""",ideally: grün gold seitan hack,,,4,2,ave (38190742),,,,Europe/Berlin,,,,,,,,
task,empanadas carne,"some from [Empanadas argentinas de carne, para hacerlas en casa paso a paso](https://www.bonviveur.es/recetas/empanadas-argentinas-de-carne)

and some from [Empanadas argentinas de carne fritas o al horno - PequeRecetas](https://www.pequerecetas.com/receta/empanadas-de-carne/)",,,4,1,ave (38190742),,,,Europe/Berlin,,,,,,,,
task,2 big onions,,,,4,2,ave (38190742),,,,Europe/Berlin,,,,,,,,
task,"garlic, peeled – 10 g",,,,4,2,ave (38190742),,,,Europe/Berlin,,,,,,,,
,,,,,,,,,,,,,,,,,,,
`;
const camp = `${HEADER}
meta,view_style=board,,,,,,,,,,,,,,,,,,
section,things to pack,,,False,,,,,,,,,,,,,,,
task,clothes pegs @camp @small,,,,1,1,ave (1),,,,Europe/Berlin,,,,,,,,
task,water plants,,,,2,1,ave (1),,every 3 days,en,Europe/Berlin,45,minute,12 dec,en,,,,
note,bring the long hose,,,,,,,,,,,,,,,,,,
task,odd date,,,,4,1,ave (1),,jeden zweiten Montag,de,Europe/Berlin,,,,,,,,
section,tent luggage,,,True,,,,,,,,,,,,,,,
task,isomat ave,,,,4,1,ave (1),,,,Europe/Berlin,,,,,,,,
`;

describe('Todoist export', () => {
  it('parses CSV with quotes, commas and line breaks in fields', () => {
    expect(parseCsv('a,"b ""c"", d","e\nf"\r\n1,2,3\n')).toEqual([['a', 'b "c", d', 'e\nf'], ['1', '2', '3']]);
  });

  it('turns project files into projects, subtasks and descriptions', () => {
    const { data, unreadDates } = todoistExportToChanges(
      [{ name: 'recipes [6Vxf6hvjP9QGH7Gf].csv', text: recipes }, { name: 'Inbox [6HQ2XjV2p5rhMp6V].csv', text: `${HEADER}\ntask,call mum,,,,4,1,ave (1),,,,,,,,,,,,\n` }],
      '2026-12-08',
    );
    expect(unreadDates).toBe(0);
    expect(data.projects!.map((p) => [p.name, p.isInbox, p.view])).toEqual([['recipes', false, 'list'], ['Inbox', true, 'list']]);
    const tasks = data.tasks!.filter((t) => t.projectId === data.projects![0]!.id);
    expect(tasks.map((t) => t.title)).toEqual(['lasagna', '450g of mozz', '450g of "meat"', 'empanadas carne', '2 big onions', 'garlic, peeled – 10 g']);
    const lasagna = tasks[0]!;
    expect(lasagna).toMatchObject({ parentId: null, priority: 4, description: '[Easy Homemade Lasagna Recipe - Spend With Pennies](https://www.spendwithpennies.com/easy-homemade-lasagna/)' });
    expect(tasks[1]!.parentId).toBe(lasagna.id);
    expect(tasks[2]).toMatchObject({ parentId: lasagna.id, description: 'ideally: grün gold seitan hack' });
    expect(tasks[3]!.parentId).toBeNull();
    expect(tasks[3]!.description).toContain('paso a paso](https://www.bonviveur.es/recetas/empanadas-argentinas-de-carne)\n\nand some from');
    expect(tasks[4]!.parentId).toBe(tasks[3]!.id);
    expect(tasks.map((t) => t.sortOrder)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('reads sections, labels, priorities, dates, durations and notes', () => {
    const { data, unreadDates } = todoistExportToChanges([{ name: 'why 2025 (formerly emf camp 2024) [abc].csv', text: camp }], '2026-12-08');
    expect(data.projects![0]).toMatchObject({ name: 'why 2025 (formerly emf camp 2024)', view: 'board' });
    expect(data.sections!.map((s) => [s.name, s.collapsed])).toEqual([['things to pack', false], ['tent luggage', true]]);
    const [pegs, plants, odd, isomat] = data.tasks!;
    expect(pegs).toMatchObject({ title: 'clothes pegs', labels: ['camp', 'small'], priority: 1, sectionId: data.sections![0]!.id });
    expect(plants).toMatchObject({ priority: 2, dueDate: '2026-12-08', durationMin: 45, deadline: '2026-12-12' });
    expect(plants!.recurrence).toMatchObject({ freq: 'day', interval: 3 });
    expect(data.comments).toEqual([expect.objectContaining({ taskId: plants!.id, content: 'bring the long hose' })]);
    expect(unreadDates).toBe(1);
    expect(odd).toMatchObject({ dueDate: null, description: 'Date in Todoist: jeden zweiten Montag' });
    expect(isomat!.sectionId).toBe(data.sections![1]!.id);
  });

  it('reads the CSV files out of a zip', async () => {
    const enc = new TextEncoder();
    const entries = [
      { name: 'recipes [6Vxf].csv', data: enc.encode(recipes), deflate: true },
      { name: 'notes.txt', data: enc.encode('ignore me'), deflate: false },
      { name: 'Inbox [6HQ2].csv', data: enc.encode(`${HEADER}\n`), deflate: false },
    ];
    const parts: Uint8Array[] = [];
    const central: Uint8Array[] = [];
    let offset = 0;
    for (const e of entries) {
      const body = e.deflate ? new Uint8Array(deflateRawSync(e.data)) : e.data;
      const name = enc.encode(e.name);
      const local = new Uint8Array(30 + name.length);
      const lv = new DataView(local.buffer);
      lv.setUint32(0, 0x04034b50, true); lv.setUint16(8, e.deflate ? 8 : 0, true);
      lv.setUint32(18, body.length, true); lv.setUint32(22, e.data.length, true); lv.setUint16(26, name.length, true);
      local.set(name, 30);
      const cd = new Uint8Array(46 + name.length);
      const cv = new DataView(cd.buffer);
      cv.setUint32(0, 0x02014b50, true); cv.setUint16(10, e.deflate ? 8 : 0, true);
      cv.setUint32(20, body.length, true); cv.setUint32(24, e.data.length, true); cv.setUint16(28, name.length, true); cv.setUint32(42, offset, true);
      cd.set(name, 46);
      parts.push(local, body);
      central.push(cd);
      offset += local.length + body.length;
    }
    const cdSize = central.reduce((n, c) => n + c.length, 0);
    const end = new Uint8Array(22);
    const ev = new DataView(end.buffer);
    ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, entries.length, true); ev.setUint16(10, entries.length, true);
    ev.setUint32(12, cdSize, true); ev.setUint32(16, offset, true);
    const zip = new Uint8Array(await new Blob([...parts, ...central, end] as BlobPart[]).arrayBuffer());

    const files = await readZipText(zip.buffer as ArrayBuffer, (n) => n.toLowerCase().endsWith('.csv'));
    expect(files.map((f) => f.name)).toEqual(['recipes [6Vxf].csv', 'Inbox [6HQ2].csv']);
    expect(files[0]!.text).toBe(recipes);
    await expect(readZipText(new TextEncoder().encode('not a zip at all, just text').buffer as ArrayBuffer, () => true)).rejects.toThrow(/not a zip/);
  });
});

import { changesToTodoistCsv, makeZip } from '../src/todoistCsv';

describe('writing a Todoist export', () => {
  const now = 1;
  const base = { deletedAt: null, createdAt: now, updatedAt: now };
  const task = (id: string, title: string, extra: Record<string, unknown> = {}) => ({
    ...base, id, projectId: 'p', sectionId: null, parentId: null, title, description: '', priority: 4, labels: [],
    dueDate: null, dueTime: null, recurrence: null, deadline: null, durationMin: null, sortOrder: 1, collapsed: false,
    completedAt: null, assigneeId: null, ...extra,
  });
  const data = {
    projects: [{ ...base, id: 'p', name: 'recipes', color: 'charcoal', description: '', view: 'board', showCompleted: false, isInbox: false, archivedAt: null }],
    sections: [{ ...base, id: 's', projectId: 'p', name: 'mains', sortOrder: 1, collapsed: false }],
    tasks: [
      task('a', 'lasagna, "the good one"', { description: 'line one\nline two', labels: ['dinner'], priority: 2, sortOrder: 1 }),
      task('b', '450g of mozz', { parentId: 'a', sortOrder: 1 }),
      task('c', 'done already', { completedAt: 5, sortOrder: 2 }),
      task('d', 'cowboy pie', { sectionId: 's', dueDate: '2026-12-24', dueTime: '18:00', sortOrder: 1 }),
    ],
    comments: [{ ...base, id: 'n', projectId: 'p', taskId: 'a', userId: 'u', content: 'double the sauce', attachment: null }],
  } as any;

  it('round-trips through the importer', async () => {
    const files = changesToTodoistCsv(data);
    expect(files.map((f) => f.name)).toEqual(['recipes.csv']);
    const zipped = makeZip(files);
    const back = await readZipText(zipped.buffer as ArrayBuffer, () => true);
    expect(back).toEqual(files);
    const { data: again, unreadDates } = todoistExportToChanges(back, '2026-12-08', now);
    expect(unreadDates).toBe(0);
    expect(again.projects![0]).toMatchObject({ name: 'recipes', view: 'board' });
    expect(again.sections!.map((s) => s.name)).toEqual(['mains']);
    const t = Object.fromEntries(again.tasks!.map((x) => [x.title, x]));
    expect(Object.keys(t)).toEqual(['lasagna, "the good one"', '450g of mozz', 'cowboy pie']);
    expect(t['lasagna, "the good one"']).toMatchObject({ description: 'line one\nline two', labels: ['dinner'], priority: 2, parentId: null });
    expect(t['450g of mozz']!.parentId).toBe(t['lasagna, "the good one"']!.id);
    expect(t['cowboy pie']).toMatchObject({ dueDate: '2026-12-24', dueTime: '18:00', sectionId: again.sections![0]!.id });
    expect(again.comments!.map((c) => c.content)).toEqual(['double the sauce']);
  });
});
