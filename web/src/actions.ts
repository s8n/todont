// Everything the UI can do to the data. Each action builds ops, applies them
// through the store (so it works offline) and, where a slip would hurt,
// offers an undo.

import {
  descendants,
  duplicateOps,
  memberId,
  newId,
  orderAfter,
  orderBetween,
  placeOrders,
  plainText,
  type Changes,
  type Op,
  type PutOp,
  type QuickAddResult,
  type Task,
} from '@todont/shared';
import { data, getStore } from './session';
import { toast } from './ui/toasts';
import { confirm } from './ui/overlay';

const mutate = (ops: Op[]) => getStore().mutate(ops);
const put = (table: Op['table'], id: string, fields: Record<string, unknown>): Op => ({ op: 'put', table, id, fields });

function short(title: string): string {
  const s = plainText(title);
  return s.length > 40 ? `${s.slice(0, 38)}…` : s;
}

export interface Place {
  projectId: string;
  sectionId: string | null;
  parentId: string | null;
}

function endOf(place: Place): number {
  const d = data();
  const siblings = place.parentId ? d.children(place.parentId) : d.topLevel(place.projectId, place.sectionId);
  return orderAfter(siblings);
}

// ---- tasks -------------------------------------------------------------------

export interface NewTask extends Partial<Omit<Task, 'id'>> {
  title: string;
  projectId: string;
  /** Put the task above this sibling instead of at the end. */
  beforeId?: string;
}

export function addTask(input: NewTask, reminders: QuickAddResult['reminders'] = []): string {
  const id = newId();
  const { beforeId, ...fields } = input;
  const place: Place = { projectId: input.projectId, sectionId: input.sectionId ?? null, parentId: input.parentId ?? null };
  if (fields.sortOrder === undefined) fields.sortOrder = endOf(place);
  const ops: Op[] = [put('tasks', id, fields)];
  for (const r of reminders) ops.push(put('reminders', newId(), { taskId: id, ...r }));
  mutate([...ops, ...newLabels(input.labels)]);
  return id;
}

/** Labels used for the first time get a row, so they can be colored later. */
function newLabels(names: string[] = []): Op[] {
  const rows = data().labels();
  const order = orderAfter(rows);
  return names.filter((n) => !rows.some((l) => l.name === n)).map((name, i) => put('labels', newId(), { name, sortOrder: order + i }));
}

export function updateTask(id: string, fields: Partial<Task>): void {
  mutate([put('tasks', id, fields), ...newLabels(fields.labels)]);
}

/** Ops that put these fields of these tasks back to what they are now. */
function putBack(ids: Iterable<string>, keys: (keyof Task)[]): Op[] {
  const d = data();
  return [...ids].flatMap((id) => {
    const t = d.task(id);
    return t ? [put('tasks', id, Object.fromEntries(keys.map((k) => [k, t[k]])))] : [];
  });
}
const PLACE: (keyof Task)[] = ['projectId', 'sectionId', 'parentId', 'sortOrder'];
const undo = (ops: Op[]) => ({ action: { label: 'Undo', run: () => mutate(ops) } });

/** Change several tasks at once, which can be undone. */
export function updateTasks(ids: string[], fields: Partial<Task>): void {
  if (!ids.length) return;
  const back = putBack(ids, Object.keys(fields) as (keyof Task)[]);
  mutate(ids.map((id) => put('tasks', id, fields)));
  toast(ids.length === 1 ? 'Changed 1 task' : `Changed ${ids.length} tasks`, undo(back));
}

export function completeTasks(ids: string[]): void {
  const d = data();
  const tasks = ids.map((id) => d.task(id)).filter((t): t is Task => !!t && !t.completedAt);
  if (!tasks.length) return;
  const before = tasks.map((t) => ({ id: t.id, dueDate: t.dueDate, recurring: !!t.recurrence, subs: descendants(t.id, d.childrenIndex()).map((s) => [s.id, s.completedAt] as const) }));
  const at = Date.now();
  // `due` lets the server (and other devices) tell whether this occurrence is still open:
  // if the task has moved on to a later date meanwhile, the op does nothing.
  mutate(tasks.map((t) => ({ op: 'complete', table: 'tasks', id: t.id, at, today: d.today, due: t.dueDate ?? null })));
  toast(tasks.length === 1 ? `Completed "${short(tasks[0]!.title)}"` : `Completed ${tasks.length} tasks`, {
    action: {
      label: 'Undo',
      run: () => {
        const ops: Op[] = [];
        for (const b of before) {
          // Put the task and its subtasks back exactly as they were.
          ops.push(put('tasks', b.id, b.recurring ? { completedAt: null, dueDate: b.dueDate } : { completedAt: null }));
          for (const [sid, was] of b.subs) ops.push(put('tasks', sid, { completedAt: was }));
        }
        mutate(ops);
      },
    },
  });
}

export function uncompleteTask(id: string): void {
  mutate([put('tasks', id, { completedAt: null })]);
}

/** Delete tasks (with their subtasks) after asking. Resolves to whether they were deleted. */
export async function deleteTasks(ids: string[]): Promise<boolean> {
  const d = data();
  const tasks = ids.map((id) => d.task(id)).filter((t): t is Task => !!t);
  if (!tasks.length) return false;
  // A selected subtask of a selected task goes with its parent.
  const set = new Set(tasks.map((t) => t.id));
  const roots = tasks.filter((t) => !t.parentId || !set.has(t.parentId));
  const subtasks = roots.reduce((n, t) => n + descendants(t.id, d.childrenIndex()).length, 0);
  const ok = await confirm({
    title: roots.length === 1 ? `Delete "${short(roots[0]!.title)}"?` : `Delete ${roots.length} tasks?`,
    body:
      (subtasks ? `${roots.length === 1 ? 'Its' : 'Their'} ${subtasks} subtask${subtasks === 1 ? '' : 's'} and comments go with ${roots.length === 1 ? 'it' : 'them'}. ` : '') +
      `You can undo this right afterwards, or restore ${roots.length === 1 ? 'it' : 'them'} from Activity later.`,
    action: roots.length === 1 ? 'Delete task' : 'Delete tasks',
    danger: true,
  });
  if (!ok) return false;
  mutate(roots.map((t) => ({ op: 'del', table: 'tasks', id: t.id })));
  toast(roots.length === 1 ? `Deleted "${short(roots[0]!.title)}"` : `Deleted ${roots.length} tasks`, undo(roots.map((t) => ({ op: 'restore', table: 'tasks', id: t.id }))));
  return true;
}

export function moveTasks(ids: string[], dest: Place): void {
  const d = data();
  let order = endOf(dest);
  const set = new Set(ids);
  const ops: Op[] = [];
  for (const id of ids) {
    const t = d.task(id);
    if (!t || (t.parentId && set.has(t.parentId))) continue;
    ops.push(put('tasks', id, { ...placeChanges(t, dest), sortOrder: order++ }));
  }
  const back = putBack(ops.map((o) => o.id), PLACE);
  mutate(ops);
  const p = d.project(dest.projectId);
  if (ops.length) toast(`Moved ${ops.length === 1 ? 'task' : `${ops.length} tasks`} to ${dest.parentId ? short(d.task(dest.parentId)?.title ?? 'task') : (p?.name ?? 'project')}`, undo(back));
}

/** Drop a task at a position among siblings: used by drag and drop. */
export function placeTask(id: string, dest: Place, before: Task | undefined, after: Task | undefined): void {
  const t = data().task(id);
  const fields = t ? placeChanges(t, dest) : { ...dest };
  const d = data();
  const others = (dest.parentId ? d.children(dest.parentId) : d.topLevel(dest.projectId, dest.sectionId)).filter((s) => s.id !== id);
  const at = before ? others.findIndex((s) => s.id === before.id) + 1 : after ? others.findIndex((s) => s.id === after.id) : others.length;
  const orders = placeOrders(others, id, at);
  const back = putBack(orders.keys(), ['sortOrder']).map((o) => (o.id === id ? putBack([id], PLACE)[0]! : o));
  mutate([...orders].map(([row, sortOrder]) => put('tasks', row, row === id ? { ...fields, sortOrder } : { sortOrder })));
  // Reordering is easy to do over; a task that went somewhere else may be hard to find again.
  if (t && Object.keys(fields).length) {
    const to = dest.parentId ? d.task(dest.parentId)?.title : (d.section(dest.sectionId)?.name ?? d.project(dest.projectId)?.name);
    toast(`Moved to ${short(to ?? 'project')}`, undo(back));
  }
}

/**
 * The parts of a place that differ from where the task is now. Sending only
 * those keeps a concurrent move on another device (say, to another section)
 * from being undone by a reorder here.
 */
export function placeChanges(t: Pick<Task, 'projectId' | 'sectionId' | 'parentId'>, dest: Place): Partial<Place> {
  const out: Partial<Place> = {};
  if (dest.projectId !== t.projectId) out.projectId = dest.projectId;
  if (dest.sectionId !== t.sectionId) out.sectionId = dest.sectionId;
  if (dest.parentId !== t.parentId) out.parentId = dest.parentId;
  // A task that changes project loses its section and parent unless they are given, so spell them out.
  if (out.projectId !== undefined) return { ...dest };
  return out;
}

/**
 * Deep-copy tasks. With no destination the copy lands next to the original.
 * `subtasksOnly` copies each task's subtasks as top-level tasks and leaves the
 * parent out, which is how a recipe's ingredients get onto a shopping list.
 */
export function duplicateTasks(ids: string[], dest: Place | null, subtasksOnly = false): void {
  const d = data();
  const index = d.childrenIndex();
  const set = new Set(ids);
  const ops: PutOp[] = [];
  const now = Date.now();
  let count = 0;
  let order = dest ? endOf(dest) : 0;
  // In-place "subtasks only" copies land at the end of each section; later copies into the same one go after earlier ones.
  const ends = new Map<string, number>();
  for (const id of ids) {
    const t = d.task(id);
    if (!t || (t.parentId && set.has(t.parentId))) continue;
    const target = dest
      ? { ...dest, sortOrder: order }
      : {
          projectId: t.projectId,
          sectionId: t.sectionId,
          parentId: subtasksOnly ? null : t.parentId,
          // Directly below the original.
          sortOrder: subtasksOnly
            ? (ends.get(`${t.projectId}/${t.sectionId}`) ?? endOf({ projectId: t.projectId, sectionId: t.sectionId, parentId: null }))
            : nextSiblingOrder(t),
        };
    const made = duplicateOps(t, index, target, { subtasksOnly, now, userId: d.me });
    const top = made.filter((o) => o.fields.parentId === target.parentId).length;
    if (!dest && subtasksOnly) ends.set(`${t.projectId}/${t.sectionId}`, target.sortOrder + top);
    order += top;
    count += top;
    ops.push(...made);
  }
  if (!ops.length) {
    toast(subtasksOnly ? 'That task has no subtasks to copy' : 'Nothing to duplicate');
    return;
  }
  mutate(ops);
  const where = dest ? ` to ${d.project(dest.projectId)?.name ?? 'project'}` : '';
  const created = ops.map((o) => o.id);
  const roots = ops.filter((o) => !o.fields.parentId || !created.includes(o.fields.parentId as string)).map((o) => o.id);
  toast(`Copied ${count === 1 ? '1 task' : `${count} tasks`}${where}`, {
    action: { label: 'Undo', run: () => mutate(roots.map((id) => ({ op: 'del', table: 'tasks', id }))) },
  });
}

function nextSiblingOrder(t: Task): number {
  const d = data();
  const siblings = t.parentId ? d.children(t.parentId) : d.topLevel(t.projectId, t.sectionId);
  const i = siblings.findIndex((s) => s.id === t.id);
  return orderBetween(t.sortOrder, siblings[i + 1]?.sortOrder);
}

// ---- projects, sections ----------------------------------------------------

export function addProject(fields: { name: string; color?: string; view?: string }): string {
  const id = newId();
  mutate([put('projects', id, fields)]);
  return id;
}

export function updateProject(id: string, fields: Record<string, unknown>): void {
  mutate([put('projects', id, fields)]);
}

export function setMembership(projectId: string, fields: { favorite?: boolean; notifyAdded?: boolean; notifyCompleted?: boolean; mcpAccess?: 'rw' | 'ro' | 'none'; sortOrder?: number }): void {
  mutate([put('members', memberId(projectId, data().me), fields)]);
}

export function deleteProject(id: string): void {
  mutate([{ op: 'del', table: 'projects', id }]);
}

export function leaveProject(id: string): void {
  mutate([{ op: 'del', table: 'members', id: memberId(id, data().me) }]);
}

/** Copy a project: its sections and every open task with its subtasks. */
export function duplicateProject(id: string): string | null {
  const d = data();
  const p = d.project(id);
  if (!p) return null;
  const newProject = newId();
  const ops: Op[] = [put('projects', newProject, { name: `${p.name} copy`, color: p.color, view: p.view, description: p.description })];
  const sectionMap = new Map<string | null, string | null>([[null, null]]);
  for (const s of d.sections(id)) {
    const sid = newId();
    sectionMap.set(s.id, sid);
    ops.push(put('sections', sid, { projectId: newProject, name: s.name, sortOrder: s.sortOrder, hideChecks: !!s.hideChecks }));
  }
  const index = d.childrenIndex();
  const now = Date.now();
  for (const [oldSection, newSection] of sectionMap) {
    for (const t of d.topLevel(id, oldSection)) {
      if (t.completedAt) continue;
      ops.push(...duplicateOps(t, index, { projectId: newProject, sectionId: newSection, parentId: null, sortOrder: t.sortOrder }, { now, userId: d.me }));
    }
  }
  mutate(ops);
  return newProject;
}

export interface MergeResult {
  added: number;
  skipped: number;
  sections: number;
}

/**
 * Merge one project's worth of imported data into an existing project.
 * Sections are matched by name. A task is skipped when an open task with the
 * same name already sits in the same place (same section, same parent); its
 * subtasks are still merged in below the existing one. Everything else is added
 * at the end of where it belongs. Nothing already in the project is changed.
 */
export function mergeIntoProject(projectId: string, source: Changes, sourceProjectId: string): MergeResult {
  const d = data();
  const live = <T extends { deletedAt?: number | null }>(rows: T[] | undefined) => (rows ?? []).filter((r) => !r.deletedAt);
  const byOrder = (a: { sortOrder: number }, b: { sortOrder: number }) => a.sortOrder - b.sortOrder;
  const key = (s: string) => s.trim().toLowerCase();
  const ops: Op[] = [];
  const result: MergeResult = { added: 0, skipped: 0, sections: 0 };

  const sectionIds = new Map<string | null, string | null>([[null, null]]);
  const existingSections = d.sections(projectId);
  let sectionOrder = orderAfter(existingSections);
  for (const s of live(source.sections).filter((x) => x.projectId === sourceProjectId).sort(byOrder)) {
    const match = existingSections.find((x) => key(x.name) === key(s.name));
    if (match) sectionIds.set(s.id, match.id);
    else {
      const id = newId();
      ops.push(put('sections', id, { projectId, name: s.name, sortOrder: sectionOrder++, collapsed: !!s.collapsed, hideChecks: !!s.hideChecks }));
      sectionIds.set(s.id, id);
      result.sections++;
    }
  }

  const incoming = live(source.tasks).filter((t) => t.projectId === sourceProjectId && !t.completedAt);
  const notes = live(source.comments);
  const knownLabels = new Set(d.labels().map((l) => l.name));
  let labelOrder = orderAfter(d.labels());
  // `existing` is the open tasks already at the place being filled; null when that place is new.
  const place = (tasks: typeof incoming, sectionId: string | null, parentId: string | null, existing: Task[] | null) => {
    let order = existing ? orderAfter(existing) : 1;
    const kidsOf = (t: (typeof incoming)[number]) => incoming.filter((x) => x.parentId === t.id).sort(byOrder);
    // Subtasks go one level deep: deeper ones follow their own parent, as its siblings.
    const deeper = (t: (typeof incoming)[number]): typeof incoming => kidsOf(t).flatMap((k) => [k, ...deeper(k)]);
    const list = parentId ? tasks.sort(byOrder).flatMap((t) => [t, ...deeper(t)]) : tasks.sort(byOrder);
    for (const t of list) {
      const match = existing?.find((x) => key(x.title) === key(t.title));
      if (match) {
        result.skipped++;
        if (!parentId) place(kidsOf(t), sectionId, match.id, d.children(match.id).filter((x) => !x.completedAt));
        continue;
      }
      const id = newId();
      ops.push(put('tasks', id, {
        projectId, sectionId, parentId, title: t.title, description: t.description ?? '', priority: t.priority ?? 4,
        labels: t.labels ?? [], dueDate: t.dueDate ?? null, dueTime: t.dueTime ?? null, recurrence: t.recurrence ?? null,
        deadline: t.deadline ?? null, durationMin: t.durationMin ?? null, collapsed: !!t.collapsed, sortOrder: order++,
      }));
      for (const name of t.labels ?? []) {
        if (knownLabels.has(name)) continue;
        knownLabels.add(name);
        ops.push(put('labels', newId(), { name, sortOrder: labelOrder++ }));
      }
      for (const c of notes.filter((x) => x.taskId === t.id)) ops.push(put('comments', newId(), { taskId: id, content: c.content, attachment: null }));
      result.added++;
      if (!parentId) place(kidsOf(t), sectionId, id, null);
    }
  };
  for (const [from, to] of sectionIds) {
    const isNew = to !== null && !existingSections.some((x) => x.id === to);
    place(
      incoming.filter((t) => !t.parentId && (t.sectionId ?? null) === from),
      to,
      null,
      isNew ? null : d.topLevel(projectId, to).filter((x) => !x.completedAt),
    );
  }
  if (ops.length) mutate(ops);
  return result;
}

export function addSection(projectId: string, name: string, sortOrder?: number): string {
  const id = newId();
  mutate([put('sections', id, { projectId, name, sortOrder: sortOrder ?? orderAfter(data().sections(projectId)) })]);
  return id;
}

export function updateSection(id: string, fields: Record<string, unknown>): void {
  mutate([put('sections', id, fields)]);
}

/** Put a section at index `at` among the project's others (`others`, in order, without it). */
export function placeSection(id: string, others: { id: string; sortOrder: number }[], at: number): void {
  mutate([...placeOrders(others, id, at)].map(([row, sortOrder]) => put('sections', row, { sortOrder })));
}

/** Put a project at index `at` among the others in the menu (`others`, in order, without it). */
export function placeProject(id: string, others: { id: string; sortOrder: number }[], at: number): void {
  mutate([...placeOrders(others, id, at)].map(([row, sortOrder]) => put('members', memberId(row, data().me), { sortOrder })));
}

export function deleteSection(id: string): void {
  mutate([{ op: 'del', table: 'sections', id }]);
}

// ---- labels, filters, comments, reminders, settings ------------------------------

export function saveLabel(id: string | null, fields: Record<string, unknown>): string {
  const lid = id ?? newId();
  mutate([put('labels', lid, id ? fields : { sortOrder: orderAfter(data().labels()), ...fields })]);
  return lid;
}
export function deleteLabel(id: string): void {
  mutate([{ op: 'del', table: 'labels', id }]);
}

/** Put a label or filter at index `at` among the others (`others`, in order, without it). */
export function placeOwned(table: 'labels' | 'filters', id: string, others: { id: string; sortOrder: number }[], at: number): void {
  mutate([...placeOrders(others, id, at)].map(([row, sortOrder]) => put(table, row, { sortOrder })));
}

export function saveFilter(id: string | null, fields: Record<string, unknown>): string {
  const fid = id ?? newId();
  mutate([put('filters', fid, id ? fields : { sortOrder: orderAfter(data().filters()), ...fields })]);
  return fid;
}
export function deleteFilter(id: string): void {
  mutate([{ op: 'del', table: 'filters', id }]);
}

export function addComment(target: { taskId?: string; projectId?: string }, content: string, attachment: unknown = null): void {
  mutate([put('comments', newId(), { ...target, content, attachment })]);
}
export function editComment(id: string, content: string): void {
  mutate([put('comments', id, { content })]);
}

export function deleteComment(id: string): void {
  mutate([{ op: 'del', table: 'comments', id }]);
}

export function addReminder(taskId: string, r: { kind: 'at' | 'before'; at?: string | null; minutesBefore?: number | null }): void {
  mutate([put('reminders', newId(), { taskId, kind: r.kind, at: r.at ?? null, minutesBefore: r.minutesBefore ?? null })]);
}
export function deleteReminder(id: string): void {
  mutate([{ op: 'del', table: 'reminders', id }]);
}

/** Settings merge key by key on the server (and `notify` one level deeper), so send only what changed. */
export function saveSettings(patch: Record<string, unknown>): void {
  mutate([put('settings', data().me, { data: patch })]);
}
