// Working with the task tree: finding subtasks, and building the ops for
// "Duplicate to…". The duplicate is made of ordinary put ops with fresh ids,
// so it works offline and syncs like any other edit.

import type { PutOp, Task } from './model';
import { newId } from './model';

export function isLive(t: { deletedAt?: number | null }): boolean {
  return !t.deletedAt;
}

/** Map from parent id to its live children, sorted. */
export function childrenIndex(tasks: Iterable<Task>): Map<string, Task[]> {
  const idx = new Map<string, Task[]>();
  for (const t of tasks) {
    if (!isLive(t) || !t.parentId) continue;
    let list = idx.get(t.parentId);
    if (!list) idx.set(t.parentId, (list = []));
    list.push(t);
  }
  for (const list of idx.values()) list.sort(bySortOrder);
  return idx;
}

export function bySortOrder(a: { sortOrder: number; createdAt?: number; id: string }, b: typeof a): number {
  return a.sortOrder - b.sortOrder || (a.createdAt ?? 0) - (b.createdAt ?? 0) || (a.id < b.id ? -1 : 1);
}

/** All live descendants of a task, parents before children. */
export function descendants(rootId: string, index: Map<string, Task[]>): Task[] {
  const out: Task[] = [];
  const walk = (id: string) => {
    for (const c of index.get(id) ?? []) {
      out.push(c);
      walk(c.id);
    }
  };
  walk(rootId);
  return out;
}

export interface DuplicateTarget {
  projectId: string;
  sectionId: string | null;
  parentId: string | null;
  /** sortOrder for the first copied top-level task; later ones count up from it. */
  sortOrder: number;
}

export interface DuplicateOptions {
  /** Copy only the root's subtasks, as top-level tasks at the target. */
  subtasksOnly?: boolean;
  now: number;
  userId: string;
  /** Override id generation (tests). */
  makeId?: () => string;
}

/**
 * Ops that deep-copy `root` and everything under it to `target`.
 * Copies are uncompleted; an assignee is kept only inside the same project.
 */
export function duplicateOps(
  root: Task,
  index: Map<string, Task[]>,
  target: DuplicateTarget,
  opts: DuplicateOptions,
): PutOp[] {
  const makeId = opts.makeId ?? newId;
  const ops: PutOp[] = [];
  let topOrder = target.sortOrder;

  const copy = (src: Task, parentId: string | null, top: boolean) => {
    const id = makeId();
    ops.push({
      op: 'put',
      table: 'tasks',
      id,
      fields: {
        projectId: target.projectId,
        sectionId: target.sectionId,
        parentId,
        title: src.title,
        description: src.description,
        priority: src.priority,
        labels: [...src.labels],
        dueDate: src.dueDate,
        dueTime: src.dueTime,
        recurrence: src.recurrence,
        deadline: src.deadline,
        durationMin: src.durationMin,
        assigneeId: src.projectId === target.projectId ? src.assigneeId : null,
        sortOrder: top ? topOrder++ : src.sortOrder,
        collapsed: src.collapsed,
        completedAt: null,
        completedBy: null,
        createdAt: opts.now,
      },
    });
    for (const child of index.get(src.id) ?? []) copy(child, id, false);
  };

  if (opts.subtasksOnly) {
    for (const child of index.get(root.id) ?? []) copy(child, target.parentId, true);
  } else {
    copy(root, target.parentId, true);
  }
  return ops;
}

/** A sortOrder that places a row after everything in `siblings`. */
export function orderAfter(siblings: Iterable<{ sortOrder: number }>): number {
  let max = 0;
  for (const s of siblings) if (s.sortOrder > max) max = s.sortOrder;
  return Math.floor(max) + 1;
}

/** A sortOrder between two neighbors (either may be missing). */
export function orderBetween(before: number | undefined, after: number | undefined): number {
  if (before === undefined && after === undefined) return 1;
  if (before === undefined) return after! - 1;
  if (after === undefined) return before + 1;
  return (before + after) / 2;
}

/**
 * The new sortOrders, by id, when `movedId` goes to index `at` among `others`
 * (its siblings without it, in the order shown). Usually just its own. Where
 * the neighbors share a sortOrder, as after two devices added a row while
 * offline, nothing fits between them, so all are numbered afresh. The Android
 * app does the same.
 */
export function placeOrders(others: readonly { id: string; sortOrder: number }[], movedId: string, at: number): Map<string, number> {
  const before = others[at - 1]?.sortOrder;
  const after = others[at]?.sortOrder;
  const order = orderBetween(before, after);
  if ((before === undefined || before < order) && (after === undefined || order < after)) return new Map([[movedId, order]]);
  const out = new Map<string, number>();
  const ids = others.map((o) => o.id);
  ids.splice(at, 0, movedId);
  const old = new Map(others.map((o) => [o.id, o.sortOrder]));
  ids.forEach((id, i) => { if (old.get(id) !== i + 1) out.set(id, i + 1); });
  return out;
}
