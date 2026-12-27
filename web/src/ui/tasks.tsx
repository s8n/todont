// Task rows and lists: the row itself, nested subtasks, drag and drop, the
// per-task menu and multi-selection.

import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import {
  closestCenter,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  ArrowRightLeft, CalendarDays, Check, CheckSquare, ChevronDown, ChevronRight, Copy, CopyPlus, CornerDownRight, Flag, GripVertical, Hash, Link2, ListPlus, ListTree,
  MessageSquare, MoreHorizontal, Pencil, Plus, Repeat, Target, Trash2,
} from 'lucide-react';
import { addDays, dropAllowed, formatDue, insertTarget, maxDropDepth, startOfWeek, type InsertRow, type InsertTarget, type Task } from '@todont/shared';
import { data, useData } from '../session';
import { completeTasks, deleteTasks, duplicateTasks, moveTasks, placeTask, uncompleteTask, updateTask, updateTasks, type Place } from '../actions';
import { openTask, useLocation } from '../router';
import { InlineText } from './markdown';
import { Avatar } from './Avatar';
import { TaskEditor } from './TaskEditor';
import { openMenu, type MenuItem } from './overlay';
import { dueOf, openDatePicker, pickDestination, pickParent, priorityItems, tint } from './pickers';
import { toast } from './toasts';
import { isDragging as dragActive, useDragSensors, watchDrag, type DragWatch } from './drag';

// ---- selection -----------------------------------------------------------------

let selected: ReadonlySet<string> = new Set();
const selListeners = new Set<() => void>();
function setSelected(next: Set<string>): void {
  selected = next;
  selListeners.forEach((fn) => fn());
}
export function toggleSelected(id: string): void {
  const next = new Set(selected);
  if (!next.delete(id)) next.add(id);
  setSelected(next);
}
export function clearSelection(): void {
  if (selected.size) setSelected(new Set());
}
export function useSelection(): ReadonlySet<string> {
  return useSyncExternalStore(
    (fn) => {
      selListeners.add(fn);
      return () => selListeners.delete(fn);
    },
    () => selected,
  );
}

// ---- the menu --------------------------------------------------------------------

/** Both resolve to whether a place was chosen. */
export async function duplicateTo(ids: string[], subtasksOnly = false): Promise<boolean> {
  const dest = await pickDestination(subtasksOnly ? 'Copy subtasks to' : 'Duplicate to');
  if (dest) duplicateTasks(ids, dest, subtasksOnly);
  return !!dest;
}
export async function moveTo(ids: string[]): Promise<boolean> {
  const dest = await pickDestination('Move to');
  if (dest) moveTasks(ids, dest);
  return !!dest;
}

export function dateItems(onPick: (date: string | null) => void): MenuItem[] {
  const today = data().today;
  return [
    { label: 'Today', onSelect: () => onPick(today) },
    { label: 'Tomorrow', onSelect: () => onPick(addDays(today, 1)) },
    { label: 'Next week', onSelect: () => onPick(addDays(startOfWeek(today), 7)) },
    { label: 'No date', onSelect: () => onPick(null) },
  ];
}

export function taskMenu(task: Task, anchor: Element, handlers: { edit?: () => void; addSubtask?: () => void; toggle?: () => void; select?: () => void }): MenuItem[] {
  const hasSubtasks = data().children(task.id).length > 0;
  return [
    ...(handlers.toggle ? [{ label: task.completedAt ? 'Mark as not done' : 'Complete', icon: <Check size={16} />, onSelect: handlers.toggle }] : []),
    ...(handlers.edit ? [{ label: 'Edit', icon: <Pencil size={16} />, hint: 'E', onSelect: handlers.edit }] : []),
    ...(handlers.addSubtask ? [{ label: 'Add subtask', icon: <ListPlus size={16} />, onSelect: handlers.addSubtask }] : []),
    ...(handlers.select ? [{ label: 'Select', icon: <CheckSquare size={16} />, hint: 'X', onSelect: handlers.select }] : []),
    'separator',
    {
      label: 'Date',
      icon: <CalendarDays size={16} />,
      submenu: [
        ...dateItems((date) => updateTask(task.id, date ? { dueDate: date } : { dueDate: null, dueTime: null, recurrence: null })),
        'separator',
        { label: 'Choose a date…', onSelect: () => openDatePicker(anchor, dueOf(task), (v) => updateTask(task.id, v)) },
      ],
    },
    { label: 'Priority', icon: <Flag size={16} />, submenu: priorityItems(task.priority, (p) => updateTask(task.id, { priority: p })) },
    'separator',
    { label: 'Move to…', icon: <ArrowRightLeft size={16} />, hint: 'M', onSelect: () => void moveTo([task.id]) },
    // Subtasks go one level deep, so a task with its own can't become one.
    ...(hasSubtasks && !task.parentId ? [] : [{ label: task.parentId ? 'Parent task…' : 'Make subtask…', icon: <CornerDownRight size={16} />, onSelect: () => pickParent(task) }]),
    { label: 'Duplicate', icon: <Copy size={16} />, onSelect: () => duplicateTasks([task.id], null) },
    { label: 'Duplicate to…', icon: <CopyPlus size={16} />, hint: 'D', onSelect: () => void duplicateTo([task.id]) },
    ...(hasSubtasks ? [{ label: 'Copy subtasks to…', icon: <ListTree size={16} />, onSelect: () => void duplicateTo([task.id], true) }] : []),
    'separator',
    {
      label: 'Copy link to task',
      icon: <Link2 size={16} />,
      onSelect: () => {
        void navigator.clipboard?.writeText(`${location.origin}/project/${task.projectId}?task=${task.id}`);
        toast('Link copied');
      },
    },
    { label: 'Delete', icon: <Trash2 size={16} />, danger: true, onSelect: () => void deleteTasks([task.id]) },
  ];
}

// ---- drag and drop -----------------------------------------------------------------

const DndOn = createContext(false);

interface DropData {
  place: Place;
  /** Set on the catch-all drop zone at the end of a container. */
  end?: boolean;
}

function wouldLoop(taskId: string, dest: Place): boolean {
  const d = data();
  for (let p = d.task(dest.parentId), i = 0; p && i < 50; p = d.task(p.parentId), i++) if (p.id === taskId) return true;
  return dest.parentId === taskId;
}

function siblingsAt(place: Place): Task[] {
  const d = data();
  return (place.parentId ? d.children(place.parentId) : d.topLevel(place.projectId, place.sectionId)).filter((t) => !t.completedAt);
}

/** In a project's list layout a drag shows a guide line instead of shuffling the rows. */
const DndGuide = createContext(false);

/** Sideways travel per level when dragging; the Android app uses the same. */
const LEVEL_STEP = 21;
/** How far past the middle of a neighbor the pointer must go before the guide changes gap. */
const HYSTERESIS = 14;

interface GuideRow {
  el: HTMLElement;
  row: InsertRow;
}
interface GuideState {
  rows: GuideRow[];
  /** The gap the guide is in; -1 before the pointer has moved. */
  boundary: number;
  /** The dragged task's own gap, and its depth against the row above: where the arrow keys start from. */
  home: { boundary: number; shift: number };
  anchorX: number;
  target: InsertTarget | null;
  /** The dragged task, for where subtasks may go (one level deep). */
  moving: { parentId: string | null; hasSubtasks: boolean; maxDepth: number };
}

function readRows(area: HTMLElement, draggedId: string): GuideRow[] {
  // The dragged task's own subtasks move with it, so they are not places to drop it.
  const draggedLi = area.querySelector(`[data-task="${CSS_escape(draggedId)}"]`)?.closest('.task-li');
  return [...area.querySelectorAll<HTMLElement>('[data-drag-row]')]
    .filter((el) => !draggedLi || !draggedLi.contains(el))
    .map((el) => {
      const kind = el.dataset.dragRow as InsertRow['kind'];
      return {
        el,
        row: { kind, id: el.dataset.id ?? null, depth: +(el.dataset.depth ?? 0), sectionId: el.dataset.section || null, collapsed: el.dataset.collapsed === 'true' },
      };
    });
}
function CSS_escape(s: string): string {
  return window.CSS?.escape ? window.CSS.escape(s) : s.replace(/["\\]/g, '\\$&');
}

/**
 * On the board the column under the pointer comes first, then the closest
 * place in it. By distance alone, a card held low over a short column is
 * closer to the cards of the longer one beside it.
 */
const closestInColumn: CollisionDetection = (args) => {
  const x = args.pointerCoordinates?.x;
  let best: Element | null = null;
  let nearest = Infinity;
  if (x !== undefined) {
    for (const c of args.droppableContainers) {
      const col = c.node.current?.closest('.column');
      if (!col || col === best) continue;
      const box = col.getBoundingClientRect();
      const away = Math.max(box.left - x, x - box.right, 0);
      if (away < nearest) { nearest = away; best = col; }
    }
  }
  if (!best) return closestCenter(args);
  return closestCenter({ ...args, droppableContainers: args.droppableContainers.filter((c) => best.contains(c.node.current)) });
};

/** How close to the board's side a dragged card brings in the next column. */
const PAGE_EDGE = 56;
/** How long it must stay there first, and how long until yet another column comes in. */
const PAGE_DELAY = 350;
const PAGE_COOLDOWN = 1100;

/**
 * While a card is dragged, moves the board one column at a time when the
 * pointer rests at its side. The drag library's own scrolling speeds past
 * columns and works against their snapping, so it is off for the board.
 */
function pageBoard(board: HTMLElement, pointer: DragWatch): () => void {
  // A side only counts once the pointer has been away from it, so picking up a card there moves nothing.
  let leftArmed = false;
  let rightArmed = false;
  let dir = 0;
  let due = 0;
  const tick = () => {
    const x = pointer.point()?.x;
    if (x === undefined) return;
    const box = board.getBoundingClientRect();
    if (x >= box.left + PAGE_EDGE) leftArmed = true;
    if (x <= box.right - PAGE_EDGE) rightArmed = true;
    const room = board.scrollWidth - board.clientWidth;
    const next = leftArmed && x < box.left + PAGE_EDGE && board.scrollLeft > 1 ? -1
      : rightArmed && x > box.right - PAGE_EDGE && board.scrollLeft < room - 1 ? 1 : 0;
    const now = performance.now();
    if (next !== dir) { dir = next; due = now + PAGE_DELAY; }
    if (!dir || now < due) return;
    due = now + PAGE_COOLDOWN;
    const cols = board.querySelectorAll<HTMLElement>('.column');
    const step = cols.length > 1 ? cols[1]!.offsetLeft - cols[0]!.offsetLeft : board.clientWidth;
    // From the end of the board, which may be partway through a column, back to the start of that column.
    const at = board.scrollLeft / step;
    const to = dir > 0 ? Math.floor(at + 0.05) + 1 : Math.ceil(at - 0.05) - 1;
    const still = document.documentElement.dataset.motion === 'off' || matchMedia('(prefers-reduced-motion: reduce)').matches;
    board.scrollTo({ left: Math.max(0, to * step), behavior: still ? 'auto' : 'smooth' });
  };
  const timer = setInterval(tick, 50);
  return () => clearInterval(timer);
}

/** Wrap lists or columns whose tasks can be dragged between each other. */
export function DndArea({ children, guide = false }: { children: ReactNode; guide?: boolean }) {
  const [dragging, setDragging] = useState<string | null>(null);
  const areaRef = useRef<HTMLDivElement>(null);
  const g = useRef<GuideState | null>(null);
  const pointer = useRef<DragWatch | null>(null);
  const stopPaging = useRef<(() => void) | null>(null);
  const endWatch = () => {
    stopPaging.current?.();
    pointer.current?.stop();
    stopPaging.current = pointer.current = null;
  };
  useEffect(() => endWatch, []);
  const [line, setLine] = useState<{ top: number; left: number; subtask: boolean } | null>(null);

  const startGuide = (e: DragStartEvent) => {
    if (!guide || !areaRef.current) return;
    const id = String(e.active.id);
    const d = data();
    const task = d.task(id);
    let depth = 0;
    for (let q = d.task(task?.parentId); q && depth < 50; q = d.task(q.parentId)) depth++;
    const hasSubtasks = d.children(id).length > 0;
    const moving = { parentId: task?.parentId ?? null, hasSubtasks, maxDepth: maxDropDepth(depth, hasSubtasks) };
    const rows = readRows(areaRef.current, id);
    const own = areaRef.current.querySelector(`[data-task="${CSS_escape(id)}"]`);
    const above = own ? rows.filter((r) => own.compareDocumentPosition(r.el) & Node.DOCUMENT_POSITION_PRECEDING).length : 0;
    const home = { boundary: above, shift: depth - (rows[above - 1]?.row.depth ?? 0) };
    g.current = { rows, home, boundary: -1, anchorX: pointer.current?.point()?.x ?? 0, target: null, moving };
  };
  const moveGuide = () => {
    const st = g.current;
    // Not the drag library's distance moved: that counts what the list has scrolled since, and the rows below are measured where they are now.
    const at = pointer.current?.point();
    // The keyboard has no pointer; see stepGuide.
    if (!guide || !st || !at) return;
    const { x, y } = at;
    const rects = st.rows.map((r) => r.el.getBoundingClientRect());
    // Hysteresis: the guide leaves its gap only once the pointer is well past the middle of the neighboring row.
    let boundary = rects.length;
    for (let i = 0; i < rects.length; i++) {
      const mid = rects[i]!.top + rects[i]!.height / 2;
      const threshold = st.boundary < 0 ? mid : i < st.boundary ? mid - HYSTERESIS : mid + HYSTERESIS;
      if (y < threshold) { boundary = i; break; }
    }
    if (boundary !== st.boundary) { st.boundary = boundary; st.anchorX = x; }
    const shift = Math.trunc((x - st.anchorX) / LEVEL_STEP);
    const target = insertTarget(st.rows.map((r) => r.row), boundary, shift, false, st.moving.maxDepth);
    // Movement beyond what the place allows is forgotten, so a small move back takes effect at once.
    const above = st.rows[boundary - 1]?.row;
    if (target.kind === 'task' && above?.kind === 'task') {
      const allowed = target.depth - (above.depth ?? 0);
      if (allowed !== shift) st.anchorX = x - allowed * LEVEL_STEP;
    }
    showGuide(target);
  };
  /** Take `target` as where the task would land, and draw the line there. */
  const showGuide = (target: InsertTarget) => {
    const st = g.current;
    const area = areaRef.current;
    if (!st || !area) return;
    const { boundary } = st;
    const rects = st.rows.map((r) => r.el.getBoundingClientRect());
    // Subtasks go one level deep: where the task may not go, no line is shown and a drop does nothing.
    st.target = target.kind === 'task' && dropAllowed(target, st.moving) ? target : null;
    if (!st.target || st.target.kind !== 'task') return setLine(null);
    const box = area.getBoundingClientRect();
    const top = (boundary < rects.length ? rects[boundary]!.top : rects[rects.length - 1]?.bottom ?? box.top) - box.top;
    // The line starts where a checkbox of that depth starts, or the title in a section without checkboxes.
    const depth = st.target.depth;
    // A task open in its editor has no checkbox to measure.
    const checks = st.rows.flatMap((r) => {
      const check = r.row.kind === 'task' ? r.el.querySelector('.check, .task-body') : null;
      return check ? [{ d: r.row.depth ?? 0, x: check.getBoundingClientRect().left }] : [];
    });
    const at0 = checks.find((c) => c.d === 0)?.x ?? checks[0]?.x ?? box.left;
    const at1 = checks.find((c) => c.d === 1)?.x;
    const indent = at1 !== undefined ? at1 - at0 : 27;
    setLine({ top, left: (checks.find((c) => c.d === depth)?.x ?? at0 + depth * indent) - box.left, subtask: st.target.asSubtask });
  };
  /** The arrow keys: up and down go to the next place the task may be put, left and right change its depth there. */
  const stepGuide = (code: string) => {
    const st = g.current;
    if (!st) return;
    const rows = st.rows.map((r) => r.row);
    const from = st.boundary < 0 ? st.home.boundary : st.boundary;
    const aim = (boundary: number, shift: number) => {
      const target = insertTarget(rows, boundary, shift, false, st.moving.maxDepth);
      if (target.kind !== 'task' || !dropAllowed(target, st.moving)) return false;
      st.boundary = boundary;
      showGuide(target);
      return true;
    };
    if (code === 'ArrowLeft' || code === 'ArrowRight') {
      const depth = st.target?.kind === 'task' ? st.target.depth - (rows[from - 1]?.depth ?? 0) : st.home.shift;
      aim(from, depth + (code === 'ArrowRight' ? 1 : -1));
    } else if (code === 'ArrowUp' || code === 'ArrowDown') {
      const by = code === 'ArrowDown' ? 1 : -1;
      for (let b = from + by; b >= 0 && b <= rows.length; b += by) if (aim(b, 0)) break;
    } else return;
    (st.rows[st.boundary] ?? st.rows[st.boundary - 1])?.el.scrollIntoView({ block: 'nearest' });
  };
  const endGuide = (id: string) => {
    const t = g.current?.target;
    g.current = null;
    setLine(null);
    if (!t || t.kind !== 'task') return;
    const d = data();
    const task = d.task(id);
    if (!task) return;
    const place: Place = { projectId: task.projectId, sectionId: t.sectionId, parentId: t.parentId };
    if (wouldLoop(id, place)) return;
    let after = d.task(t.afterId);
    let before = d.task(t.beforeId);
    // Completed rows are listed after the open ones by when they were done, so
    // their order says nothing about where an open task goes; and a collapsed
    // parent hides its children. Either way the task goes after the open ones.
    if (after?.completedAt || before?.completedAt || (!after && !before)) {
      const sibs = siblingsAt(place).filter((s) => s.id !== id);
      after = sibs[sibs.length - 1];
      before = undefined;
    }
    placeTask(id, place, after, before);
  };
  const sensors = useSensors(
    ...useDragSensors(),
    useSensor(KeyboardSensor, {
      coordinateGetter: (event, args) => {
        if (!guide) return sortableKeyboardCoordinates(event, args);
        if (event.code.startsWith('Arrow')) event.preventDefault();
        stepGuide(event.code);
        return undefined;
      },
    }),
  );
  const onDragEnd = (e: DragEndEvent) => {
    setDragging(null);
    endWatch();
    if (guide) return endGuide(String(e.active.id));
    const { active, over } = e;
    if (!over || active.id === over.id) return;
    const id = String(active.id);
    const drop = over.data.current as DropData | undefined;
    const from = active.data.current as DropData | undefined;
    if (!drop || wouldLoop(id, drop.place)) return;
    const moving = data().task(id);
    const parent = data().task(drop.place.parentId);
    // Subtasks go one level deep.
    if (parent && parent.id !== moving?.parentId && (parent.parentId || data().children(id).length)) return;
    const sibs = siblingsAt(drop.place);
    if (drop.end) {
      const rest = sibs.filter((t) => t.id !== id);
      placeTask(id, drop.place, rest[rest.length - 1], undefined);
      return;
    }
    const overIndex = sibs.findIndex((t) => t.id === over.id);
    const fromIndex = sibs.findIndex((t) => t.id === id);
    const same = !!from && fromIndex >= 0;
    // Within one list a task dragged downwards lands after the row it was dropped on.
    const after = same && fromIndex < overIndex;
    const rest = sibs.filter((t) => t.id !== id);
    const at = rest.findIndex((t) => t.id === over.id) + (after ? 1 : 0);
    placeTask(id, drop.place, rest[at - 1], rest[at]);
  };
  const task = dragging ? data().task(dragging) : undefined;
  return (
    <DndOn.Provider value={true}>
      <DndGuide.Provider value={guide}>
      <DndContext
        sensors={sensors}
        collisionDetection={closestInColumn}
        autoScroll={false}
        onDragStart={(e) => {
          setDragging(String(e.active.id));
          endWatch();
          pointer.current = watchDrag(e.activatorEvent, areaRef.current?.querySelector('.board') ?? areaRef.current);
          startGuide(e);
          const board = areaRef.current?.querySelector<HTMLElement>('.board');
          if (board) stopPaging.current = pageBoard(board, pointer.current);
        }}
        onDragMove={moveGuide}
        onDragCancel={() => { setDragging(null); endWatch(); g.current = null; setLine(null); }}
        onDragEnd={onDragEnd}
      >
        <div className="dnd-area" ref={areaRef}>
          {children}
          {line && <div className={`drop-guide${line.subtask ? ' is-subtask' : ''}`} style={{ top: line.top, left: line.left }} />}
        </div>
        <DragOverlay dropAnimation={null}>
          {task && (
            <div className="task-ghost">
              <span className={`check p${task.priority}`} />
              <span><InlineText text={task.title} /></span>
            </div>
          )}
        </DragOverlay>
      </DndContext>
      </DndGuide.Provider>
    </DndOn.Provider>
  );
}

/** A drop zone that takes a task to the end of a container (and makes empty ones droppable). */
export function DropEnd({ place, id, children, className }: { place: Place; id: string; children?: ReactNode; className?: string }) {
  const on = useContext(DndOn);
  const { setNodeRef, isOver } = useDroppable({ id: `end:${id}`, data: { place, end: true } satisfies DropData, disabled: !on });
  return (
    <div ref={setNodeRef} className={`${className ?? 'drop-end'}${isOver ? ' is-over' : ''}`}>
      {children}
    </div>
  );
}

// ---- rows ------------------------------------------------------------------------------

export interface ListOptions {
  /** Show which project a task is in (views that mix projects). */
  showProject?: boolean;
  /** Also list completed tasks, struck through. */
  showCompleted?: boolean;
  /** Tasks can be reordered by dragging. */
  sortable?: boolean;
  /** Do not nest subtasks under the row (flat result lists). */
  flat?: boolean;
  /** Render as a board card. */
  card?: boolean;
  /** Leave out the checkbox. The priority it is colored by is written under the title instead. */
  hideChecks?: boolean;
}

/**
 * The tick, drawn for this box rather than taken from the icon set: its corner
 * sits a little right of center and its arms are balanced, so it reads as
 * centered (the stock check leans on its short left arm).
 */
function Tick() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2.7 6.4 5.1 8.7 9.5 3.9" />
    </svg>
  );
}

export function Checkbox({ task, onToggle }: { task: Task; onToggle: () => void }) {
  return (
    <button
      type="button"
      className={`check p${task.priority}${task.completedAt ? ' is-done' : ''}`}
      role="checkbox"
      aria-checked={!!task.completedAt}
      aria-label={task.completedAt ? 'Mark as not done' : 'Complete task'}
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
    >
      <Tick />
    </button>
  );
}

export function DueChip({ task }: { task: Task }) {
  const d = useData();
  if (!task.dueDate) return null;
  const overdue = task.dueDate < d.today && !task.completedAt;
  return (
    <span className={`meta due${overdue ? ' is-overdue' : task.dueDate === d.today ? ' is-today' : ''}`}>
      <CalendarDays size={12} />
      {formatDue(task.dueDate, d.today, task.dueTime)}
      {task.recurrence && <Repeat size={11} aria-label={`Repeats ${task.recurrence.text}`} />}
    </span>
  );
}

function TaskMeta({ task, opts }: { task: Task; opts: ListOptions }) {
  const d = useData();
  const subs = d.children(task.id);
  const comments = d.taskComments(task.id).length;
  const project = opts.showProject ? d.project(task.projectId) : undefined;
  const section = opts.showProject ? d.section(task.sectionId) : undefined;
  const assignee = d.user(task.assigneeId);
  const priority = opts.hideChecks && task.priority < 4 ? task.priority : null;
  const has = priority || subs.length || task.dueDate || task.deadline || task.labels.length || comments || project || assignee;
  if (!has) return null;
  return (
    <div className="task-meta">
      {priority && (
        <span className="meta" style={{ color: `var(--p${priority})` }} title={`Priority ${priority}`}>
          <Flag size={12} />P{priority}
        </span>
      )}
      {subs.length > 0 && (
        <span className="meta">
          <ListTree size={12} />
          {subs.filter((s) => s.completedAt).length}/{subs.length}
        </span>
      )}
      <DueChip task={task} />
      {task.deadline && (
        <span className={`meta${task.deadline < d.today && !task.completedAt ? ' is-overdue' : ''}`} title="Deadline">
          <Target size={12} />
          {formatDue(task.deadline, d.today)}
        </span>
      )}
      {task.labels.map((l) => (
        <span key={l} {...tint(d.labelColor(l), 'meta label')}>{l}</span>
      ))}
      {comments > 0 && (
        <span className="meta">
          <MessageSquare size={12} />
          {comments}
        </span>
      )}
      {assignee && <Avatar userId={assignee.id} className="meta avatar" title={`Assigned to ${assignee.name}`} />}
      {project && (
        <span className="meta project">
          {project.name}
          {section ? ` / ${section.name}` : ''}
          <Hash size={11} {...tint(project.color)} />
        </span>
      )}
    </div>
  );
}

export function TaskItem({ task, opts, depth = 0 }: { task: Task; opts: ListOptions; depth?: number }) {
  const d = useData();
  const sel = useSelection();
  const sortable = useContext(DndOn) && !!opts.sortable;
  // A completed task stays put, but tasks can still be dropped around and under it.
  const dnd = sortable && !task.completedAt;
  const guide = useContext(DndGuide);
  const place: Place = { projectId: task.projectId, sectionId: task.sectionId, parentId: task.parentId };
  const { attributes, listeners, setNodeRef, transform, transition, isDragging, isOver, activeIndex } = useSortable({
    id: task.id,
    data: { place } satisfies DropData,
    disabled: !dnd,
  });
  // Within a list the rows make room for the dragged one; one from another column goes above this card, which a line shows.
  const dropsAbove = isOver && activeIndex < 0 && !guide;
  const [editing, setEditing] = useState(false);
  const [addingSub, setAddingSub] = useState(false);
  const [completing, setCompleting] = useState(false);
  const allSubs = opts.flat ? [] : d.children(task.id);
  const subs = allSubs.filter((s) => opts.showCompleted || !s.completedAt);
  const isSelected = sel.has(task.id);
  // The task whose details are open beside the list.
  const isOpen = useLocation().taskId === task.id;

  const toggle = () => {
    if (task.completedAt) {
      uncompleteTask(task.id);
      return;
    }
    // Let the strike-through play before the row goes away.
    setCompleting(true);
    setTimeout(() => {
      completeTasks([task.id]);
      setCompleting(false);
    }, 380);
  };
  // Without a checkbox, the menu is where a task is completed from the list.
  const menuToggle = opts.hideChecks ? toggle : undefined;
  const handlers = {
    toggle: menuToggle,
    edit: () => setEditing(true),
    addSubtask: task.parentId || d.project(task.projectId)?.archivedAt ? undefined : () => { setAddingSub(true); if (task.collapsed) updateTask(task.id, { collapsed: false }); },
    // The way to select on a touch screen, where there is no Ctrl to hold.
    select: () => toggleSelected(task.id),
  };
  const more = (anchor: Element) =>
    openMenu(anchor, taskMenu(task, anchor, handlers), 'end');

  // Where tasks can be dragged, a row counts for the guide line, even while it
  // is open in its editor: without it a drop just under the editor would nest
  // under the task above.
  const dragRow = sortable && !opts.card ? { 'data-drag-row': 'task', 'data-id': task.id, 'data-depth': depth, 'data-section': task.sectionId ?? '' } : {};
  if (editing) {
    return (
      <li className={`task-li${dropsAbove ? ' drops-above' : ''}`} ref={setNodeRef}>
        <div {...dragRow}>
          <TaskEditor task={task} onDone={() => setEditing(false)} />
        </div>
      </li>
    );
  }
  return (
    <li
      ref={setNodeRef}
      className={`task-li${isDragging ? ' is-dragging' : ''}${dropsAbove ? ' drops-above' : ''}`}
      // With a guide line the rows stay put while one is dragged.
      style={guide ? undefined : { transform: CSS.Translate.toString(transform), transition }}
    >
      <div
        className={`task${opts.card ? ' task-card' : ''}${task.completedAt ? ' is-done' : ''}${completing ? ' is-completing' : ''}${isSelected ? ' is-selected' : ''}${isOpen ? ' is-open' : ''}`}
        tabIndex={0}
        data-task={task.id}
        {...dragRow}
        // Dragged by any part of the row; the handle is still there for the keyboard.
        {...(dnd ? { ...attributes, ...listeners, role: undefined, tabIndex: 0 } : {})}
        onClick={(e) => {
          if ((e.target as Element).closest('a, button, input')) return;
          if (e.metaKey || e.ctrlKey || sel.size) toggleSelected(task.id);
          else openTask(task.id);
        }}
        onContextMenu={(e) => {
          // On a link the browser's own menu is more useful (open in a new tab, copy the address).
          if ((e.target as Element).closest('a[href]')) return;
          e.preventDefault();
          if (dragActive()) return;
          openMenu({ x: e.clientX, y: e.clientY }, taskMenu(task, e.currentTarget, handlers));
        }}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget || e.metaKey || e.ctrlKey || e.altKey) return;
          const k = e.key.toLowerCase();
          if (k === 'enter') openTask(task.id);
          else if (k === 'e') setEditing(true);
          else if (k === 'x') toggleSelected(task.id);
          else if (k === 'm') void moveTo([task.id]);
          else if (k === 'd') void duplicateTo([task.id]);
          else if (k === 'delete' || k === 'backspace') void deleteTasks([task.id]);
          else if (k >= '1' && k <= '4') updateTask(task.id, { priority: +k as 1 | 2 | 3 | 4 });
          else return;
          e.preventDefault();
        }}
      >
        {dnd && !opts.card && (
          <button className="grip" aria-label="Drag to reorder" {...attributes} {...listeners}>
            <GripVertical size={14} />
          </button>
        )}
        {!opts.flat && !opts.card && (
          <button
            className={`twist${allSubs.length ? '' : ' is-empty'}`}
            aria-label={task.collapsed ? 'Show subtasks' : 'Hide subtasks'}
            aria-expanded={!task.collapsed}
            tabIndex={allSubs.length ? 0 : -1}
            onClick={() => updateTask(task.id, { collapsed: !task.collapsed })}
          >
            {task.collapsed ? <ChevronRight size={15} /> : <ChevronDown size={15} />}
          </button>
        )}
        {!opts.hideChecks && <Checkbox task={task} onToggle={toggle} />}
        <div className="task-body">
          <div className="task-title"><span className="strike"><InlineText text={task.title} /></span></div>
          {task.description && <div className="task-desc"><InlineText text={task.description.split('\n')[0]!} /></div>}
          <TaskMeta task={task} opts={opts} />
        </div>
        <div className="task-actions">
          <button className="icon-btn" aria-label="Edit" title="Edit" onClick={() => setEditing(true)}><Pencil size={15} /></button>
          <button className="icon-btn" aria-label="Set date" title="Set date" onClick={(e) => openDatePicker(e.currentTarget, dueOf(task), (v) => updateTask(task.id, v))}>
            <CalendarDays size={15} />
          </button>
          <button className="icon-btn" aria-label="More actions" title="More actions" onClick={(e) => more(e.currentTarget)}><MoreHorizontal size={16} /></button>
        </div>
      </div>
      {/* Cards and flat lists don't show subtasks, only their count: the new ones are typed right below. */}
      {(opts.flat || opts.card) && addingSub && (
        <TaskEditor place={{ projectId: task.projectId, sectionId: task.sectionId, parentId: task.id }} keepOpen onDone={() => setAddingSub(false)} />
      )}
      {!opts.flat && !opts.card && !task.collapsed && (subs.length > 0 || addingSub) && (
        <TaskList
          tasks={subs}
          opts={opts}
          depth={depth + 1}
          containerId={`sub:${task.id}`}
          place={{ projectId: task.projectId, sectionId: task.sectionId, parentId: task.id }}
          adding={addingSub}
          onAddDone={() => setAddingSub(false)}
        />
      )}
    </li>
  );
}

interface TaskListProps {
  tasks: Task[];
  opts: ListOptions;
  depth?: number;
  /** Unique within the page; names the drop zone. */
  containerId: string;
  /** Where tasks added or dropped here go. */
  place?: Place;
  adding?: boolean;
  onAddDone?: () => void;
  /** Start values for tasks added here. */
  defaults?: Partial<Task>;
}

/** A list of tasks with open ones first, then (if shown) completed ones. */
export function TaskList({ tasks, opts, depth = 0, containerId, place, adding, onAddDone, defaults }: TaskListProps) {
  const open = tasks.filter((t) => !t.completedAt);
  const done = opts.showCompleted ? tasks.filter((t) => t.completedAt).sort((a, b) => (b.completedAt ?? 0) - (a.completedAt ?? 0)) : [];
  const body = (
    <>
      {open.map((t) => <TaskItem key={t.id} task={t} opts={opts} depth={depth} />)}
    </>
  );
  return (
    <ul className={`task-list${depth ? ' is-nested' : ''}${opts.card ? ' is-cards' : ''}`} style={{ '--depth': depth } as React.CSSProperties}>
      {opts.sortable ? <SortableContext items={open.map((t) => t.id)} strategy={verticalListSortingStrategy}>{body}</SortableContext> : body}
      {adding && place && (
        <li className="task-li">
          <TaskEditor place={place} defaults={defaults} keepOpen onDone={() => onAddDone?.()} />
        </li>
      )}
      {opts.sortable && place && <DropEnd place={place} id={containerId} />}
      {done.map((t) => <TaskItem key={t.id} task={t} opts={opts} depth={depth} />)}
    </ul>
  );
}

/** "Add task" row that turns into the editor. */
export function AddTask({ place, defaults, label = 'Add task', dragRow }: { place: Place; defaults?: Partial<Task>; label?: string; dragRow?: boolean }) {
  const [open, setOpen] = useState(false);
  if (open) return <TaskEditor place={place} defaults={defaults} keepOpen onDone={() => setOpen(false)} />;
  return (
    <button className="add-task" onClick={() => setOpen(true)} {...(dragRow ? { 'data-drag-row': 'add', 'data-section': place.sectionId ?? '' } : {})}>
      <Plus size={16} />
      {label}
    </button>
  );
}

// ---- bulk actions ----------------------------------------------------------------------

export function SelectionBar() {
  const sel = useSelection();
  const d = useData();
  if (!sel.size) return null;
  const ids = [...sel];
  const done = (fn: () => void) => () => {
    fn();
    clearSelection();
  };
  // Where a section hides its checkboxes, completing isn't the usual thing to do with a task: it moves into a menu, as on Android.
  const completeInMenu = ids.every((id) => d.section(d.task(id)?.sectionId)?.hideChecks);
  const complete = done(() => completeTasks(ids));
  // Each task keeps its own time and repeat; only the day changes.
  const setDate = (date: string | null) => {
    updateTasks(ids, date ? { dueDate: date } : { dueDate: null, dueTime: null, recurrence: null });
    clearSelection();
  };
  // Canceling the question keeps the selection.
  const asked = (chosen: boolean) => { if (chosen) clearSelection(); };
  const more: MenuItem[] = [
    { label: 'Duplicate', icon: <Copy size={16} />, onSelect: done(() => duplicateTasks(ids, null)) },
    ...(ids.some((id) => d.children(id).length) ? [{ label: 'Copy subtasks to…', icon: <ListTree size={16} />, onSelect: () => void duplicateTo(ids, true).then(asked) }] : []),
    ...(completeInMenu ? [{ label: 'Complete', icon: <Check size={16} />, onSelect: complete }] : []),
  ];
  return (
    <div className="selection-bar" role="toolbar" aria-label="Selected tasks">
      <strong>{ids.length} selected</strong>
      <button className="btn" onClick={(e) => { const at = e.currentTarget; openMenu(at, [...dateItems(setDate), 'separator', { label: 'Choose a date…', onSelect: () => openDatePicker(at, { dueDate: null, dueTime: null, recurrence: null }, (v) => setDate(v.dueDate), true) }]); }}>
        <CalendarDays size={15} /> Date
      </button>
      <button className="btn" onClick={(e) => openMenu(e.currentTarget, priorityItems(null, (p) => { updateTasks(ids, { priority: p }); clearSelection(); }))}>
        <Flag size={15} /> Priority
      </button>
      <button className="btn" onClick={() => void moveTo(ids).then(asked)}><ArrowRightLeft size={15} /> Move to…</button>
      <button className="btn" onClick={() => void duplicateTo(ids).then(asked)}><CopyPlus size={15} /> Duplicate to…</button>
      {!completeInMenu && <button className="btn" onClick={complete}><Check size={15} /> Complete</button>}
      <button className="btn btn-danger-quiet" onClick={async () => { if (await deleteTasks(ids)) done(() => {})(); }}><Trash2 size={15} /> Delete</button>
      <button className="icon-btn" aria-label="More actions" title="More actions" onClick={(e) => openMenu(e.currentTarget, more, 'end')}>
        <MoreHorizontal size={16} />
      </button>
      <span className="grow" />
      <button className="btn" onClick={clearSelection}>Cancel</button>
    </div>
  );
}
