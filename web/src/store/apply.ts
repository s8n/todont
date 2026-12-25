// Applying an op to the local copy of the data, the way the server will.
// This is what makes the app work offline: an edit shows at once, and the
// same op is sent to the server later. Keep it in step with
// server/src/sync/engine.ts.

import {
  anchorRule,
  memberId,
  nextOccurrence,
  type Op,
  type RowTypes,
  type TableName,
  type Task,
} from '@todont/shared';

export type Tables = { [T in TableName]: Map<string, RowTypes[T]> };

export function emptyTables(): Tables {
  return {
    projects: new Map(), members: new Map(), sections: new Map(), tasks: new Map(), labels: new Map(),
    filters: new Map(), comments: new Map(), reminders: new Map(), users: new Map(), settings: new Map(),
  };
}

/** Collects which rows changed so they can be written to IndexedDB. */
export class Writer {
  changed = new Set<string>();
  constructor(public t: Tables) {}
  set<T extends TableName>(table: T, row: RowTypes[T]): void {
    (this.t[table] as Map<string, RowTypes[T]>).set(row.id, row);
    this.changed.add(`${table}/${row.id}`);
  }
  remove(table: TableName, id: string): void {
    if (this.t[table].delete(id)) this.changed.add(`${table}/${id}`);
  }
}

function live<T extends { deletedAt?: number | null }>(row: T | undefined): T | undefined {
  return row && !row.deletedAt ? row : undefined;
}

export function descendantsOf(tasks: Map<string, Task>, rootId: string, includeDeleted = false): Task[] {
  const byParent = new Map<string, Task[]>();
  for (const t of tasks.values()) {
    if (!t.parentId || (!includeDeleted && t.deletedAt)) continue;
    let list = byParent.get(t.parentId);
    if (!list) byParent.set(t.parentId, (list = []));
    list.push(t);
  }
  const out: Task[] = [];
  const seen = new Set([rootId]);
  const walk = (id: string) => {
    for (const c of byParent.get(id) ?? []) {
      if (seen.has(c.id)) continue;
      seen.add(c.id);
      out.push(c);
      walk(c.id);
    }
  };
  walk(rootId);
  return out;
}

/** Forget a project and everything in it (it was deleted, or we left it). */
export function purgeProject(w: Writer, projectId: string): void {
  w.remove('projects', projectId);
  for (const r of [...w.t.reminders.values()]) if (w.t.tasks.get(r.taskId)?.projectId === projectId) w.remove('reminders', r.id);
  for (const table of ['members', 'sections', 'tasks', 'comments'] as const) {
    for (const row of [...w.t[table].values()]) if (row.projectId === projectId) w.remove(table, row.id);
  }
}

/** Subtasks go one level deep: a task put under a subtask goes under its top-level task, as the server does. */
function topLevelParent(tasks: Map<string, Task>, parentId: string | null): string | null {
  let p = live(tasks.get(parentId ?? ''));
  for (let i = 0; p?.parentId && i < 100; i++) {
    const up = live(tasks.get(p.parentId));
    if (!up) break;
    p = up;
  }
  return p ? p.id : parentId;
}

function putTask(w: Writer, id: string, f: Record<string, any>, me: string, now: number): void {
  const old = w.t.tasks.get(id);
  if (old?.deletedAt) return;
  if (!old) {
    const t: Task = {
      id, deletedAt: null, projectId: '', sectionId: null, parentId: null, title: '', description: '', priority: 4,
      labels: [], dueDate: null, dueTime: null, recurrence: null, deadline: null, durationMin: null, assigneeId: null,
      sortOrder: 0, collapsed: false, completedAt: null, completedBy: null, createdAt: now, ...f, createdBy: me, updatedAt: now,
    };
    if (t.parentId) t.parentId = topLevelParent(w.t.tasks, t.parentId);
    const parent = live(w.t.tasks.get(t.parentId ?? ''));
    if (t.parentId && (!parent || parent.projectId !== t.projectId)) t.parentId = null;
    else if (parent) t.sectionId = parent.sectionId;
    normalize(w, t);
    if (t.completedAt) t.completedBy = me;
    if (!t.dueDate) {
      t.dueTime = null;
      t.recurrence = null;
    }
    w.set('tasks', t);
    return;
  }
  const t: Task = { ...old, ...f, updatedAt: now };
  const moved = t.projectId !== old.projectId;
  if (moved) {
    if (!('sectionId' in f)) t.sectionId = null;
    if (!('parentId' in f)) t.parentId = null;
  }
  if (t.parentId) {
    const parent = live(w.t.tasks.get(t.parentId));
    if (!parent || parent.projectId !== t.projectId || parent.id === id) t.parentId = null;
    else t.sectionId = parent.sectionId;
  }
  normalize(w, t);
  if ('completedAt' in f) t.completedBy = t.completedAt ? me : null;
  if (!t.dueDate) {
    t.dueTime = null;
    t.recurrence = null;
  }
  w.set('tasks', t);
  const completedNow = !old.completedAt && !!t.completedAt;
  for (const d of descendantsOf(w.t.tasks, id)) {
    const upd: Task = { ...d, projectId: t.projectId, sectionId: t.sectionId };
    if (moved && upd.assigneeId && !live(w.t.members.get(memberId(t.projectId, upd.assigneeId)))) upd.assigneeId = null;
    if (completedNow && !d.completedAt) {
      upd.completedAt = t.completedAt;
      upd.completedBy = me;
    }
    w.set('tasks', upd);
  }
  // Comments go with the task (and its subtasks) to its new project, as on the server.
  if (moved) {
    const ids = new Set([id, ...descendantsOf(w.t.tasks, id).map((d) => d.id)]);
    for (const c of [...w.t.comments.values()]) if (c.taskId && ids.has(c.taskId) && c.projectId !== t.projectId) w.set('comments', { ...c, projectId: t.projectId });
  }
}

/** The server's checks that would otherwise only show after a sync: a section from another project, an assignee who isn't a member. */
function normalize(w: Writer, t: Task): void {
  if (t.sectionId && live(w.t.sections.get(t.sectionId))?.projectId !== t.projectId) t.sectionId = null;
  if (t.assigneeId && !live(w.t.members.get(memberId(t.projectId, t.assigneeId)))) t.assigneeId = null;
}

function relabel(w: Writer, from: string, to: string | null): void {
  for (const t of w.t.tasks.values()) {
    if (!t.labels.includes(from)) continue;
    const labels = to === null ? t.labels.filter((l) => l !== from) : t.labels.map((l) => (l === from ? to : l));
    w.set('tasks', { ...t, labels });
  }
}

/** Apply one op locally. Ops the server would refuse are applied on a best-effort basis and corrected by the next pull. */
export function applyOp(w: Writer, op: Op, me: string, now: number): void {
  const t = w.t;
  if (op.op === 'complete') {
    const task = live(t.tasks.get(op.id));
    if (!task || task.completedAt) return;
    // `due` is the date the user saw when completing. If it moved since, someone
    // already completed that occurrence and doing it again would skip one.
    // (Ops queued before `due` existed have no such field and always apply.)
    const due = op.due;
    if (due !== undefined && (due ?? null) !== (task.dueDate ?? null)) return;
    // Monthly and yearly rules remember the day they started on, so "every month" from the 31st comes back to the 31st.
    const rule = task.recurrence ? anchorRule(task.recurrence, task.dueDate) : null;
    const next = rule ? nextOccurrence(rule, task.dueDate, op.today) : null;
    if (next) {
      w.set('tasks', { ...task, dueDate: next, recurrence: rule, updatedAt: now });
      for (const d of descendantsOf(t.tasks, op.id)) if (d.completedAt) w.set('tasks', { ...d, completedAt: null, completedBy: null });
    } else {
      w.set('tasks', { ...task, completedAt: op.at, completedBy: me, updatedAt: now });
      for (const d of descendantsOf(t.tasks, op.id)) if (!d.completedAt) w.set('tasks', { ...d, completedAt: op.at, completedBy: me });
    }
    return;
  }
  if (op.op === 'restore' && op.table === 'sections') {
    const s = t.sections.get(op.id);
    if (s?.deletedAt) w.set('sections', { ...s, deletedAt: null, updatedAt: now });
    return;
  }
  if (op.op === 'restore') {
    const task = t.tasks.get(op.id);
    if (!task?.deletedAt) return;
    const stamp = task.deletedAt;
    const root: Task = { ...task, deletedAt: null };
    if (root.parentId) root.parentId = topLevelParent(t.tasks, root.parentId);
    const parent = live(t.tasks.get(root.parentId ?? ''));
    if (root.parentId && !parent) root.parentId = null;
    // The parent may have moved since: the subtask goes back under it, wherever it is now.
    if (parent) {
      root.projectId = parent.projectId;
      root.sectionId = parent.sectionId;
    }
    if (root.sectionId && !live(t.sections.get(root.sectionId))) root.sectionId = null;
    w.set('tasks', root);
    for (const d of descendantsOf(t.tasks, op.id, true)) {
      if (d.deletedAt === stamp) w.set('tasks', { ...d, deletedAt: null, projectId: root.projectId, sectionId: root.sectionId });
    }
    return;
  }
  if (op.op === 'del') {
    switch (op.table) {
      case 'tasks': {
        const task = live(t.tasks.get(op.id));
        if (!task) return;
        for (const r of [task, ...descendantsOf(t.tasks, op.id)]) w.set('tasks', { ...r, deletedAt: now });
        return;
      }
      case 'projects':
        purgeProject(w, op.id);
        return;
      case 'members': {
        const m = t.members.get(op.id);
        if (m) purgeProject(w, m.projectId);
        return;
      }
      case 'sections': {
        const s = live(t.sections.get(op.id));
        if (!s) return;
        w.set('sections', { ...s, deletedAt: now });
        for (const task of t.tasks.values()) if (task.sectionId === op.id && !task.deletedAt) w.set('tasks', { ...task, deletedAt: now });
        return;
      }
      case 'labels': {
        const l = live(t.labels.get(op.id));
        if (!l) return;
        w.set('labels', { ...l, deletedAt: now });
        relabel(w, l.name, null);
        return;
      }
      default: {
        const row = t[op.table].get(op.id);
        if (row) w.set(op.table, { ...row, deletedAt: now } as never);
        return;
      }
    }
  }

  const f = op.fields as Record<string, any>;
  switch (op.table) {
    case 'tasks':
      return putTask(w, op.id, f, me, now);
    case 'projects': {
      const old = t.projects.get(op.id);
      if (old) {
        w.set('projects', { ...old, ...f, updatedAt: now });
        return;
      }
      w.set('projects', {
        id: op.id, deletedAt: null, name: '', color: 'charcoal', description: '', view: 'list', showCompleted: false, archivedAt: null,
        createdAt: now, ...f, isInbox: false, ownerId: me, updatedAt: now,
      });
      let order = 0;
      for (const m of t.members.values()) if (m.userId === me && !m.deletedAt && m.sortOrder > order) order = m.sortOrder;
      w.set('members', {
        id: memberId(op.id, me), deletedAt: null, projectId: op.id, userId: me, role: 'owner',
        sortOrder: Math.floor(order) + 1, favorite: false, notifyAdded: false, notifyCompleted: false, mcpAccess: 'rw', joinedAt: now,
      });
      return;
    }
    case 'sections': {
      const old = t.sections.get(op.id);
      w.set('sections', {
        ...(old ?? { id: op.id, deletedAt: null, projectId: '', name: '', sortOrder: 0, collapsed: false, showCompleted: false, hideChecks: false, createdAt: now }),
        ...f,
        ...(old ? { projectId: old.projectId } : {}),
        updatedAt: now,
      });
      return;
    }
    case 'labels': {
      const old = t.labels.get(op.id);
      const name = typeof f.name === 'string' ? f.name.trim().replace(/\s+/g, '_') : old?.name ?? '';
      w.set('labels', {
        ...(old ?? { id: op.id, deletedAt: null, color: 'charcoal', sortOrder: 0, favorite: false }),
        ...f, name, userId: me, updatedAt: now,
      });
      if (old && old.name !== name) relabel(w, old.name, name);
      return;
    }
    case 'filters': {
      const old = t.filters.get(op.id);
      w.set('filters', {
        ...(old ?? { id: op.id, deletedAt: null, name: '', query: '', color: 'charcoal', sortOrder: 0, favorite: false }),
        ...f, userId: me, updatedAt: now,
      });
      return;
    }
    case 'comments': {
      const old = t.comments.get(op.id);
      if (old) {
        w.set('comments', { ...old, content: f.content ?? old.content, updatedAt: now });
        return;
      }
      const task = f.taskId ? t.tasks.get(f.taskId) : undefined;
      w.set('comments', {
        id: op.id, deletedAt: null, projectId: task?.projectId ?? f.projectId ?? '', taskId: f.taskId ?? null, userId: me,
        content: f.content ?? '', attachment: f.attachment ?? null, createdAt: f.createdAt ?? now, updatedAt: now,
      });
      return;
    }
    case 'reminders': {
      const old = t.reminders.get(op.id);
      w.set('reminders', {
        ...(old ?? { id: op.id, deletedAt: null, taskId: '', kind: 'before', at: null, minutesBefore: null, fireAt: null }),
        ...f, userId: me, firedAt: null, updatedAt: now,
      } as RowTypes['reminders']);
      return;
    }
    case 'members': {
      const old = t.members.get(op.id);
      if (old) w.set('members', { ...old, ...f, updatedAt: now });
      return;
    }
    case 'settings': {
      const old = t.settings.get(op.id);
      const data: Record<string, any> = { ...(old?.data ?? {}), ...(f.data ?? {}) };
      // notify is a map of switches and devices send only the one that changed,
      // so it merges a level deeper, as on the server.
      const notify = f.data?.notify;
      if (notify && typeof notify === 'object' && !Array.isArray(notify)) data.notify = { ...((old?.data as any)?.notify ?? {}), ...notify };
      w.set('settings', { id: op.id, deletedAt: null, userId: me, data, updatedAt: now } as RowTypes['settings']);
      return;
    }
    default:
      return;
  }
}
