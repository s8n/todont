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
          collapsed: truthy(col(row, 'IS_COLLAPSED')), showCompleted: false, hideChecks: false, createdAt: now,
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

// ---- writing -------------------------------------------------------------------

const HEADER =
  'TYPE,CONTENT,DESCRIPTION,ICON,IS_COLLAPSED,PRIORITY,INDENT,AUTHOR,RESPONSIBLE,DATE,DATE_LANG,TIMEZONE,DURATION,DURATION_UNIT,DEADLINE,DEADLINE_LANG,REMINDER_TYPE,REMINDER_OFFSET,REMINDER_DATE,REMINDER_DATE_LANG';
const WIDTH = HEADER.split(',').length;

function csvField(v: string): string {
  return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

/**
 * One CSV per project, in the layout of Todoist's own export, so Todoist's
 * "Import from CSV" (and this app's importer) can read it. Open tasks only:
 * the format has no place for completed ones. Comments become note rows.
 */
export function changesToTodoistCsv(data: Changes): NamedText[] {
  const live = <T extends { deletedAt?: number | null }>(rows: T[] | undefined) => (rows ?? []).filter((r) => !r.deletedAt);
  const byOrder = (a: { sortOrder: number }, b: { sortOrder: number }) => a.sortOrder - b.sortOrder;
  const tasks = live(data.tasks).filter((t) => !t.completedAt);
  const comments = live(data.comments);
  const used = new Set<string>();

  return live(data.projects).map((project) => {
    const lines: string[] = [HEADER];
    const row = (cells: Record<string, string>) => {
      const out = new Array<string>(WIDTH).fill('');
      HEADER.split(',').forEach((key, i) => (out[i] = csvField(cells[key] ?? '')));
      lines.push(out.join(','));
    };
    const blank = () => lines.push(new Array(WIDTH).fill('').join(','));
    row({ TYPE: 'meta', CONTENT: `view_style=${project.view}` });
    blank();

    const mine = tasks.filter((t) => t.projectId === project.id);
    const notes = (taskId: string | null) => {
      for (const c of comments.filter((x) => (taskId ? x.taskId === taskId : x.projectId === project.id && !x.taskId))) {
        if (c.content.trim()) row({ TYPE: 'note', CONTENT: c.content });
      }
    };
    const writeTask = (t: (typeof mine)[number], indent: number) => {
      const labels = (t.labels ?? []).map((l) => ` @${l}`).join('');
      row({
        TYPE: 'task',
        CONTENT: t.title + labels,
        DESCRIPTION: t.description ?? '',
        IS_COLLAPSED: t.collapsed ? 'true' : '',
        PRIORITY: String(t.priority ?? 4),
        INDENT: String(indent),
        DATE: t.recurrence?.text ?? (t.dueDate ? t.dueDate + (t.dueTime ? ` ${t.dueTime}` : '') : ''),
        DATE_LANG: t.dueDate || t.recurrence ? 'en' : '',
        DURATION: t.durationMin ? String(t.durationMin) : '',
        DURATION_UNIT: t.durationMin ? 'minute' : '',
        DEADLINE: t.deadline ?? '',
        DEADLINE_LANG: t.deadline ? 'en' : '',
      });
      notes(t.id);
      // Todoist nests four levels below a task; deeper ones are written at the deepest.
      for (const child of mine.filter((x) => x.parentId === t.id).sort(byOrder)) writeTask(child, Math.min(indent + 1, 5));
    };
    const writeTop = (sectionId: string | null) => {
      for (const t of mine.filter((x) => !x.parentId && (x.sectionId ?? null) === sectionId).sort(byOrder)) writeTask(t, 1);
    };
    notes(null);
    writeTop(null);
    for (const s of live(data.sections).filter((x) => x.projectId === project.id).sort(byOrder)) {
      blank();
      row({ TYPE: 'section', CONTENT: s.name, IS_COLLAPSED: s.collapsed ? 'true' : '' });
      writeTop(s.id);
    }
    blank();

    let name = (project.name.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'project').slice(0, 80);
    for (let n = 2; used.has(name.toLowerCase()); n++) name = `${name.replace(/ \(\d+\)$/, '')} (${n})`;
    used.add(name.toLowerCase());
    return { name: `${name}.csv`, text: lines.join('\n') + '\n' };
  });
}

let crcTable: Uint32Array | null = null;
function crc32(bytes: Uint8Array): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (const b of bytes) crc = crcTable[(crc ^ b) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** A zip archive of text files, stored without compression (they are small, and it needs no library). */
export function makeZip(files: NamedText[]): Uint8Array {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name);
    const body = enc.encode(f.text);
    const crc = crc32(body);
    const head = (signature: number, extra: number) => {
      const b = new Uint8Array(extra + name.length);
      const v = new DataView(b.buffer);
      v.setUint32(0, signature, true);
      return { b, v };
    };
    // Shared fields of the local and central headers; bit 11 of the flags says names are UTF-8.
    const common = (v: DataView, at: number) => {
      v.setUint16(at, 20, true);
      v.setUint16(at + 2, 0x0800, true);
      v.setUint16(at + 4, 0, true);
      v.setUint16(at + 6, 0, true);
      v.setUint16(at + 8, 0x21, true); // 1 January 1980, the format's zero date
      v.setUint32(at + 10, crc, true);
      v.setUint32(at + 14, body.length, true);
      v.setUint32(at + 18, body.length, true);
      v.setUint16(at + 22, name.length, true);
    };
    const local = head(0x04034b50, 30);
    common(local.v, 4);
    local.b.set(name, 30);
    const dir = head(0x02014b50, 46);
    dir.v.setUint16(4, 20, true);
    common(dir.v, 6);
    dir.v.setUint32(42, offset, true);
    dir.b.set(name, 46);
    parts.push(local.b, body);
    central.push(dir.b);
    offset += local.b.length + body.length;
  }
  const dirSize = central.reduce((n, b) => n + b.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, dirSize, true);
  ev.setUint32(16, offset, true);
  const out = new Uint8Array(offset + dirSize + 22);
  let at = 0;
  for (const b of [...parts, ...central, end]) {
    out.set(b, at);
    at += b.length;
  }
  return out;
}
