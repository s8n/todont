// Reading a Todoist export: a zip with one CSV per project, named like
// "recipes [6Vxf6hvjP9QGH7Gf].csv". The result has the shape of a todont
// export file's data, so the ordinary import takes it from there.

import type { Changes } from './model';
import { parseDate } from './nldate';

/** RFC 4180 CSV: quoted fields may contain commas, doubled quotes and line breaks. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  const s = text.replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

export interface NamedText {
  name: string;
  text: string;
}

export interface TodoistImport {
  data: Changes;
  /** Dates that could not be read; each is kept as a line in its task's description. */
  unreadDates: number;
}

const truthy = (v: string | undefined) => /^(true|1|yes)$/i.test((v ?? '').trim());

/** Convert the CSV files of a Todoist export. `today` anchors relative dates such as "every monday". */
export function todoistExportToChanges(files: NamedText[], today: string, now = Date.now()): TodoistImport {
  const data: Record<string, any[]> = { projects: [], members: [], sections: [], tasks: [], comments: [] };
  let unreadDates = 0;
  let n = 0;
  const id = (kind: string) => `td-${kind}-${++n}`;

  files.forEach((file, fileIndex) => {
    const base = file.name.split('/').pop()!.replace(/\.csv$/i, '');
    const name = base.replace(/\s*\[[^\]]*\]\s*$/, '').trim() || base;
    const rows = parseCsv(file.text);
    const header = rows[0]?.map((h) => h.trim().toUpperCase()) ?? [];
    if (!header.includes('TYPE') || !header.includes('CONTENT')) return;
    const col = (row: string[], key: string) => row[header.indexOf(key)] ?? '';

    const projectId = id('project');
    const project = {
      id: projectId, name, color: 'charcoal', description: '', view: 'list', showCompleted: false,
      isInbox: name === 'Inbox', archivedAt: null, createdAt: now,
    };
    data.projects!.push(project);
    data.members!.push({ id: projectId, projectId, sortOrder: fileIndex + 1, favorite: false });

    let sectionId: string | null = null;
    let sectionOrder = 0;
    let order = 0;
    /** The last task seen at each indent level, for finding parents. */
    const stack: string[] = [];
    let lastTask: string | null = null;

    for (const row of rows.slice(1)) {
      const type = col(row, 'TYPE').trim().toLowerCase();
      const content = col(row, 'CONTENT');
      if (type === 'meta') {
        const m = /view_style=(\w+)/.exec(content);
        if (m) project.view = m[1] === 'board' ? 'board' : m[1] === 'calendar' ? 'calendar' : 'list';
      } else if (type === 'section') {
        sectionId = id('section');
        stack.length = 0;
        lastTask = null;
        data.sections!.push({
          id: sectionId, projectId, name: content.trim() || 'Section', sortOrder: ++sectionOrder,
          collapsed: truthy(col(row, 'IS_COLLAPSED')), createdAt: now,
        });
      } else if (type === 'task') {
        const indent = Math.max(1, parseInt(col(row, 'INDENT'), 10) || 1);
        const taskId = id('task');
        stack.length = indent - 1;
        const parentId = stack[indent - 2] ?? null;
        stack[indent - 1] = taskId;
        lastTask = taskId;

        // Labels are written into the task text as @name.
        const labels: string[] = [];
        let title = content.replace(/(^|\s)@([^\s@#]+)/g, (_m, lead: string, label: string) => {
          if (!labels.includes(label)) labels.push(label);
          return lead;
        });
        // A leading "* " makes an uncompletable heading in Todoist.
        title = title.replace(/^\*\s+/, '').replace(/\s+/g, ' ').trim() || '(untitled)';

        let description = col(row, 'DESCRIPTION');
        let dueDate: string | null = null;
        let dueTime: string | null = null;
        let recurrence = null;
        const dateText = col(row, 'DATE').trim();
        if (dateText) {
          const m = parseDate(dateText, today);
          if (m?.date) {
            dueDate = m.date;
            dueTime = m.time;
            recurrence = m.recurrence;
          } else {
            unreadDates++;
            description += `${description ? '\n\n' : ''}Date in Todoist: ${dateText}`;
          }
        }
        const deadlineText = col(row, 'DEADLINE').trim();
        const deadline = deadlineText ? (parseDate(deadlineText, today)?.date ?? null) : null;
        const amount = parseInt(col(row, 'DURATION'), 10);
        const priority = parseInt(col(row, 'PRIORITY'), 10);
        data.tasks!.push({
          id: taskId, projectId, sectionId, parentId, title, description,
          // The export numbers priorities as the app shows them: 1 is the highest.
          priority: priority >= 1 && priority <= 4 ? priority : 4,
          labels, dueDate, dueTime, recurrence, deadline,
          durationMin: amount > 0 ? (col(row, 'DURATION_UNIT').trim().toLowerCase() === 'day' ? amount * 1440 : amount) : null,
          sortOrder: ++order, collapsed: truthy(col(row, 'IS_COLLAPSED')), completedAt: null, createdAt: now,
        });
      } else if (type === 'note' && content.trim()) {
        // A note belongs to the task above it, or to the project if none came before.
        // File attachments are written as " [[file {…}]]"; the files themselves are not in the export.
        const text = content.replace(/\s*\[\[file\s[^]*?\]\]\s*$/, '').trim();
        if (text) data.comments!.push({ id: id('comment'), projectId, taskId: lastTask, content: text, createdAt: now });
      }
    }
  });
  return { data: data as Changes, unreadDates };
}

// ---- zip ---------------------------------------------------------------------

async function inflateRaw(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes.slice().buffer]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** The text files in a zip archive whose names match `filter`. Enough of the format for exports: stored and deflated entries. */
export async function readZipText(buffer: ArrayBuffer, filter: (name: string) => boolean): Promise<NamedText[]> {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  // The directory is found from the end-of-central-directory record at the back of the file.
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65_557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('This is not a zip file');
  const count = view.getUint16(eocd + 10, true);
  let at = view.getUint32(eocd + 16, true);
  const utf8 = new TextDecoder();
  const out: NamedText[] = [];
  for (let i = 0; i < count; i++) {
    if (view.getUint32(at, true) !== 0x02014b50) throw new Error('The zip file is damaged');
    const method = view.getUint16(at + 10, true);
    const size = view.getUint32(at + 20, true);
    const nameLen = view.getUint16(at + 28, true);
    const extraLen = view.getUint16(at + 30, true);
    const commentLen = view.getUint16(at + 32, true);
    const local = view.getUint32(at + 42, true);
    const name = utf8.decode(bytes.subarray(at + 46, at + 46 + nameLen));
    at += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith('/') || !filter(name)) continue;
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const raw = bytes.subarray(start, start + size);
    if (method !== 0 && method !== 8) throw new Error(`"${name}" uses a compression this importer cannot read`);
    out.push({ name, text: utf8.decode(method === 8 ? await inflateRaw(raw) : raw) });
  }
  return out;
}
