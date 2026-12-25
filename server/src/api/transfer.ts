// Getting data out and in: a single-file export of everything a user can
// see, and import of such a file. (A Todoist export is converted to this
// shape in the browser; see packages/shared/src/todoistCsv.ts.)

import { Hono } from 'hono';
import { memberId, newId, type Changes, type Op } from '@todont/shared';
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
export function importOps(w: World, data: Changes, ownerId?: string): { ops: Op[]; summary: ImportSummary } {
  const ops: Op[] = [];
  const map = new Map<string, string>();
  const idFor = (old: string) => {
    let id = map.get(old);
    if (!id) map.set(old, (id = newId()));
    return id;
  };
  const summary: ImportSummary = { projects: 0, sections: 0, tasks: 0, labels: 0, filters: 0, comments: 0 };
  const live = <T extends { deletedAt?: number | null }>(rows: T[] | undefined) => (rows ?? []).filter((r) => !r.deletedAt);

  // The exporting account's own membership rows: a shared project's file also holds everyone else's.
  const owner = ownerId;
  const mine = live(data.members).filter((m) => !owner || m.userId === owner);
  const order = new Map(mine.map((m) => [m.projectId, m]));
  const projects = live(data.projects).sort((a, b) => (order.get(a.id)?.sortOrder ?? 0) - (order.get(b.id)?.sortOrder ?? 0));
  for (const p of projects) {
    if (p.isInbox) {
      map.set(p.id, w.inboxId);
      continue;
    }
    const id = idFor(p.id);
    ops.push({ op: 'put', table: 'projects', id, fields: { name: p.name, color: p.color, description: p.description, view: p.view, showCompleted: !!p.showCompleted, archivedAt: p.archivedAt, createdAt: p.createdAt } });
    const m = order.get(p.id);
    if (m) {
      const own: Record<string, unknown> = {};
      if (m.favorite) own.favorite = true;
      if (m.notifyAdded) own.notifyAdded = true;
      if (m.notifyCompleted) own.notifyCompleted = true;
      if (m.mcpAccess && m.mcpAccess !== 'rw') own.mcpAccess = m.mcpAccess;
      if (Object.keys(own).length) ops.push({ op: 'put', table: 'members', id: memberId(id, w.userId), fields: own });
    }
    summary.projects++;
  }
  for (const s of live(data.sections)) {
    if (!map.has(s.projectId)) continue;
    ops.push({ op: 'put', table: 'sections', id: idFor(s.id), fields: { projectId: map.get(s.projectId), name: s.name, sortOrder: s.sortOrder, collapsed: s.collapsed, showCompleted: !!s.showCompleted, hideChecks: !!s.hideChecks, createdAt: s.createdAt } });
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
  for (const r of live(data.reminders)) {
    if (!r.taskId || !map.has(r.taskId) || (owner && r.userId !== owner)) continue;
    ops.push({ op: 'put', table: 'reminders', id: newId(), fields: { taskId: map.get(r.taskId), kind: r.kind, at: r.at, minutesBefore: r.minutesBefore } });
  }
  return { ops, summary };
}

transfer.post('/import', requireAuth(), async (c) => {
  interactiveOnly(c);
  const file = await c.req.json<ExportFile>();
  if (file?.format !== 'todont-export' || typeof file.data !== 'object') bad('This is not a todont export file', 422);
  const w = await loadWorld(c.env, c.get('auth').userId);
  const { ops, summary } = importOps(w, file.data, file.user?.id);
  await run(c.env, c.executionCtx, w.userId, ops, { bulk: true });
  return c.json({ imported: summary });
});

export type { Env };
