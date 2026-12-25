// The sync engine: applies a client's ops and answers "what changed since seq N".
//
// A push is applied in memory first. Every row the ops could touch is loaded
// into an overlay, each op is checked and applied to the overlay in order, and
// the result is written in one D1 batch. The batch bumps the change counter
// once and stamps every written row with it, so a pull that sees seq N has
// seen everything up to N.

import {
  TABLES,
  memberId,
  nextOccurrence,
  anchorRule,
  type Changes,
  type Op,
  type SettingsData,
  type TableName,
} from '@todont/shared';
import type { Env } from '../env';
import { BUMP_SEQ, SEQ, colsOf, fromDb, selectByIds, upsert, type AnyRow } from '../db';

export class OpError extends Error {}

export interface ActivityEntry {
  kind: string;
  projectId: string | null;
  taskId: string | null;
  title: string;
  extra?: unknown;
}

export interface ApplyResult {
  rejected: { mid: number; error: string }[];
  lastMid: number;
  /** Projects whose members should be told to sync. */
  projects: Set<string>;
  /** Users to tell directly (own-data changes, lost memberships). */
  users: Set<string>;
  /** Rows whose text changed, as [table, id], for link-title fetching. */
  textChanged: [TableName, string][];
  /** The user's time zone changed: their reminders' fire times must be worked out again. */
  timezoneChanged: boolean;
  /** Tasks whose reminders need their fire time recomputed. */
  remindTasks: Set<string>;
  activity: ActivityEntry[];
  wrote: boolean;
}

const WRITE_ORDER: TableName[] = [
  'users', 'settings', 'projects', 'members', 'sections', 'tasks', 'labels', 'filters', 'comments', 'reminders',
];

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
/** YYYY-MM-DD that is a day on the calendar. */
function realDate(s: unknown): boolean {
  if (typeof s !== 'string' || !DATE_RE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** Keep only fields a client may write, and check their types. */
function sanitize(table: TableName, fields: Record<string, unknown>): Record<string, unknown> {
  const spec = TABLES[table] as { cols: Record<string, string>; serverOnly?: string[] };
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(fields ?? {})) {
    // Own columns only: "__proto__" and the like would otherwise resolve on Object.prototype and slip through.
    if (!Object.hasOwn(spec.cols, k)) continue;
    const type = spec.cols[k];
    if (!type || spec.serverOnly?.includes(k)) continue;
    if (v === undefined) continue;
    if (v !== null) {
      if (type === 'text' && typeof v !== 'string') throw new OpError(`${k} must be text`);
      if ((type === 'int' || type === 'real') && (typeof v !== 'number' || !Number.isFinite(v))) {
        throw new OpError(`${k} must be a number`);
      }
      // The apps read these as integers; a fraction would stop their sync.
      if (type === 'int' && !Number.isSafeInteger(v)) throw new OpError(`${k} must be a whole number`);
      if (type === 'bool' && typeof v !== 'boolean') throw new OpError(`${k} must be true or false`);
    }
    out[k] = type === 'bool' ? !!v : v;
  }
  return out;
}

function text(v: unknown, what: string, max = 20_000): string {
  if (typeof v !== 'string') throw new OpError(`${what} is missing`);
  if (v.length > max) throw new OpError(`${what} is too long`);
  return v;
}

class Tx {
  rows = new Map<TableName, Map<string, AnyRow | null>>();
  dirty = new Map<TableName, Set<string>>();
  cascades: D1PreparedStatement[] = [];
  result: ApplyResult = {
    rejected: [],
    lastMid: 0,
    projects: new Set(),
    users: new Set(),
    textChanged: [],
    remindTasks: new Set(),
    timezoneChanged: false,
    activity: [],
    wrote: false,
  };

  constructor(
    public db: D1Database,
    public userId: string,
    public now: number,
  ) {
    for (const t of WRITE_ORDER) {
      this.rows.set(t, new Map());
      this.dirty.set(t, new Set());
    }
  }

  table(t: TableName): Map<string, AnyRow | null> {
    return this.rows.get(t)!;
  }
  get(t: TableName, id: string | null | undefined): AnyRow | null {
    return id ? (this.table(t).get(id) ?? null) : null;
  }
  live(t: TableName, id: string | null | undefined): AnyRow | null {
    const r = this.get(t, id);
    return r && !r.deletedAt ? r : null;
  }
  put(t: TableName, row: AnyRow): void {
    this.table(t).set(row.id, row);
    this.dirty.get(t)!.add(row.id);
    this.result.wrote = true;
  }
  isMember(projectId: string | null | undefined, userId = this.userId): boolean {
    return !!projectId && !!this.live('members', memberId(projectId, userId));
  }
  needProject(projectId: unknown): string {
    if (typeof projectId !== 'string' || !this.isMember(projectId) || !this.live('projects', projectId)) {
      throw new OpError('No such project');
    }
    return projectId;
  }
  log(kind: string, projectId: string | null, taskId: string | null, title: string, extra?: unknown): void {
    this.result.activity.push({ kind, projectId, taskId, title, extra });
  }
  /** Live subtasks of a task at any depth, as they stand in the overlay. */
  descendants(rootId: string, includeDeleted = false): AnyRow[] {
    const byParent = new Map<string, AnyRow[]>();
    for (const r of this.table('tasks').values()) {
      if (!r || !r.parentId || (!includeDeleted && r.deletedAt)) continue;
      let list = byParent.get(r.parentId);
      if (!list) byParent.set(r.parentId, (list = []));
      list.push(r);
    }
    const out: AnyRow[] = [];
    const seen = new Set<string>([rootId]);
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
}

// ---- loading ---------------------------------------------------------------

async function preload(tx: Tx, ops: Op[]): Promise<void> {
  // An op on a table this server doesn't know is rejected by applyOne; it must not trip up loading.
  ops = ops.filter((op) => op && WRITE_ORDER.includes(op.table as TableName));
  const want = new Map<TableName, Set<string>>();
  const need = (t: TableName, id: unknown) => {
    if (typeof id !== 'string' || !id || tx.table(t).has(id)) return;
    let s = want.get(t);
    if (!s) want.set(t, (s = new Set()));
    s.add(id);
  };
  const fetchWanted = async () => {
    const entries = [...want.entries()].filter(([, ids]) => ids.size);
    want.clear();
    if (!entries.length) return;
    const res = await tx.db.batch(entries.map(([t, ids]) => selectByIds(tx.db, t, ids)));
    entries.forEach(([t, ids], i) => {
      for (const id of ids) tx.table(t).set(id, null);
      for (const raw of res[i]!.results as Record<string, unknown>[]) {
        const row = fromDb<AnyRow>(t, raw);
        tx.table(t).set(row.id, row);
      }
    });
  };

  const taskIds = new Set<string>();
  const deletedSections = ops.filter((op) => op.table === 'sections' && op.op === 'del').map((op) => op.id);
  if (deletedSections.length) {
    const res = await tx.db.prepare('SELECT * FROM tasks WHERE sectionId IN (SELECT value FROM json_each(?1)) AND deletedAt IS NULL').bind(JSON.stringify(deletedSections)).all();
    for (const raw of res.results as Record<string, unknown>[]) {
      const row = fromDb<AnyRow>('tasks', raw);
      if (!tx.table('tasks').has(row.id)) tx.table('tasks').set(row.id, row);
    }
  }
  for (const op of ops) {
    need(op.table, op.id);
    if (op.table === 'tasks') taskIds.add(op.id);
    if (op.op !== 'put') continue;
    const f = op.fields ?? {};
    if (op.table === 'tasks') {
      need('projects', f.projectId);
      need('sections', f.sectionId);
      need('tasks', f.parentId);
      if (typeof f.parentId === 'string') taskIds.add(f.parentId);
    }
    if (op.table === 'sections' || op.table === 'comments') need('projects', f.projectId);
    if (op.table === 'comments' || op.table === 'reminders') need('tasks', f.taskId);
  }
  await fetchWanted();

  // Whole families of the tasks involved: subtasks (for cascades) and
  // ancestors (to refuse a move that would make a task its own ancestor).
  if (taskIds.size) {
    const ids = JSON.stringify([...taskIds]);
    const res = await tx.db.batch([
      tx.db
        .prepare(
          `WITH RECURSIVE d(id) AS (
             SELECT id FROM tasks WHERE parentId IN (SELECT value FROM json_each(?1))
             UNION SELECT t.id FROM tasks t JOIN d ON t.parentId = d.id
           ) SELECT * FROM tasks WHERE id IN (SELECT id FROM d)`,
        )
        .bind(ids),
      tx.db
        .prepare(
          `WITH RECURSIVE a(id) AS (
             SELECT parentId FROM tasks WHERE id IN (SELECT value FROM json_each(?1)) AND parentId IS NOT NULL
             UNION SELECT t.parentId FROM tasks t JOIN a ON t.id = a.id WHERE t.parentId IS NOT NULL
           ) SELECT * FROM tasks WHERE id IN (SELECT id FROM a)`,
        )
        .bind(ids),
    ]);
    for (const r of res) {
      for (const raw of r.results as Record<string, unknown>[]) {
        const row = fromDb<AnyRow>('tasks', raw);
        if (!tx.table('tasks').has(row.id)) tx.table('tasks').set(row.id, row);
      }
    }
  }

  // Every task now loaded (the ones written, their families) keeps its section only if
  // that section is loaded too: the section checks below would otherwise find nothing
  // and move the task out of it.
  for (const row of tx.table('tasks').values()) {
    need('sections', row?.sectionId);
    need('projects', row?.projectId);
  }
  // Likewise an assignee stays only if their membership is loaded: in the task's own project,
  // and in any project the ops move tasks (and with them their subtasks) to.
  const targets = new Set<string>();
  for (const op of ops) if (op.table === 'tasks' && op.op === 'put' && typeof op.fields?.projectId === 'string') targets.add(op.fields.projectId as string);
  for (const row of tx.table('tasks').values()) {
    if (!row?.assigneeId) continue;
    need('members', memberId(row.projectId, row.assigneeId));
    for (const p of targets) need('members', memberId(p, row.assigneeId));
  }
  // What the loaded rows point at.
  for (const op of ops) {
    const row = tx.get(op.table, op.id);
    if (op.table === 'comments' || op.table === 'reminders') need('tasks', row?.taskId);
    if (op.table === 'sections' || op.table === 'comments') need('projects', row?.projectId);
    if (op.table === 'tasks') {
      const f = op.op === 'put' ? (op.fields ?? {}) : {};
      const projectId = (f.projectId as string) ?? row?.projectId;
      need('projects', projectId);
      need('projects', row?.projectId);
      const assignee = f.assigneeId ?? null;
      if (typeof assignee === 'string' && projectId) need('members', memberId(projectId, assignee));
      // An existing assignee has to be re-checked when the task changes project.
      if (row?.assigneeId && typeof f.projectId === 'string') need('members', memberId(f.projectId, row.assigneeId));
    }
  }
  await fetchWanted();
  for (const op of ops) {
    if (op.table === 'comments' || op.table === 'reminders') {
      const f = op.op === 'put' ? (op.fields ?? {}) : {};
      const task = tx.get('tasks', (f.taskId as string) ?? tx.get(op.table, op.id)?.taskId);
      need('projects', task?.projectId);
    }
  }
  await fetchWanted();
}

// ---- handlers --------------------------------------------------------------

/**
 * Subtasks go one level deep. A task put under a subtask (added offline, say,
 * before its parent became one, or copied from an older, deeper tree) goes
 * under that subtask's top-level task instead.
 */
function topLevelParent(tx: Tx, parentId: string | null | undefined): string | null | undefined {
  let p = tx.live('tasks', parentId);
  for (let i = 0; p?.parentId && i < 100; i++) {
    const up = tx.live('tasks', p.parentId);
    if (!up) break;
    p = up;
  }
  return p ? p.id : parentId;
}

function normalizeTask(tx: Tx, t: AnyRow): void {
  if (typeof t.title !== 'string' || !t.title.trim()) throw new OpError('A task needs a title');
  text(t.title, 'Title', 4000);
  text(t.description ?? '', 'Description');
  if (t.parentId) {
    const parent = tx.live('tasks', t.parentId);
    if (!parent || parent.projectId !== t.projectId || parent.id === t.id) t.parentId = null;
    else t.sectionId = parent.sectionId;
  }
  if (t.sectionId) {
    const s = tx.live('sections', t.sectionId);
    if (!s || s.projectId !== t.projectId) t.sectionId = null;
  }
  if (t.assigneeId && !tx.isMember(t.projectId, t.assigneeId)) t.assigneeId = null;
  t.priority = [1, 2, 3, 4].includes(t.priority) ? t.priority : 4;
  t.labels = Array.isArray(t.labels)
    ? [...new Set(t.labels.filter((l: unknown) => typeof l === 'string' && l.trim()).map((l: string) => l.trim()))]
    : [];
  if (t.dueDate != null && !realDate(t.dueDate)) throw new OpError('dueDate must be YYYY-MM-DD');
  if (t.deadline != null && !realDate(t.deadline)) throw new OpError('deadline must be YYYY-MM-DD');
  if (t.dueTime != null && !TIME_RE.test(t.dueTime)) throw new OpError('dueTime must be HH:MM');
  if (!t.dueDate) {
    t.dueTime = null;
    t.recurrence = null;
  }
  if (t.recurrence != null) {
    const r = t.recurrence;
    const intIn = (v: unknown, lo: number, hi: number) => v == null || (Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi);
    if (
      typeof r !== 'object' || !['day', 'week', 'month', 'year'].includes(r.freq) ||
      !intIn(r.interval, 1, 1000) || !intIn(r.monthDay, -1, 31) || r.monthDay === 0 || !intIn(r.month, 1, 12) ||
      (r.weekdays != null && (!Array.isArray(r.weekdays) || r.weekdays.length > 7 || !r.weekdays.every((w: unknown) => w != null && intIn(w, 0, 6)))) ||
      (r.until != null && !realDate(r.until)) ||
      (r.text != null && (typeof r.text !== 'string' || r.text.length > 200)) ||
      (r.fromCompletion != null && typeof r.fromCompletion !== 'boolean')
    ) {
      throw new OpError('recurrence is malformed');
    }
    // Only the known fields are kept: the apps read this strictly.
    const clean: Record<string, unknown> = { freq: r.freq, interval: r.interval ?? 1 };
    for (const k of ['text', 'weekdays', 'monthDay', 'month', 'until', 'fromCompletion']) if (r[k] != null) clean[k] = r[k];
    t.recurrence = clean;
  }
  if (t.durationMin != null && t.durationMin <= 0) t.durationMin = null;
}

function putTask(tx: Tx, id: string, raw: Record<string, unknown>): void {
  const f = sanitize('tasks', raw);
  const old = tx.get('tasks', id);
  if (old?.deletedAt) throw new OpError('The task was deleted');

  if (!old) {
    const projectId = tx.needProject(f.projectId);
    const t: AnyRow = {
      id,
      deletedAt: null,
      projectId,
      sectionId: null,
      parentId: null,
      title: '',
      description: '',
      priority: 4,
      labels: [],
      dueDate: null,
      dueTime: null,
      recurrence: null,
      deadline: null,
      durationMin: null,
      assigneeId: null,
      sortOrder: 0,
      collapsed: false,
      completedAt: null,
      completedBy: null,
      createdAt: tx.now,
      ...f,
      createdBy: tx.userId,
    };
    if (t.completedAt) t.completedBy = tx.userId;
    // A subtask added (perhaps offline) under a parent that has since moved goes where the parent is now.
    const parent = tx.live('tasks', t.parentId);
    if (parent && parent.projectId !== t.projectId && tx.isMember(parent.projectId) && tx.live('projects', parent.projectId)) t.projectId = parent.projectId;
    if (t.parentId) t.parentId = topLevelParent(tx, t.parentId);
    normalizeTask(tx, t);
    tx.put('tasks', t);
    tx.result.projects.add(t.projectId);
    tx.result.textChanged.push(['tasks', id]);
    tx.result.remindTasks.add(id);
    tx.log('task.added', projectId, id, t.title);
    if (t.assigneeId && t.assigneeId !== tx.userId) tx.log('task.assigned', projectId, id, t.title, { assigneeId: t.assigneeId });
    return;
  }

  tx.needProject(old.projectId);
  const t: AnyRow = { ...old, ...f };
  const moved = t.projectId !== old.projectId;
  if (moved) {
    tx.needProject(t.projectId);
    if (!('sectionId' in f)) t.sectionId = null;
    if (!('parentId' in f)) t.parentId = null;
  }
  if (t.parentId && t.parentId !== old.parentId) {
    // Walk up from the new parent; meeting ourselves means a loop.
    let p = tx.get('tasks', t.parentId);
    for (let i = 0; p && i < 100; i++) {
      if (p.id === id) throw new OpError('A task cannot be moved under its own subtask');
      p = tx.get('tasks', p.parentId);
    }
    // Subtasks go one level deep. A task already deeper (from before this rule) may stay where it is.
    if (tx.live('tasks', t.parentId)?.parentId) throw new OpError('A subtask cannot have subtasks');
    if (tx.descendants(id).length) throw new OpError('A task with subtasks cannot become a subtask');
  }
  if ('completedAt' in f) t.completedBy = t.completedAt ? tx.userId : null;
  normalizeTask(tx, t);
  tx.put('tasks', t);

  // Subtasks live where their parent lives, and are done when it is.
  const completedNow = !old.completedAt && !!t.completedAt;
  for (const d of tx.descendants(id)) {
    const upd: AnyRow = { ...d, projectId: t.projectId, sectionId: t.sectionId };
    if (moved && upd.assigneeId && !tx.isMember(t.projectId, upd.assigneeId)) upd.assigneeId = null;
    if (completedNow && !d.completedAt) {
      upd.completedAt = t.completedAt;
      upd.completedBy = tx.userId;
    }
    if (
      upd.projectId !== d.projectId || upd.sectionId !== d.sectionId ||
      upd.completedAt !== d.completedAt || upd.assigneeId !== d.assigneeId
    ) {
      tx.put('tasks', upd);
      tx.result.remindTasks.add(d.id);
    }
  }

  if (moved) {
    // Comments belong to the task's project: they move with it, or deleting the old project would take them along.
    const ids = [id, ...tx.descendants(id).map((d) => d.id)];
    tx.cascades.push(
      tx.db
        .prepare(`UPDATE comments SET movedFrom = projectId, projectId = ?1, updatedAt = ?2, seq = ${SEQ} WHERE taskId IN (SELECT value FROM json_each(?3)) AND projectId <> ?1`)
        .bind(t.projectId, tx.now, JSON.stringify(ids)),
      // Remembered so members of the old project who can't see the new one learn the task left.
      tx.db.prepare('UPDATE tasks SET movedFrom = ?1 WHERE id IN (SELECT value FROM json_each(?2))').bind(old.projectId, JSON.stringify(ids)),
    );
  }
  tx.result.projects.add(old.projectId).add(t.projectId);
  if ('title' in f || 'description' in f) tx.result.textChanged.push(['tasks', id]);
  if ('dueDate' in f || 'dueTime' in f || 'completedAt' in f || moved) tx.result.remindTasks.add(id);
  if (completedNow) tx.log('task.completed', t.projectId, id, t.title);
  else if (old.completedAt && !t.completedAt) tx.log('task.uncompleted', t.projectId, id, t.title);
  else if (moved) tx.log('task.moved', t.projectId, id, t.title, { from: old.projectId });
  else if (t.title !== old.title || t.dueDate !== old.dueDate || t.dueTime !== old.dueTime) {
    tx.log('task.updated', t.projectId, id, t.title, {
      ...(t.title !== old.title ? { oldTitle: old.title } : {}),
      ...(t.dueDate !== old.dueDate || t.dueTime !== old.dueTime ? { dueDate: t.dueDate, dueTime: t.dueTime } : {}),
    });
  }
  if (t.assigneeId !== old.assigneeId && t.assigneeId) {
    tx.log('task.assigned', t.projectId, id, t.title, { assigneeId: t.assigneeId });
  }
}

function needTask(tx: Tx, id: string): AnyRow {
  const t = tx.live('tasks', id);
  if (!t || !tx.isMember(t.projectId)) throw new OpError('No such task');
  return t;
}

function delTask(tx: Tx, id: string): void {
  const t = tx.get('tasks', id);
  if (t?.deletedAt || !t) return; // already gone: nothing to do
  if (!tx.isMember(t.projectId)) throw new OpError('No such task');
  for (const r of [t, ...tx.descendants(id)]) {
    tx.put('tasks', { ...r, deletedAt: tx.now });
    tx.result.remindTasks.add(r.id);
  }
  tx.result.projects.add(t.projectId);
  tx.log('task.deleted', t.projectId, id, t.title);
}

function restoreTask(tx: Tx, id: string): void {
  const t = tx.get('tasks', id);
  if (!t || !tx.isMember(t.projectId) || !tx.live('projects', t.projectId)) throw new OpError('No such task');
  if (!t.deletedAt) return;
  const stamp = t.deletedAt;
  const root: AnyRow = { ...t, deletedAt: null };
  // Its parent may have become a subtask since; subtasks go one level deep.
  if (root.parentId) root.parentId = topLevelParent(tx, root.parentId);
  const parent = tx.live('tasks', root.parentId);
  if (root.parentId && !parent) root.parentId = null;
  // The parent may have moved since (if it went to a project the user can't see, so does the subtask: it stays under it).
  if (parent) {
    root.projectId = parent.projectId;
    root.sectionId = parent.sectionId;
  }
  if (root.sectionId && !tx.live('sections', root.sectionId)) root.sectionId = null;
  tx.put('tasks', root);
  // Bring back what was deleted along with it, not subtasks deleted earlier.
  for (const d of tx.descendants(id, true)) {
    if (d.deletedAt === stamp) tx.put('tasks', { ...d, deletedAt: null, projectId: root.projectId, sectionId: root.sectionId });
    tx.result.remindTasks.add(d.id);
  }
  tx.result.remindTasks.add(id);
  tx.result.projects.add(t.projectId);
  tx.log('task.restored', t.projectId, id, t.title);
}

function completeTask(tx: Tx, id: string, at: number, today: string, due?: string | null): void {
  const t = needTask(tx, id);
  if (t.completedAt) return;
  if (!DATE_RE.test(today ?? '')) throw new OpError('today must be YYYY-MM-DD');
  // Another device already completed the occurrence this op was about: completing again would skip one.
  if (due !== undefined && (due ?? null) !== (t.dueDate ?? null)) return;
  const rule = t.recurrence ? anchorRule(t.recurrence, t.dueDate) : null;
  const next = rule ? nextOccurrence(rule, t.dueDate, today) : null;
  if (next) {
    // A recurring task stays open and moves on; its subtasks are reset (and their reminders come back).
    tx.put('tasks', { ...t, dueDate: next, recurrence: rule });
    for (const d of tx.descendants(id)) {
      if (d.completedAt) tx.put('tasks', { ...d, completedAt: null, completedBy: null });
      tx.result.remindTasks.add(d.id);
    }
    tx.log('task.completed', t.projectId, id, t.title, { recurring: true, next });
  } else {
    const when = typeof at === 'number' && at > 0 ? at : tx.now;
    tx.put('tasks', { ...t, completedAt: when, completedBy: tx.userId });
    for (const d of tx.descendants(id)) {
      if (!d.completedAt) tx.put('tasks', { ...d, completedAt: when, completedBy: tx.userId });
      tx.result.remindTasks.add(d.id);
    }
    tx.log('task.completed', t.projectId, id, t.title);
  }
  tx.result.remindTasks.add(id);
  tx.result.projects.add(t.projectId);
}

function putProject(tx: Tx, id: string, raw: Record<string, unknown>): void {
  const f = sanitize('projects', raw);
  const old = tx.get('projects', id);
  if (old?.deletedAt) throw new OpError('The project was deleted');
  if (f.view != null && !['list', 'board', 'calendar'].includes(f.view as string)) throw new OpError('Unknown view');
  if (!old) {
    const name = text(f.name, 'Project name', 500).trim();
    if (!name) throw new OpError('A project needs a name');
    tx.put('projects', {
      id,
      deletedAt: null,
      color: 'charcoal',
      description: '',
      view: 'list',
      showCompleted: false,
      archivedAt: null,
      createdAt: tx.now,
      ...f,
      name,
      isInbox: false,
      ownerId: tx.userId,
    });
    let order = 0;
    for (const m of tx.table('members').values()) {
      if (m && !m.deletedAt && m.userId === tx.userId && m.sortOrder > order) order = m.sortOrder;
    }
    tx.put('members', {
      id: memberId(id, tx.userId),
      deletedAt: null,
      projectId: id,
      userId: tx.userId,
      role: 'owner',
      sortOrder: Math.floor(order) + 1,
      favorite: false,
      notifyAdded: false,
      notifyCompleted: false,
      mcpAccess: 'rw',
      joinedAt: tx.now,
    });
    tx.result.users.add(tx.userId);
    tx.log('project.added', id, null, name);
    return;
  }
  tx.needProject(id);
  if (old.isInbox) {
    delete f.name;
    delete f.archivedAt;
  }
  if ('name' in f && !text(f.name, 'Project name', 500).trim()) throw new OpError('A project needs a name');
  tx.put('projects', { ...old, ...f });
  tx.result.projects.add(id);
  if ('archivedAt' in f && !!f.archivedAt !== !!old.archivedAt) {
    tx.log(f.archivedAt ? 'project.archived' : 'project.unarchived', id, null, old.name);
  }
}

function delProject(tx: Tx, id: string): void {
  const p = tx.get('projects', id);
  if (!p || p.deletedAt) return;
  tx.needProject(id);
  if (p.isInbox) throw new OpError('The inbox cannot be deleted');
  if (p.ownerId !== tx.userId) throw new OpError('Only the owner can delete a project');
  // A shared list is deleted only once nobody else is in it, so one slip can't take it from everyone.
  for (const m of tx.table('members').values()) {
    if (m && !m.deletedAt && m.projectId === id && m.userId !== tx.userId) throw new OpError('Remove everyone it is shared with before deleting it');
  }
  tx.put('projects', { ...p, deletedAt: tx.now });
  // Everything inside goes with it. Member rows are tombstoned too, so the
  // other members' clients drop the project.
  for (const t of ['sections', 'tasks', 'comments', 'members'] as const) {
    tx.cascades.push(
      tx.db
        .prepare(`UPDATE ${t} SET deletedAt = ?1, updatedAt = ?1, seq = ${SEQ} WHERE projectId = ?2 AND deletedAt IS NULL`)
        .bind(tx.now, id),
    );
  }
  // Reminders hang off tasks; without this they would outlive the project.
  tx.cascades.push(
    tx.db
      .prepare(
        `UPDATE reminders SET deletedAt = ?1, updatedAt = ?1, seq = ${SEQ}
         WHERE deletedAt IS NULL AND taskId IN (SELECT id FROM tasks WHERE projectId = ?2)`,
      )
      .bind(tx.now, id),
  );
  const mine = tx.get('members', memberId(id, tx.userId));
  if (mine) tx.table('members').set(mine.id, { ...mine, deletedAt: tx.now });
  tx.result.projects.add(id);
  tx.log('project.deleted', id, null, p.name);
}

function putMember(tx: Tx, id: string, raw: Record<string, unknown>): void {
  const m = tx.live('members', id);
  if (!m || m.userId !== tx.userId) throw new OpError('No such membership');
  const f = sanitize('members', raw);
  if (f.mcpAccess !== undefined && !['rw', 'ro', 'none'].includes(f.mcpAccess as string)) throw new OpError('mcpAccess is rw, ro or none');
  tx.put('members', { ...m, ...f });
  tx.result.users.add(tx.userId);
}

function delMember(tx: Tx, id: string): void {
  const m = tx.live('members', id);
  if (!m) return;
  if (m.userId !== tx.userId) throw new OpError('No such membership');
  if (m.role === 'owner') throw new OpError('The owner cannot leave; delete the project or hand it over first');
  tx.put('members', { ...m, deletedAt: tx.now });
  tx.cascades.push(
    tx.db
      .prepare(`UPDATE tasks SET assigneeId = NULL, updatedAt = ?1, seq = ${SEQ} WHERE projectId = ?2 AND assigneeId = ?3`)
      .bind(tx.now, m.projectId, tx.userId),
    tx.db
      .prepare(
        `UPDATE reminders SET deletedAt = ?1, updatedAt = ?1, seq = ${SEQ}
         WHERE deletedAt IS NULL AND userId = ?3 AND taskId IN (SELECT id FROM tasks WHERE projectId = ?2)`,
      )
      .bind(tx.now, m.projectId, tx.userId),
  );
  tx.result.projects.add(m.projectId);
  tx.result.users.add(tx.userId);
  tx.log('member.left', m.projectId, null, '');
}

function putSection(tx: Tx, id: string, raw: Record<string, unknown>): void {
  const f = sanitize('sections', raw);
  const old = tx.get('sections', id);
  if (old?.deletedAt) throw new OpError('The section was deleted');
  if (!old) {
    const projectId = tx.needProject(f.projectId);
    const name = text(f.name, 'Section name', 500).trim();
    if (!name) throw new OpError('A section needs a name');
    tx.put('sections', { id, deletedAt: null, sortOrder: 0, collapsed: false, showCompleted: false, hideChecks: false, createdAt: tx.now, ...f, name, projectId });
    tx.result.projects.add(projectId);
    tx.log('section.added', projectId, null, name);
    return;
  }
  tx.needProject(old.projectId);
  delete f.projectId; // sections do not change project
  if ('name' in f && !text(f.name, 'Section name', 500).trim()) throw new OpError('A section needs a name');
  tx.put('sections', { ...old, ...f });
  tx.result.projects.add(old.projectId);
}

function delSection(tx: Tx, id: string): void {
  const s = tx.get('sections', id);
  if (!s || s.deletedAt) return;
  tx.needProject(s.projectId);
  tx.put('sections', { ...s, deletedAt: tx.now });
  // Its tasks (all preloaded for a section delete) go in the overlay rather than through a SQL
  // cascade, so a restore later in the same push sees them deleted and brings them back.
  for (const t of tx.table('tasks').values()) if (t && t.sectionId === id && !t.deletedAt) tx.put('tasks', { ...t, deletedAt: tx.now });
  tx.result.projects.add(s.projectId);
  tx.log('section.deleted', s.projectId, null, s.name);
}

function restoreSection(tx: Tx, id: string): void {
  const s = tx.get('sections', id);
  if (!s || !tx.isMember(s.projectId) || !tx.live('projects', s.projectId)) throw new OpError('No such section');
  if (!s.deletedAt) return;
  tx.put('sections', { ...s, deletedAt: null });
  tx.result.projects.add(s.projectId);
  tx.log('section.restored', s.projectId, null, s.name);
}

/** Labels and filters: plain rows owned by one user. */
function putOwned(tx: Tx, table: 'labels' | 'filters', id: string, raw: Record<string, unknown>): void {
  const f = sanitize(table, raw);
  const old = tx.get(table, id);
  if (old && (old.userId !== tx.userId || old.deletedAt)) throw new OpError('No such row');
  if (!old || 'name' in f) {
    const name = text(f.name, 'Name', 200).trim();
    if (!name) throw new OpError('A name is needed');
    f.name = table === 'labels' ? name.replace(/\s+/g, '_') : name;
  }
  if (table === 'filters' && !old) text(f.query, 'Filter query', 2000);
  const base = old ?? { id, deletedAt: null, color: 'charcoal', sortOrder: 0, favorite: false };
  tx.put(table, { ...base, ...f, userId: tx.userId });
  if (table === 'labels' && old && old.name !== f.name && 'name' in f) relabel(tx, old.name, f.name as string);
  tx.result.users.add(tx.userId);
}

/** Rename (or with `to` null, remove) a label on every task the user can see. */
function relabel(tx: Tx, from: string, to: string | null): void {
  const replaced = to === null
    ? `(SELECT json_group_array(value) FROM json_each(tasks.labels) WHERE value <> ?2)`
    : `(SELECT json_group_array(CASE WHEN value = ?2 THEN ?4 ELSE value END) FROM json_each(tasks.labels))`;
  const stmt = tx.db.prepare(
    `UPDATE tasks SET labels = ${replaced}, updatedAt = ?1, seq = ${SEQ}
     WHERE EXISTS (SELECT 1 FROM json_each(tasks.labels) WHERE value = ?2)
       AND projectId IN (SELECT projectId FROM members WHERE userId = ?3 AND deletedAt IS NULL)`,
  );
  tx.cascades.push(to === null ? stmt.bind(tx.now, from, tx.userId) : stmt.bind(tx.now, from, tx.userId, to));
  for (const m of tx.table('members').values()) {
    if (m && !m.deletedAt && m.userId === tx.userId) tx.result.projects.add(m.projectId);
  }
}

function delOwned(tx: Tx, table: 'labels' | 'filters' | 'reminders', id: string): void {
  const old = tx.get(table, id);
  if (!old || old.deletedAt) return;
  if (old.userId !== tx.userId) throw new OpError('No such row');
  tx.put(table, { ...old, deletedAt: tx.now });
  if (table === 'labels') relabel(tx, old.name, null);
  tx.result.users.add(tx.userId);
}

function putComment(tx: Tx, id: string, raw: Record<string, unknown>): void {
  const f = sanitize('comments', raw);
  const old = tx.get('comments', id);
  if (old?.deletedAt) throw new OpError('The comment was deleted');
  if (old) {
    if (old.userId !== tx.userId) throw new OpError('Only the author can edit a comment');
    tx.needProject(old.projectId);
    tx.put('comments', { ...old, content: text(f.content ?? old.content, 'Comment') });
    tx.result.projects.add(old.projectId);
    tx.result.textChanged.push(['comments', id]);
    return;
  }
  let projectId = f.projectId;
  let title = '';
  if (f.taskId) {
    const task = needTask(tx, f.taskId as string);
    projectId = task.projectId;
    title = task.title;
  }
  projectId = tx.needProject(projectId);
  const att = f.attachment as Record<string, unknown> | null | undefined;
  if (att != null) {
    const ok = typeof att.key === 'string' && att.key.startsWith(`att/${tx.userId}/`) &&
      typeof att.name === 'string' && typeof att.size === 'number' && typeof att.mime === 'string';
    if (!ok || (att.key as string).length > 500 || (att.name as string).length > 500 || (att.mime as string).length > 200) throw new OpError('The attachment is malformed');
    f.attachment = { key: att.key, name: att.name, size: att.size, mime: att.mime };
  }
  if (f.createdAt != null && typeof f.createdAt !== 'number') throw new OpError('createdAt must be a number');
  const content = text(f.content ?? '', 'Comment');
  if (!content.trim() && !att) throw new OpError('The comment is empty');
  tx.put('comments', {
    id,
    deletedAt: null,
    projectId,
    taskId: f.taskId ?? null,
    userId: tx.userId,
    content,
    attachment: att ?? null,
    createdAt: (f.createdAt as number) ?? tx.now,
  });
  tx.result.projects.add(projectId as string);
  tx.result.textChanged.push(['comments', id]);
  tx.log('comment.added', projectId as string, (f.taskId as string) ?? null, title, { commentId: id });
}

function delComment(tx: Tx, id: string): void {
  const c = tx.get('comments', id);
  if (!c || c.deletedAt) return;
  tx.needProject(c.projectId);
  const project = tx.get('projects', c.projectId);
  if (c.userId !== tx.userId && project?.ownerId !== tx.userId) throw new OpError('Only the author can delete a comment');
  tx.put('comments', { ...c, deletedAt: tx.now });
  tx.result.projects.add(c.projectId);
}

function putReminder(tx: Tx, id: string, raw: Record<string, unknown>): void {
  const f = sanitize('reminders', raw);
  const old = tx.get('reminders', id);
  if (old && (old.userId !== tx.userId || old.deletedAt)) throw new OpError('No such reminder');
  const r: AnyRow = {
    ...(old ?? { id, deletedAt: null, at: null, minutesBefore: null, fireAt: null }),
    ...f,
    userId: tx.userId,
    firedAt: null,
  };
  if (old) r.taskId = old.taskId;
  needTask(tx, r.taskId);
  if (r.kind === 'at') {
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(r.at ?? '')) throw new OpError('at must be YYYY-MM-DDTHH:MM');
    r.minutesBefore = null;
  } else if (r.kind === 'before') {
    if (typeof r.minutesBefore !== 'number' || r.minutesBefore < 0) throw new OpError('minutesBefore is missing');
    r.at = null;
  } else throw new OpError('Unknown reminder kind');
  tx.put('reminders', r);
  tx.result.remindTasks.add(r.taskId);
  tx.result.users.add(tx.userId);
}

function putSettings(tx: Tx, id: string, raw: Record<string, unknown>): void {
  if (id !== tx.userId) throw new OpError('No such settings');
  const data = raw?.data;
  if (typeof data !== 'object' || data === null || Array.isArray(data)) throw new OpError('data must be an object');
  if (JSON.stringify(data).length > 20_000) throw new OpError('Settings are too large');
  const d = data as Record<string, unknown>;
  if (d.timezone !== undefined && d.timezone !== null) {
    // A zone the runtime doesn't know would break reminder times (and, for the cron, everyone's).
    try {
      new Intl.DateTimeFormat('en', { timeZone: String(d.timezone) });
    } catch {
      throw new OpError('Unknown time zone');
    }
  }
  const old = tx.get('settings', id);
  const merged: Record<string, unknown> = { ...(old?.data ?? {}), ...d };
  // notify is a map of switches: devices send only the one that changed, so merge it a level deeper.
  if (d.notify && typeof d.notify === 'object' && !Array.isArray(d.notify)) merged.notify = { ...((old?.data?.notify as object) ?? {}), ...(d.notify as object) };
  tx.put('settings', { id, deletedAt: null, userId: tx.userId, data: merged });
  tx.result.users.add(tx.userId);
  if (d.timezone !== undefined && d.timezone !== (old?.data?.timezone ?? undefined)) tx.result.timezoneChanged = true;
}

function applyOne(tx: Tx, op: Op): void {
  if (!op || typeof op.id !== 'string' || !op.id || op.id.length > 200) throw new OpError('Bad op');
  const key = `${op.table}.${op.op}`;
  switch (key) {
    case 'tasks.put': return putTask(tx, op.id, (op as any).fields);
    case 'tasks.del': return delTask(tx, op.id);
    case 'tasks.restore': return restoreTask(tx, op.id);
    case 'tasks.complete': return completeTask(tx, op.id, (op as any).at, (op as any).today, (op as any).due);
    case 'projects.put': return putProject(tx, op.id, (op as any).fields);
    case 'projects.del': return delProject(tx, op.id);
    case 'members.put': return putMember(tx, op.id, (op as any).fields);
    case 'members.del': return delMember(tx, op.id);
    case 'sections.put': return putSection(tx, op.id, (op as any).fields);
    case 'sections.del': return delSection(tx, op.id);
    case 'sections.restore': return restoreSection(tx, op.id);
    case 'labels.put': return putOwned(tx, 'labels', op.id, (op as any).fields);
    case 'labels.del': return delOwned(tx, 'labels', op.id);
    case 'filters.put': return putOwned(tx, 'filters', op.id, (op as any).fields);
    case 'filters.del': return delOwned(tx, 'filters', op.id);
    case 'comments.put': return putComment(tx, op.id, (op as any).fields);
    case 'comments.del': return delComment(tx, op.id);
    case 'reminders.put': return putReminder(tx, op.id, (op as any).fields);
    case 'reminders.del': return delOwned(tx, 'reminders', op.id);
    case 'settings.put': return putSettings(tx, op.id, (op as any).fields);
    default: throw new OpError(`Unsupported op ${key}`);
  }
}

// ---- entry points ----------------------------------------------------------

export interface ApplyOptions {
  /** Client install id; with it, ops at or below the stored mutation id are skipped. */
  clientId?: string;
  now?: number;
  /** Write nothing if any op is refused. */
  atomic?: boolean;
}

/** Raised inside the write batch when something else was written since this request read its rows. */
const STALE = 'malformed JSON';

/**
 * Apply ops for a user. Optimistic: rows are read, the ops worked out in memory,
 * and the result written in one batch that first checks the global seq is
 * still what it was when reading. If another write got in between (another
 * device, another member, the reminder cron), nothing is written and the whole
 * thing runs again on fresh rows, so neither write overwrites the other.
 */
export async function applyOps(
  env: Env,
  userId: string,
  ops: { mid: number; op: Op }[],
  opts: ApplyOptions = {},
): Promise<ApplyResult> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await applyOnce(env, userId, ops, opts);
    } catch (e) {
      if (attempt >= 8 || !String((e as Error)?.message ?? e).includes(STALE)) throw e;
      await new Promise((r) => setTimeout(r, 5 + Math.random() * 20 * (attempt + 1)));
    }
  }
}

async function applyOnce(
  env: Env,
  userId: string,
  ops: { mid: number; op: Op }[],
  opts: ApplyOptions,
): Promise<ApplyResult> {
  const now = opts.now ?? Date.now();
  const tx = new Tx(env.DB, userId, now);

  const head = await env.DB.batch([
    // Own memberships, and everyone's in projects the user owns (deleting one of those checks it is no longer shared).
    env.DB.prepare("SELECT * FROM members WHERE userId = ?1 OR projectId IN (SELECT projectId FROM members WHERE userId = ?1 AND role = 'owner' AND deletedAt IS NULL)").bind(userId),
    env.DB.prepare('SELECT * FROM settings WHERE id = ?1').bind(userId),
    env.DB.prepare('SELECT lastMid, userId FROM clients WHERE id = ?1').bind(opts.clientId ?? ''),
    env.DB.prepare("SELECT value FROM meta WHERE key = 'seq'"),
  ]);
  const seqRead = Number((head[3]!.results[0] as { value: number }).value);
  for (const raw of head[0]!.results as Record<string, unknown>[]) {
    const m = fromDb<AnyRow>('members', raw);
    tx.table('members').set(m.id, m);
  }
  for (const raw of head[1]!.results as Record<string, unknown>[]) {
    const s = fromDb<AnyRow>('settings', raw);
    tx.table('settings').set(s.id, s);
  }
  const client = head[2]!.results[0] as { lastMid: number; userId: string } | undefined;
  if (client && client.userId !== userId) throw new OpError('This client id belongs to another account');
  let lastMid = client?.lastMid ?? 0;
  tx.result.lastMid = lastMid;

  const fresh = ops.filter((o) => !opts.clientId || o.mid > lastMid);
  if (!fresh.length) return tx.result;

  await preload(tx, fresh.map((o) => o.op));

  for (const { mid, op } of fresh) {
    // Each handler checks before it changes anything, so a refused op leaves
    // the overlay as it was. Snapshot the bookkeeping that it may have added to.
    const cascades = tx.cascades.length;
    const activity = tx.result.activity.length;
    try {
      applyOne(tx, op);
    } catch (e) {
      if (!(e instanceof OpError)) throw e;
      tx.cascades.length = cascades;
      tx.result.activity.length = activity;
      tx.result.rejected.push({ mid, error: e.message });
    }
    if (mid > lastMid) lastMid = mid;
  }
  tx.result.lastMid = lastMid;
  // All or nothing: one refused op means nothing is written (for the assistant and import paths).
  if (opts.atomic && tx.result.rejected.length) return tx.result;

  const stmts: D1PreparedStatement[] = [
    // Fails the whole batch (json() of a non-JSON string) if anything was written since the rows were read.
    env.DB.prepare(`SELECT json(CASE WHEN (SELECT value FROM meta WHERE key = 'seq') = ?1 THEN '1' ELSE 'stale' END)`).bind(seqRead),
    env.DB.prepare(BUMP_SEQ),
  ];
  for (const t of WRITE_ORDER) {
    const ids = tx.dirty.get(t)!;
    if (ids.size) stmts.push(upsert(env.DB, t, [...ids].map((id) => tx.table(t).get(id)!), now));
  }
  stmts.push(...tx.cascades);
  if (tx.result.activity.length) {
    stmts.push(
      env.DB
        .prepare(
          `INSERT INTO activity (at, userId, projectId, taskId, kind, title, extra)
           SELECT ?2, ?3, j.value ->> 'projectId', j.value ->> 'taskId', j.value ->> 'kind', j.value ->> 'title', j.value ->> 'extra'
           FROM json_each(?1) j`,
        )
        .bind(
          JSON.stringify(tx.result.activity.map((a) => ({ ...a, extra: a.extra ? JSON.stringify(a.extra) : null }))),
          now,
          userId,
        ),
    );
  }
  if (opts.clientId) {
    stmts.push(
      env.DB
        .prepare(
          `INSERT INTO clients (id, userId, lastMid, seenAt) VALUES (?1, ?2, ?3, ?4)
           ON CONFLICT (id) DO UPDATE SET lastMid = excluded.lastMid, seenAt = excluded.seenAt`,
        )
        .bind(opts.clientId, userId, lastMid, now),
    );
  }
  // Nothing written and no client row to advance: skip the round trip.
  if (stmts.length > 1) await env.DB.batch(tx.result.wrote || tx.cascades.length ? stmts : stmts.slice(1));
  return tx.result;
}

const MINE = '(SELECT projectId FROM members WHERE userId = ?1 AND deletedAt IS NULL)';

/** Everything `userId` may see that changed after `since`. */
export async function pull(env: Env, userId: string, since: number): Promise<{ seq: number; reset: boolean; changes: Changes }> {
  const db = env.DB;
  const meta = await db.batch([
    db.prepare("SELECT value FROM meta WHERE key = 'seq'"),
    db.prepare("SELECT value FROM meta WHERE key = 'floor'"),
  ]);
  const seq = Number((meta[0]!.results[0] as { value: number }).value);
  const floor = Number((meta[1]!.results[0] as { value: number } | undefined)?.value ?? 0);
  // A client that last synced before the oldest tombstone we still keep, or
  // that claims a seq from the future (a restored backup), starts over.
  const reset = since > 0 && (since < floor || since > seq);
  if (reset) since = 0;
  if (since === seq) return { seq, reset: false, changes: {} };

  const live = since === 0 ? ' AND deletedAt IS NULL' : '';
  const q: [TableName, string][] = [
    ['users', `SELECT * FROM users WHERE seq > ?2${live}`],
    ['settings', `SELECT * FROM settings WHERE id = ?1 AND seq > ?2${live}`],
    ['projects', `SELECT * FROM projects WHERE seq > ?2 AND id IN ${MINE}${live}`],
    // Own memberships are sent even when deleted: that is how a client learns it lost a project.
    ['members', `SELECT * FROM members WHERE seq > ?2 AND (userId = ?1 OR projectId IN ${MINE})${live}`],
    ['sections', `SELECT * FROM sections WHERE seq > ?2 AND projectId IN ${MINE}${live}`],
    // Also rows that moved out of one of my projects: they are sent as deleted (below) unless I can see where they went.
    ['tasks', `SELECT * FROM tasks WHERE seq > ?2 AND (projectId IN ${MINE} OR (?2 > 0 AND movedFrom IN ${MINE}))${live}`],
    ['comments', `SELECT * FROM comments WHERE seq > ?2 AND (projectId IN ${MINE} OR (?2 > 0 AND movedFrom IN ${MINE}))${live}`],
    ['labels', `SELECT * FROM labels WHERE userId = ?1 AND seq > ?2${live}`],
    ['filters', `SELECT * FROM filters WHERE userId = ?1 AND seq > ?2${live}`],
    ['reminders', `SELECT * FROM reminders WHERE userId = ?1 AND seq > ?2${live}`],
  ];
  const res = await db.batch([
    ...q.map(([, sql]) => db.prepare(sql).bind(userId, since)),
    db.prepare('SELECT projectId FROM members WHERE userId = ?1 AND deletedAt IS NULL').bind(userId),
  ]);
  const mine = new Set((res[q.length]!.results as { projectId: string }[]).map((r) => r.projectId));
  const changes: Record<string, unknown[]> = {};
  q.forEach(([t], i) => {
    const rows = (res[i]!.results as Record<string, unknown>[]).map((r) => {
      const row = fromDb<AnyRow>(t, r);
      if ((t === 'tasks' || t === 'comments') && !mine.has(row.projectId as string)) {
        // Gone to a project this user can't see: a tombstone, without its contents.
        const gone: AnyRow = { id: row.id, seq: row.seq, updatedAt: row.updatedAt, deletedAt: row.deletedAt ?? row.updatedAt, projectId: r.movedFrom };
        // Nothing else about it: every other column at its empty value.
        for (const [k, type] of Object.entries((TABLES[t] as { cols: Record<string, string> }).cols)) {
          if (!(k in gone)) gone[k] = type === 'bool' ? false : k === 'labels' ? [] : k === 'title' || k === 'description' || k === 'content' ? '' : k === 'priority' ? 4 : k === 'sortOrder' || k === 'createdAt' ? 0 : null;
        }
        return gone;
      }
      return row;
    });
    if (rows.length) changes[t] = rows;
  });
  return { seq, reset, changes: changes as Changes };
}

/**
 * Statements that re-stamp a whole project so that a user who has just been
 * given access receives all of it on their next pull. Run inside a batch that
 * has bumped seq.
 */
export function touchProject(db: D1Database, projectId: string, now: number): D1PreparedStatement[] {
  return [
    db.prepare(`UPDATE projects SET seq = ${SEQ}, updatedAt = ?1 WHERE id = ?2`).bind(now, projectId),
    ...(['members', 'sections', 'tasks', 'comments'] as const).map((t) =>
      db.prepare(`UPDATE ${t} SET seq = ${SEQ} WHERE projectId = ?1 AND deletedAt IS NULL`).bind(projectId),
    ),
  ];
}

export type { SettingsData };
export { colsOf };
