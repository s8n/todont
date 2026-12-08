// Getting data out and in: a single-file export of everything a user can
// see, import of such a file, and import from Todoist.

import { Hono } from 'hono';
import { memberId, newId, type Changes, type Op, type Recurrence } from '@todont/shared';
import { matchDatePhrase } from '@todont/shared';
import { bad, type Env } from '../env';
import { interactiveOnly, requireAuth, type AppEnv } from '../auth/session';
import { pull } from '../sync/engine';
import { loadWorld, run, type World } from '../service';

export const transfer = new Hono<AppEnv>();

export interface ExportFile {
  format: 'todont-export';
  version: 1;
  exportedAt: number;
  user: { id: string; name: string };
  data: Changes;
}

transfer.get('/export', requireAuth(), async (c) => {
  interactiveOnly(c);
  const a = c.get('auth');
  const { changes } = await pull(c.env, a.userId, 0);
  let data: Changes = changes;
  let label = a.userName;
  // ?project=<id>: just that project, as a template to import elsewhere.
  // Open tasks only, without comments, so it starts clean.
  const projectId = c.req.query('project');
  if (projectId) {
    const project = changes.projects?.find((p) => p.id === projectId);
    if (!project) bad('No such project', 404);
    label = project.name.replace(/[^\w-]+/g, '-');
    data = {
      projects: [{ ...project, isInbox: false }],
      sections: changes.sections?.filter((x) => x.projectId === projectId),
      tasks: changes.tasks?.filter((x) => x.projectId === projectId && !x.completedAt),
    };
  }
  const file: ExportFile = { format: 'todont-export', version: 1, exportedAt: Date.now(), user: { id: a.userId, name: a.userName }, data };
  const stamp = new Date().toISOString().slice(0, 10);
  return new Response(JSON.stringify(file), {
    headers: { 'Content-Type': 'application/json', 'Content-Disposition': `attachment; filename="todont-${label}-${stamp}.json"` },
  });
});

export interface ImportSummary {
  projects: number;
  sections: number;
  tasks: number;
  labels: number;
  filters: number;
  comments: number;
}

/**
 * Ops that recreate `data` in `w`'s account under fresh ids. Inbox tasks go to
 * the user's inbox; other projects are created anew (never merged by name),
 * so importing twice gives two copies.
 */
export function importOps(w: World, data: Changes): { ops: Op[]; summary: ImportSummary } {
  const ops: Op[] = [];
  const map = new Map<string, string>();
  const idFor = (old: string) => {
    let id = map.get(old);
    if (!id) map.set(old, (id = newId()));
    return id;
  };
  const summary: ImportSummary = { projects: 0, sections: 0, tasks: 0, labels: 0, filters: 0, comments: 0 };
  const live = <T extends { deletedAt?: number | null }>(rows: T[] | undefined) => (rows ?? []).filter((r) => !r.deletedAt);

  const order = new Map(live(data.members).map((m) => [m.projectId, m]));
  const projects = live(data.projects).sort((a, b) => (order.get(a.id)?.sortOrder ?? 0) - (order.get(b.id)?.sortOrder ?? 0));
  for (const p of projects) {
    if (p.isInbox) {
      map.set(p.id, w.inboxId);
      continue;
    }
    const id = idFor(p.id);
    ops.push({ op: 'put', table: 'projects', id, fields: { name: p.name, color: p.color, description: p.description, view: p.view, archivedAt: p.archivedAt, createdAt: p.createdAt } });
    const m = order.get(p.id);
    if (m?.favorite || m?.showCompleted) {
      ops.push({ op: 'put', table: 'members', id: memberId(id, w.userId), fields: { favorite: !!m.favorite, showCompleted: !!m.showCompleted } });
    }
    summary.projects++;
  }
  for (const s of live(data.sections)) {
    if (!map.has(s.projectId)) continue;
    ops.push({ op: 'put', table: 'sections', id: idFor(s.id), fields: { projectId: map.get(s.projectId), name: s.name, sortOrder: s.sortOrder, collapsed: s.collapsed, createdAt: s.createdAt } });
    summary.sections++;
  }
  // Parents before children, so each parent exists when its subtask arrives.
  const tasks = live(data.tasks).filter((t) => map.has(t.projectId));
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const depth = (t: (typeof tasks)[number]): number => {
    let d = 0;
    for (let p = t.parentId ? byId.get(t.parentId) : undefined; p && d < 50; p = p.parentId ? byId.get(p.parentId) : undefined) d++;
    return d;
  };
  for (const t of [...tasks].sort((a, b) => depth(a) - depth(b))) {
    ops.push({
      op: 'put',
      table: 'tasks',
      id: idFor(t.id),
      fields: {
        projectId: map.get(t.projectId),
        sectionId: t.sectionId && map.has(t.sectionId) ? map.get(t.sectionId) : null,
        parentId: t.parentId && byId.has(t.parentId) ? idFor(t.parentId) : null,
        title: t.title, description: t.description, priority: t.priority, labels: t.labels, dueDate: t.dueDate,
        dueTime: t.dueTime, recurrence: t.recurrence, deadline: t.deadline, durationMin: t.durationMin,
        sortOrder: t.sortOrder, collapsed: t.collapsed, completedAt: t.completedAt, createdAt: t.createdAt,
      },
    });
    summary.tasks++;
  }
  const haveLabels = new Set(w.labels.map((l) => l.name.toLowerCase()));
  for (const l of live(data.labels)) {
    if (haveLabels.has(l.name.toLowerCase())) continue;
    ops.push({ op: 'put', table: 'labels', id: newId(), fields: { name: l.name, color: l.color, sortOrder: l.sortOrder, favorite: l.favorite } });
    summary.labels++;
  }
  for (const f of live(data.filters)) {
    ops.push({ op: 'put', table: 'filters', id: newId(), fields: { name: f.name, query: f.query, color: f.color, sortOrder: f.sortOrder, favorite: f.favorite } });
    summary.filters++;
  }
  for (const cm of live(data.comments)) {
    const fields: Record<string, unknown> = { content: cm.content, createdAt: cm.createdAt };
    if (cm.taskId) {
      if (!map.has(cm.taskId)) continue;
      fields.taskId = map.get(cm.taskId);
    } else if (map.has(cm.projectId)) fields.projectId = map.get(cm.projectId);
    else continue;
    if (!cm.content.trim()) continue; // an attachment alone cannot be carried over
    ops.push({ op: 'put', table: 'comments', id: newId(), fields });
    summary.comments++;
  }
  return { ops, summary };
}

transfer.post('/import', requireAuth(), async (c) => {
  interactiveOnly(c);
  const file = await c.req.json<ExportFile>();
  if (file?.format !== 'todont-export' || typeof file.data !== 'object') bad('This is not a todont export file', 422);
  const w = await loadWorld(c.env, c.get('auth').userId);
  const { ops, summary } = importOps(w, file.data);
  await run(c.env, c.executionCtx, w.userId, ops, { bulk: true });
  return c.json({ imported: summary });
});

// ---- Todoist -------------------------------------------------------------------

const COLORS: Record<string, string> = {
  berry_red: 'berry', red: 'red', orange: 'orange', yellow: 'yellow', olive_green: 'olive', lime_green: 'green',
  green: 'green', mint_green: 'teal', teal: 'teal', sky_blue: 'sky', light_blue: 'sky', blue: 'blue', grape: 'grape',
  violet: 'violet', lavender: 'pink', magenta: 'pink', salmon: 'salmon', charcoal: 'charcoal', grey: 'grey', taupe: 'taupe',
};

interface TdDue {
  date?: string;
  string?: string;
  is_recurring?: boolean;
  timezone?: string | null;
}

/** Turn a Todoist due object into our date, time and recurrence. */
export function convertDue(due: TdDue | null | undefined): { dueDate: string | null; dueTime: string | null; recurrence: Recurrence | null } {
  if (!due?.date) return { dueDate: null, dueTime: null, recurrence: null };
  let dueDate = due.date.slice(0, 10);
  let dueTime: string | null = /T\d{2}:\d{2}/.test(due.date) ? due.date.slice(11, 16) : null;
  if (dueTime && due.date.endsWith('Z') && due.timezone) {
    // Fixed-zone dates come in UTC; show them on the wall clock of their zone.
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: due.timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(new Date(due.date));
    const p: Record<string, string> = {};
    for (const x of parts) p[x.type] = x.value;
    dueDate = `${p.year}-${p.month}-${p.day}`;
    dueTime = `${p.hour}:${p.minute}`;
  }
  let recurrence: Recurrence | null = null;
  if (due.is_recurring && due.string) {
    // Our parser reads most of what Todoist writes in English. A rule it
    // cannot read is kept as a plain date, with the original text in the title.
    const m = matchDatePhrase(due.string.toLowerCase().trim(), dueDate);
    if (m?.recurrence && m.len === due.string.trim().length) recurrence = m.recurrence;
  }
  return { dueDate, dueTime, recurrence };
}

async function todoist<T>(token: string, path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`https://api.todoist.com/api/v1${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, ...(init?.headers ?? {}) },
  });
  if (res.status === 401 || res.status === 403) bad('Todoist did not accept that API token', 422, 'todoist_auth');
  if (!res.ok) bad(`Todoist answered ${res.status}: ${(await res.text()).slice(0, 200)}`, 502);
  return (await res.json()) as T;
}

interface TdSync {
  projects?: any[];
  sections?: any[];
  items?: any[];
  labels?: any[];
  filters?: any[];
  notes?: any[];
  project_notes?: any[];
}

/** Convert a Todoist sync payload (plus completed items) into our export shape, keyed by Todoist ids. */
export function todoistToChanges(sync: TdSync, completed: any[]): { data: Changes; unreadRecurrences: number } {
  const ms = (s: string | null | undefined) => (s ? Date.parse(s) || Date.now() : Date.now());
  let unreadRecurrences = 0;
  const projects = (sync.projects ?? []).filter((p) => !p.is_deleted);
  const data: Record<string, any[]> = { projects: [], members: [], sections: [], tasks: [], labels: [], filters: [], comments: [] };
  for (const p of projects) {
    data.projects!.push({
      id: p.id, name: p.name, color: COLORS[p.color] ?? 'charcoal', description: p.description ?? '',
      view: p.view_style === 'board' ? 'board' : p.view_style === 'calendar' ? 'calendar' : 'list',
      isInbox: !!p.inbox_project, archivedAt: p.is_archived ? ms(p.updated_at) : null, createdAt: ms(p.created_at),
    });
    data.members!.push({ id: p.id, projectId: p.id, sortOrder: p.child_order ?? 0, favorite: !!p.is_favorite });
  }
  for (const s of sync.sections ?? []) {
    if (s.is_deleted || s.is_archived) continue;
    data.sections!.push({ id: s.id, projectId: s.project_id, name: s.name, sortOrder: s.section_order ?? 0, collapsed: !!s.is_collapsed, createdAt: ms(s.added_at) });
  }
  const seen = new Set<string>();
  for (const it of [...(sync.items ?? []), ...completed]) {
    if (it.is_deleted || seen.has(it.id)) continue;
    seen.add(it.id);
    const due = convertDue(it.due);
    let title: string = it.content ?? '';
    if (it.due?.is_recurring && !due.recurrence) {
      unreadRecurrences++;
      title += ` (${it.due.string})`;
    }
    // A leading "* " is Todoist's way of making an uncompletable heading.
    title = title.replace(/^\*\s+/, '');
    const unit = it.duration?.unit;
    data.tasks!.push({
      id: it.id, projectId: it.project_id, sectionId: it.section_id ?? null, parentId: it.parent_id ?? null,
      title: title || '(untitled)', description: it.description ?? '',
      // Todoist counts the other way round: 4 is urgent there, 1 is p1 here.
      priority: 5 - Math.min(Math.max(Number(it.priority) || 1, 1), 4),
      labels: Array.isArray(it.labels) ? it.labels : [],
      ...due,
      deadline: it.deadline?.date ? String(it.deadline.date).slice(0, 10) : null,
      durationMin: it.duration?.amount ? (unit === 'day' ? it.duration.amount * 1440 : it.duration.amount) : null,
      sortOrder: it.child_order ?? 0, collapsed: !!it.is_collapsed,
      completedAt: it.checked || it.completed_at ? ms(it.completed_at) : null, createdAt: ms(it.added_at),
    });
  }
  for (const l of sync.labels ?? []) {
    if (!l.is_deleted) data.labels!.push({ id: l.id, name: l.name, color: COLORS[l.color] ?? 'charcoal', sortOrder: l.item_order ?? 0, favorite: !!l.is_favorite });
  }
  for (const f of sync.filters ?? []) {
    if (!f.is_deleted) data.filters!.push({ id: f.id, name: f.name, query: f.query, color: COLORS[f.color] ?? 'charcoal', sortOrder: f.item_order ?? 0, favorite: !!f.is_favorite });
  }
  for (const n of [...(sync.notes ?? []), ...(sync.project_notes ?? [])]) {
    if (n.is_deleted) continue;
    let content: string = n.content ?? '';
    const file = n.file_attachment;
    if (file?.file_url) content += `${content ? '\n\n' : ''}[${file.file_name ?? 'attachment'}](${file.file_url})`;
    data.comments!.push({ id: n.id, taskId: n.item_id ?? null, projectId: n.project_id ?? '', content, createdAt: ms(n.posted_at) });
  }
  return { data: data as Changes, unreadRecurrences };
}

/** Completed tasks, newest first, three months at a time, back as far as `months`. */
async function fetchCompleted(token: string, months: number, budget: number): Promise<{ items: any[]; complete: boolean }> {
  const items: any[] = [];
  let until = new Date(Date.now() + 86_400_000);
  for (let win = 0; win < Math.ceil(months / 3); win++) {
    const since = new Date(until.getTime() - 89 * 86_400_000);
    let cursor: string | undefined;
    do {
      if (budget-- <= 0) return { items, complete: false };
      const q = new URLSearchParams({ since: since.toISOString().slice(0, 19) + 'Z', until: until.toISOString().slice(0, 19) + 'Z', limit: '200' });
      if (cursor) q.set('cursor', cursor);
      const page = await todoist<{ items?: any[]; next_cursor?: string | null }>(token, `/tasks/completed/by_completion_date?${q}`);
      items.push(...(page.items ?? []));
      cursor = page.next_cursor ?? undefined;
    } while (cursor);
    until = since;
  }
  return { items, complete: true };
}

/**
 * Import a whole Todoist account. The token is used for these requests and
 * not stored. Body: { token, completedMonths? } (default 24, 0 to skip).
 */
transfer.post('/import/todoist', requireAuth(), async (c) => {
  interactiveOnly(c);
  const body = await c.req.json<{ token?: string; completedMonths?: number }>();
  if (typeof body.token !== 'string' || !body.token.trim()) bad('A Todoist API token is needed', 422);
  const token = body.token.trim();
  const sync = await todoist<TdSync>(token, '/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ sync_token: '*', resource_types: JSON.stringify(['projects', 'sections', 'items', 'labels', 'filters', 'notes', 'project_notes']) }),
  });
  const months = Math.min(Math.max(body.completedMonths ?? 24, 0), 120);
  // The Workers free plan allows 50 outgoing requests per invocation; leave room.
  const done = months ? await fetchCompleted(token, months, 30) : { items: [], complete: true };
  const { data, unreadRecurrences } = todoistToChanges(sync, done.items);
  const w = await loadWorld(c.env, c.get('auth').userId);
  const { ops, summary } = importOps(w, data);
  await run(c.env, c.executionCtx, w.userId, ops, { bulk: true });
  return c.json({ imported: summary, completedHistoryComplete: done.complete, unreadRecurrences });
});

export type { Env };
