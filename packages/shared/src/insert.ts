// Where a dragged task (or a new one) lands in a project's list: the same
// rules as the Android app's logic/Insert.kt. Pure: a screen turns its lines
// into InsertRows and a pointer position into a boundary between two of them.

export type InsertRowKind = 'task' | 'section' | 'add';

export interface InsertRow {
  kind: InsertRowKind;
  /** The task's or the section's id; null for a section's "Add task" line. */
  id?: string | null;
  /** 0 for a top-level task, 1 for its subtasks, and so on. */
  depth?: number;
  /** The section a task or an "Add task" line belongs to. */
  sectionId?: string | null;
  /** A section header whose tasks are folded away. */
  collapsed?: boolean;
}

export type InsertTarget =
  | { kind: 'task'; sectionId: string | null; parentId: string | null; depth: number; afterId: string | null; beforeId: string | null; asSubtask: boolean }
  | { kind: 'section'; afterId: string | null; beforeId: string | null };

/**
 * The target for a guide between `rows[boundary - 1]` and `rows[boundary]`.
 * `depthShift` is how many levels the pointer has moved right (positive) or
 * left of the row above; the depth is kept between the shallowest the position
 * allows and one level under the row above. `pastEnd` means the pointer is in
 * the empty space under the last row. Below a section's "Add task" line,
 * below a folded section and past the end, the target is a new section.
 */
export function insertTarget(rows: InsertRow[], boundary: number, depthShift = 0, pastEnd = false): InsertTarget {
  const b = Math.max(0, Math.min(rows.length, boundary));
  const above = rows[b - 1];
  const below = rows[b];
  const sectionId = (r?: InsertRow) => (r?.kind === 'section' ? (r.id ?? null) : null);
  const taskId = (r: InsertRow | undefined, depth: number, section: string | null) =>
    r?.kind === 'task' && (r.depth ?? 0) === depth && (r.sectionId ?? null) === section ? (r.id ?? null) : null;
  const task = (s: string | null, parentId: string | null, depth: number, afterId: string | null, beforeId: string | null, asSubtask: boolean): InsertTarget =>
    ({ kind: 'task', sectionId: s, parentId, depth, afterId, beforeId, asSubtask });

  if (!above) return task(null, null, 0, null, taskId(below, 0, null), false);
  if (above.kind === 'add') return { kind: 'section', afterId: above.sectionId ?? null, beforeId: sectionId(below) };
  if (above.kind === 'section') {
    return above.collapsed
      ? { kind: 'section', afterId: above.id ?? null, beforeId: sectionId(below) }
      : task(above.id ?? null, null, 0, null, taskId(below, 0, above.id ?? null), false);
  }
  if (!below && pastEnd) {
    const last = [...rows].reverse().find((r) => r.kind === 'section');
    return { kind: 'section', afterId: last?.id ?? null, beforeId: null };
  }
  const aboveDepth = above.depth ?? 0;
  const min = below?.kind === 'task' ? (below.depth ?? 0) : 0;
  const depth = Math.max(Math.min(min, aboveDepth + 1), Math.min(aboveDepth + 1, aboveDepth + depthShift));
  // Walking up from the guide: the first row at the new depth is the previous sibling, the first shallower one the parent.
  let afterId: string | null = null;
  let parentId: string | null = null;
  for (let i = b - 1; i >= 0; i--) {
    const r = rows[i]!;
    if (r.kind !== 'task') break;
    const rd = r.depth ?? 0;
    if (rd === depth && afterId === null) afterId = r.id ?? null;
    if (rd < depth) {
      parentId = r.id ?? null;
      break;
    }
  }
  let beforeId: string | null = null;
  for (let i = b; i < rows.length; i++) {
    const r = rows[i]!;
    const rd = r.depth ?? 0;
    if (r.kind !== 'task' || rd < depth) break;
    if (rd === depth) {
      beforeId = r.id ?? null;
      break;
    }
  }
  return task(above.sectionId ?? null, parentId, depth, afterId, beforeId, depth === aboveDepth + 1);
}
