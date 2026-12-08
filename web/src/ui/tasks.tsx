// Task rows and lists: the row itself, nested subtasks, drag and drop, the
// per-task menu and multi-selection.

import { createContext, useContext, useState, useSyncExternalStore, type ReactNode } from 'react';
import {
  closestCenter,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  ArrowRightLeft, CalendarDays, Check, ChevronDown, ChevronRight, Copy, CopyPlus, Flag, GripVertical, Hash, Link2, ListPlus, ListTree,
  MessageSquare, MoreHorizontal, Pencil, Plus, Repeat, Target, Trash2,
} from 'lucide-react';
import { addDays, formatDue, startOfWeek, type Task } from '@todont/shared';
import { data, useData } from '../session';
import { completeTasks, deleteTasks, duplicateTasks, moveTasks, placeTask, uncompleteTask, updateTask, updateTasks, type Place } from '../actions';
import { openTask } from '../router';
import { InlineText } from './markdown';
import { Avatar } from './Avatar';
import { TaskEditor } from './TaskEditor';
import { openMenu, type MenuItem } from './overlay';
import { dueOf, openDatePicker, pickDestination, priorityItems } from './pickers';
import { toast } from './toasts';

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

export async function duplicateTo(ids: string[], subtasksOnly = false): Promise<void> {
  const dest = await pickDestination(subtasksOnly ? 'Copy subtasks to' : 'Duplicate to');
  if (dest) duplicateTasks(ids, dest, subtasksOnly);
}
export async function moveTo(ids: string[]): Promise<void> {
  const dest = await pickDestination('Move to');
  if (dest) moveTasks(ids, dest);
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

export function taskMenu(task: Task, anchor: Element, handlers: { edit?: () => void; addSubtask?: () => void }): MenuItem[] {
  const hasSubtasks = data().children(task.id).length > 0;
  return [
    ...(handlers.edit ? [{ label: 'Edit', icon: <Pencil size={16} />, hint: 'E', onSelect: handlers.edit }] : []),
    ...(handlers.addSubtask ? [{ label: 'Add subtask', icon: <ListPlus size={16} />, onSelect: handlers.addSubtask }] : []),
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

/** Wrap lists or columns whose tasks can be dragged between each other. */
export function DndArea({ children }: { children: ReactNode }) {
  const [dragging, setDragging] = useState<string | null>(null);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const onDragEnd = (e: DragEndEvent) => {
    setDragging(null);
    const { active, over } = e;
    if (!over || active.id === over.id) return;
    const id = String(active.id);
    const drop = over.data.current as DropData | undefined;
    const from = active.data.current as DropData | undefined;
    if (!drop || wouldLoop(id, drop.place)) return;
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
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragStart={(e) => setDragging(String(e.active.id))}
        onDragCancel={() => setDragging(null)}
        onDragEnd={onDragEnd}
      >
        {children}
        <DragOverlay dropAnimation={null}>
          {task && (
            <div className="task-ghost">
              <span className={`check p${task.priority}`} />
              <span><InlineText text={task.title} /></span>
            </div>
          )}
        </DragOverlay>
      </DndContext>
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
      <Check size={12} strokeWidth={3.5} />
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
  const has = subs.length || task.dueDate || task.deadline || task.labels.length || comments || project || assignee;
  if (!has) return null;
  return (
    <div className="task-meta">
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
        <span key={l} className={`meta label c-${d.labelColor(l)}`}>{l}</span>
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
          <Hash size={11} className={`c-${project.color}`} />
        </span>
      )}
    </div>
  );
}

export function TaskItem({ task, opts, depth = 0 }: { task: Task; opts: ListOptions; depth?: number }) {
  const d = useData();
  const sel = useSelection();
  const dnd = useContext(DndOn) && !!opts.sortable && !task.completedAt;
  const place: Place = { projectId: task.projectId, sectionId: task.sectionId, parentId: task.parentId };
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: task.id,
    data: { place } satisfies DropData,
    disabled: !dnd,
  });
  const [editing, setEditing] = useState(false);
  const [addingSub, setAddingSub] = useState(false);
  const [completing, setCompleting] = useState(false);
  const allSubs = opts.flat ? [] : d.children(task.id);
  const subs = allSubs.filter((s) => opts.showCompleted || !s.completedAt);
  const isSelected = sel.has(task.id);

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
  const more = (anchor: Element) =>
    openMenu(anchor, taskMenu(task, anchor, { edit: () => setEditing(true), addSubtask: opts.flat ? undefined : () => { setAddingSub(true); if (task.collapsed) updateTask(task.id, { collapsed: false }); } }), 'end');

  if (editing) {
    return (
      <li className="task-li" ref={setNodeRef}>
        <TaskEditor task={task} onDone={() => setEditing(false)} />
      </li>
    );
  }
  return (
    <li
      ref={setNodeRef}
      className={`task-li${isDragging ? ' is-dragging' : ''}`}
      style={{ transform: CSS.Translate.toString(transform), transition }}
    >
      <div
        className={`task${opts.card ? ' task-card' : ''}${task.completedAt ? ' is-done' : ''}${completing ? ' is-completing' : ''}${isSelected ? ' is-selected' : ''}`}
        tabIndex={0}
        data-task={task.id}
        // A board card is dragged by any part of it; a list row by its handle.
        {...(dnd && opts.card ? { ...attributes, ...listeners, role: undefined } : {})}
        onClick={(e) => {
          if ((e.target as Element).closest('a, button, input')) return;
          if (e.metaKey || e.ctrlKey || sel.size) toggleSelected(task.id);
          else openTask(task.id);
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          openMenu({ x: e.clientX, y: e.clientY }, taskMenu(task, e.currentTarget, { edit: () => setEditing(true) }));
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
        <Checkbox task={task} onToggle={toggle} />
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
    <ul className={`task-list${depth ? ' is-nested' : ''}${opts.card ? ' is-cards' : ''}`}>
      {opts.sortable ? <SortableContext items={open.map((t) => t.id)} strategy={verticalListSortingStrategy}>{body}</SortableContext> : body}
      {adding && place && (
        <li className="task-li">
          <TaskEditor place={place} defaults={defaults} keepOpen onDone={() => onAddDone?.()} />
        </li>
      )}
      {opts.sortable && place && <DropEnd place={place} id={containerId} />}
      {done.map((t) => <TaskItem key={t.id} task={t} opts={{ ...opts, sortable: false }} depth={depth} />)}
    </ul>
  );
}

/** "Add task" row that turns into the editor. */
export function AddTask({ place, defaults, label = 'Add task' }: { place: Place; defaults?: Partial<Task>; label?: string }) {
  const [open, setOpen] = useState(false);
  if (open) return <TaskEditor place={place} defaults={defaults} keepOpen onDone={() => setOpen(false)} />;
  return (
    <button className="add-task" onClick={() => setOpen(true)}>
      <Plus size={16} />
      {label}
    </button>
  );
}

// ---- bulk actions ----------------------------------------------------------------------

export function SelectionBar() {
  const sel = useSelection();
  if (!sel.size) return null;
  const ids = [...sel];
  const done = (fn: () => void) => () => {
    fn();
    clearSelection();
  };
  return (
    <div className="selection-bar" role="toolbar" aria-label="Selected tasks">
      <strong>{ids.length} selected</strong>
      <button className="btn" onClick={(e) => openMenu(e.currentTarget, dateItems((date) => { updateTasks(ids, date ? { dueDate: date } : { dueDate: null, dueTime: null, recurrence: null }); clearSelection(); }))}>
        <CalendarDays size={15} /> Date
      </button>
      <button className="btn" onClick={(e) => openMenu(e.currentTarget, priorityItems(null, (p) => { updateTasks(ids, { priority: p }); clearSelection(); }))}>
        <Flag size={15} /> Priority
      </button>
      <button className="btn" onClick={() => void moveTo(ids).then(clearSelection)}><ArrowRightLeft size={15} /> Move to…</button>
      <button className="btn" onClick={() => void duplicateTo(ids).then(clearSelection)}><CopyPlus size={15} /> Duplicate to…</button>
      <button className="btn" onClick={done(() => completeTasks(ids))}><Check size={15} /> Complete</button>
      <button className="btn btn-danger-quiet" onClick={async () => { if (await deleteTasks(ids)) done(() => {})(); }}><Trash2 size={15} /> Delete</button>
      <span className="grow" />
      <button className="btn" onClick={clearSelection}>Cancel</button>
    </div>
  );
}
