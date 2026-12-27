// A project: header, then its tasks as a list, a board or a calendar.

import { useEffect, useRef, useState } from 'react';
import { DndContext, DragOverlay, pointerWithin, rectIntersection, useDraggable, useDroppable, useSensors } from '@dnd-kit/core';
import {
  Archive, BellRing, CalendarDays, Download, Hash, Inbox, Upload, CheckCircle2, CheckSquare, ChevronDown, ChevronLeft, ChevronRight, Columns3, Copy, Eye, EyeOff, History, List, LogOut, MessageSquare,
  MoreHorizontal, Pencil, Square, Star, StarOff, Trash2, Users,
} from 'lucide-react';
import { addDays, addMonths, parts, startOfWeek, weekday, ymd, type Project, type Section, type Task } from '@todont/shared';
import { data, getMe, getStore, useData } from '../session';
import {
  addComment, addSection, deleteComment, deleteProject, deleteSection, duplicateProject, leaveProject, mergeIntoProject, placeSection, setMembership, updateProject, updateSection,
  updateTask,
} from '../actions';
import { navigate, openTask } from '../router';
import { post, api } from '../api';
import { useCollapsedSections, toggleSection } from '../collapse';
import { AddTask, DndArea, TaskList, type ListOptions } from './tasks';
import { confirm, openDialog, openMenu, prompt, type MenuItem } from './overlay';
import { ColorSwatches, tint } from './pickers';
import { InlineText, Markdown } from './markdown';
import { toast } from './toasts';
import { HOLD, useDragSensors, watchDrag, type DragWatch } from './drag';
import { downloadTodoistCsv, readImportFile } from '../transfer';
import { CommentBox, CommentList } from './comments';
import { Avatar } from './Avatar';

function sectionMenu(project: Project, section: Section): MenuItem[] {
  const shown = !!section.showCompleted;
  const hidden = !!section.hideChecks;
  return [
    { label: 'Rename', icon: <Pencil size={16} />, onSelect: async () => { const n = await prompt({ title: 'Rename section', initial: section.name, action: 'Rename' }); if (n) updateSection(section.id, { name: n }); } },
    // When the whole project shows completed tasks, a section has nothing to add.
    ...(project.showCompleted ? [] : [{
      label: shown ? 'Hide completed tasks' : 'Show completed tasks',
      icon: shown ? <EyeOff size={16} /> : <Eye size={16} />,
      onSelect: () => updateSection(section.id, { showCompleted: !shown }),
    }]),
    {
      label: hidden ? 'Show checkboxes' : 'Hide checkboxes',
      icon: hidden ? <CheckSquare size={16} /> : <Square size={16} />,
      onSelect: () => updateSection(section.id, { hideChecks: !hidden }),
    },
    {
      label: 'Delete',
      icon: <Trash2 size={16} />,
      danger: true,
      onSelect: async () => {
        if (await confirm({ title: `Delete "${section.name}"?`, body: 'The tasks in this section are deleted with it.', action: 'Delete section', danger: true })) deleteSection(section.id);
      },
    },
  ];
}

/** A section lists its completed tasks when the project or the section itself asks for them, and can leave out the checkboxes. */
function sectionOpts(opts: ListOptions, section: Section | null): ListOptions {
  return section ? { ...opts, showCompleted: opts.showCompleted || section.showCompleted, hideChecks: section.hideChecks } : opts;
}

function AddSection({ projectId, sortOrder }: { projectId: string; sortOrder?: number }) {
  const [open, setOpen] = useState(false);
  if (!open) {
    return (
      <button className="add-section" onClick={() => setOpen(true)}>
        <span>Add section</span>
      </button>
    );
  }
  return (
    <form
      className="add-section-form"
      onSubmit={(e) => {
        e.preventDefault();
        const name = String(new FormData(e.currentTarget).get('name') ?? '').trim();
        if (name) addSection(projectId, name, sortOrder);
        setOpen(false);
      }}
    >
      <input name="name" placeholder="Section name" autoFocus autoComplete="off" onKeyDown={(e) => e.key === 'Escape' && setOpen(false)} />
      <button className="btn btn-primary">Add section</button>
      <button type="button" className="btn" onClick={() => setOpen(false)}>Cancel</button>
    </form>
  );
}

interface SectionDragProps {
  /** This section is being dragged: shown as its title only. */
  held?: boolean;
  /** Where the dragged header is drawn relative to its place, in px. */
  offset?: number;
  onGrab?: (e: React.PointerEvent, id: string) => void;
}

function SectionBlock({ project, section, opts, held, offset, onGrab }: { project: Project; section: Section | null; opts: ListOptions } & SectionDragProps) {
  const d = useData();
  const folded = useCollapsedSections();
  const tasks = d.topLevel(project.id, section?.id ?? null);
  const open = tasks.filter((t) => !t.completedAt).length;
  const place = { projectId: project.id, sectionId: section?.id ?? null, parentId: null };
  const collapsed = !!section && folded.has(section.id);
  return (
    <section className={`section${held ? ' is-held' : ''}`} data-section-block={section?.id ?? ''}>
      {section && (
        <header
          className="section-head"
          data-drag-row="section"
          data-id={section.id}
          data-collapsed={collapsed}
          style={held ? { transform: `translateY(${offset ?? 0}px)` } : undefined}
          // Hold and drag the header to move the section.
          onPointerDown={(e) => onGrab?.(e, section.id)}
        >
          <button className="twist" aria-label={collapsed ? 'Expand section' : 'Collapse section'} aria-expanded={!collapsed} onClick={() => toggleSection(section.id)}>
            {collapsed ? <ChevronRight size={16} /> : <ChevronDown size={16} />}
          </button>
          <h2>{section.name}</h2>
          {open > 0 && <span className="count">{open}</span>}
          <span className="grow" />
          {!project.archivedAt && <button className="icon-btn" aria-label={`Actions for ${section.name}`} onClick={(e) => openMenu(e.currentTarget, sectionMenu(project, section), 'end')}>
            <MoreHorizontal size={16} />
          </button>}
        </header>
      )}
      {!collapsed && !held && (
        <>
          <TaskList tasks={tasks} opts={sectionOpts(opts, section)} containerId={`sec:${section?.id ?? 'none'}`} place={place} />
          {!project.archivedAt && <AddTask place={place} dragRow />}
        </>
      )}
    </section>
  );
}

/**
 * Dragging a section by its header, after a short hold on touch. While held
 * the section shows only its title; a line marks the gap between sections
 * where it will land.
 */
function useSectionDrag(project: Project, sections: Section[], box: React.RefObject<HTMLDivElement | null>) {
  const [drag, setDrag] = useState<{ id: string; offset: number; gap: number; line: number | null } | null>(null);
  const cancel = useRef<(() => void) | null>(null);
  useEffect(() => () => cancel.current?.(), []);
  const grab = (e: React.PointerEvent, id: string) => {
    if (project.archivedAt || e.button !== 0 || !e.isPrimary || (e.target as Element).closest('button')) return;
    const touch = e.pointerType === 'touch';
    const from = { x: e.clientX, y: e.clientY };
    let watch: DragWatch | null = null;
    let gap = -1;
    const others = sections.filter((x) => x.id !== id);
    const place = () => {
      const root = box.current;
      const y = watch?.point()?.y;
      if (!root || y === undefined) return;
      const top = root.getBoundingClientRect().top;
      // Gap i is just before others[i]; others.length is after the last section.
      const heads = others.map((x) => root.querySelector(`[data-section-block="${window.CSS.escape(x.id)}"]`)?.getBoundingClientRect()).filter(Boolean) as DOMRect[];
      let next = heads.length;
      for (let i = 0; i < heads.length; i++) {
        const mid = heads[i]!.top + Math.min(heads[i]!.height, 40) / 2;
        const threshold = gap < 0 ? mid : i < gap ? mid - 14 : mid + 14;
        if (y < threshold) { next = i; break; }
      }
      gap = next;
      const held = root.querySelector(`[data-section-block="${window.CSS.escape(id)}"]`)!.getBoundingClientRect();
      const lineAt = next < heads.length ? heads[next]!.top - 6 : (heads[heads.length - 1]?.bottom ?? held.bottom) + 4;
      // The held title hangs just under the line, so the line never runs through it.
      setDrag({ id, offset: lineAt + 6 - held.top, gap: next, line: lineAt - top });
    };
    const begin = (ev: Event) => {
      watch = watchDrag(ev, box.current, place);
      document.body.classList.add('is-dragging-section');
    };
    const timer = touch ? setTimeout(() => { begin(e.nativeEvent); place(); }, HOLD.delay) : undefined;
    const move = (ev: PointerEvent) => {
      if (!watch) {
        const far = Math.hypot(ev.clientX - from.x, ev.clientY - from.y);
        // A finger that moves before the hold is over is scrolling.
        if (touch) { if (far > HOLD.tolerance) end(); return; }
        if (Math.abs(ev.clientY - from.y) < 6) return;
        begin(ev);
      }
      ev.preventDefault();
      place();
    };
    // Once held, the finger moves the section and not the page.
    const hold = (ev: Event) => { if (watch) ev.preventDefault(); };
    const end = () => {
      clearTimeout(timer);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', end);
      window.removeEventListener('touchmove', hold);
      window.removeEventListener('contextmenu', hold);
      document.body.classList.remove('is-dragging-section');
      watch?.stop();
      cancel.current = null;
      setDrag(null);
    };
    const up = () => {
      const moved = !!watch && gap >= 0;
      end();
      if (!moved) return;
      const before = others[gap - 1];
      const after = others[gap];
      // Dropped where it already was: nothing to do.
      const at = sections.findIndex((x) => x.id === id);
      if (sections[at - 1]?.id === before?.id && sections[at + 1]?.id === after?.id) return;
      placeSection(id, others, gap);
    };
    cancel.current?.();
    cancel.current = end;
    window.addEventListener('pointermove', move, { passive: false });
    window.addEventListener('pointerup', up);
    // The browser took the gesture over, to scroll for example: nothing was dropped.
    window.addEventListener('pointercancel', end);
    window.addEventListener('touchmove', hold, { passive: false });
    window.addEventListener('contextmenu', hold);
  };
  return { drag, grab };
}

function ListLayout({ project, opts }: { project: Project; opts: ListOptions }) {
  const d = useData();
  const sections = d.sections(project.id);
  const box = useRef<HTMLDivElement>(null);
  const { drag, grab } = useSectionDrag(project, sections, box);
  return (
    <DndArea guide>
      <div className="list-layout" ref={box}>
        {!sections.length && !d.projectTasks(project.id).some((t) => !t.completedAt && !t.parentId) && (
          <div className="empty">
            <h2>{project.isInbox ? 'Nothing in your inbox' : 'Nothing in this project yet'}</h2>
            {project.isInbox && <p>Tasks added without a project land here.</p>}
          </div>
        )}
        <SectionBlock project={project} section={null} opts={opts} />
        {sections.map((s) => (
          <SectionBlock key={s.id} project={project} section={s} opts={opts} held={drag?.id === s.id} offset={drag?.offset} onGrab={grab} />
        ))}
        {drag?.line != null && <div className="drop-guide is-section" style={{ top: drag.line, left: 0 }} />}
        <AddSection projectId={project.id} />
      </div>
    </DndArea>
  );
}

function BoardColumn({ project, section, opts }: { project: Project; section: Section | null; opts: ListOptions }) {
  const d = useData();
  const tasks = d.topLevel(project.id, section?.id ?? null);
  const open = tasks.filter((t) => !t.completedAt).length;
  const place = { projectId: project.id, sectionId: section?.id ?? null, parentId: null };
  return (
    <section className="column">
      <header className="section-head">
        <h2>{section?.name ?? 'No section'}</h2>
        <span className="count">{open}</span>
        <span className="grow" />
        {section && !project.archivedAt && (
          <button className="icon-btn" aria-label={`Actions for ${section.name}`} onClick={(e) => openMenu(e.currentTarget, sectionMenu(project, section), 'end')}>
            <MoreHorizontal size={16} />
          </button>
        )}
      </header>
      <div className="column-body">
        <TaskList tasks={tasks} opts={{ ...sectionOpts(opts, section), card: true }} containerId={`col:${section?.id ?? 'none'}`} place={place} />
      </div>
      {!project.archivedAt && <AddTask place={place} />}
    </section>
  );
}

function BoardLayout({ project, opts }: { project: Project; opts: ListOptions }) {
  const d = useData();
  const sections = d.sections(project.id);
  const loose = d.topLevel(project.id, null);
  const ref = useRef<HTMLDivElement>(null);
  const [page, setPage] = useState(0);
  const columns = sections.length + (loose.length > 0 || !sections.length ? 1 : 0);
  const onScroll = () => {
    const el = ref.current;
    const first = el?.querySelector<HTMLElement>('.column');
    if (el && first) setPage(Math.round(el.scrollLeft / (first.offsetWidth + 16)));
  };
  const goTo = (i: number) => ref.current?.querySelectorAll<HTMLElement>('.column')[i]?.scrollIntoView({ behavior: 'smooth', inline: 'start', block: 'nearest' });
  return (
    <DndArea>
      <div className="board" ref={ref} onScroll={onScroll}>
        {(loose.length > 0 || !sections.length) && <BoardColumn project={project} section={null} opts={opts} />}
        {sections.map((s) => <BoardColumn key={s.id} project={project} section={s} opts={opts} />)}
        {!project.archivedAt && <div className="column column-add"><AddSection projectId={project.id} /></div>}
      </div>
      {columns > 1 && (
        <div className="board-dots">
          {Array.from({ length: columns }, (_, i) => (
            <button key={i} className={i === Math.min(page, columns - 1) ? 'is-active' : ''} aria-label={`Go to column ${i + 1}`} onClick={() => goTo(i)} />
          ))}
        </div>
      )}
    </DndArea>
  );
}

// ---- calendar ---------------------------------------------------------------------------

function DayCell({ day, tasks, today, inMonth }: { day: string; tasks: Task[]; today: string; inMonth: boolean }) {
  const { setNodeRef, isOver } = useDroppable({ id: `day:${day}`, data: { day } });
  return (
    <div ref={setNodeRef} className={`day${day === today ? ' is-today' : ''}${inMonth ? '' : ' is-outside'}${isOver ? ' is-over' : ''}`}>
      <span className="day-num">{+day.slice(8)}</span>
      {tasks.map((t) => <CalendarTask key={t.id} task={t} />)}
    </div>
  );
}

function CalendarTask({ task }: { task: Task }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: task.id });
  return (
    <button ref={setNodeRef} className={`day-task p${task.priority}${isDragging ? ' is-dragging' : ''}`} {...attributes} {...listeners} onClick={() => openTask(task.id)}>
      {task.dueTime && <span className="day-time">{task.dueTime}</span>}
      <InlineText text={task.title} />
    </button>
  );
}

/** A month of tasks. Drag a task to another day to reschedule it. */
export function CalendarLayout({ tasks, place, readOnly }: { tasks: Task[]; readOnly?: boolean; place?: { projectId: string; sectionId: null; parentId: null } }) {
  const d = useData();
  const [month, setMonth] = useState(d.today.slice(0, 7) + '-01');
  const dragSensors = useDragSensors();
  const sensors = useSensors(...(readOnly ? [] : dragSensors));
  const box = useRef<HTMLDivElement>(null);
  const watch = useRef<DragWatch | null>(null);
  useEffect(() => () => watch.current?.stop(), []);
  const [dragging, setDragging] = useState<string | null>(null);
  const held = dragging ? d.task(dragging) : undefined;
  const weekStart = d.settings.weekStart ?? 0;
  const { y, m } = parts(month);
  let start = startOfWeek(month);
  if (weekStart) start = addDays(start, weekStart - 7 * (weekday(month) < weekStart ? 1 : 0));
  const days: string[] = [];
  for (let day = start; days.length < 42; day = addDays(day, 1)) days.push(day);
  // Drop the sixth week when the month fits in five.
  const shown = days[35]!.slice(0, 7) === month.slice(0, 7) ? days : days.slice(0, 35);
  const byDay = new Map<string, Task[]>();
  for (const t of tasks) {
    if (!t.dueDate || t.completedAt) continue;
    const list = byDay.get(t.dueDate) ?? [];
    list.push(t);
    byDay.set(t.dueDate, list);
  }
  for (const list of byDay.values()) list.sort((a, b) => (a.dueTime ?? '99') < (b.dueTime ?? '99') ? -1 : 1);
  // Only a project's own calendar offers its undated tasks; across all projects that would be everything.
  const undated = place ? tasks.filter((t) => !t.dueDate && !t.completedAt && !t.parentId) : [];
  const names = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  return (
    <div className="calendar" ref={box}>
      <div className="calendar-head">
        <h2>{['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][m - 1]} {y}</h2>
        <button className="btn" onClick={() => setMonth(d.today.slice(0, 7) + '-01')}>Today</button>
        <button className="icon-btn" aria-label="Previous month" onClick={() => setMonth(addMonths(month, -1))}><ChevronLeft size={18} /></button>
        <button className="icon-btn" aria-label="Next month" onClick={() => setMonth(addMonths(month, 1))}><ChevronRight size={18} /></button>
      </div>
      <DndContext
        sensors={sensors}
        autoScroll={false}
        // The day under the pointer, however wide the task is.
        collisionDetection={(args) => (args.pointerCoordinates ? pointerWithin(args) : rectIntersection(args))}
        onDragStart={(e) => { setDragging(String(e.active.id)); watch.current?.stop(); watch.current = watchDrag(e.activatorEvent, box.current); }}
        onDragCancel={() => { setDragging(null); watch.current?.stop(); }}
        onDragEnd={(e) => {
          setDragging(null);
          watch.current?.stop();
          const day = (e.over?.data.current as { day?: string } | undefined)?.day;
          if (day) updateTask(String(e.active.id), { dueDate: day });
        }}
      >
        <div className="calendar-grid">
          {names.map((_, i) => <div key={i} className="calendar-dow">{names[(i + weekStart) % 7]}</div>)}
          {shown.map((day) => <DayCell key={day} day={day} tasks={byDay.get(day) ?? []} today={d.today} inMonth={day.slice(0, 7) === ymd(y, m, 1).slice(0, 7)} />)}
        </div>
        {undated.length > 0 && (
          <div className="calendar-undated">
            <h3>No date</h3>
            <p className="muted">Drag one onto a day to schedule it.</p>
            <div className="calendar-tray">{undated.map((t) => <CalendarTask key={t.id} task={t} />)}</div>
          </div>
        )}
        <DragOverlay dropAnimation={null}>
          {held && <div className={`day-task is-ghost p${held.priority}`}><InlineText text={held.title} /></div>}
        </DragOverlay>
      </DndContext>
      {place && !readOnly && <AddTask place={place} defaults={{ dueDate: d.today }} label="Add task for today" />}
    </div>
  );
}

// ---- header ------------------------------------------------------------------------------

function EditProject({ project, close }: { project: Project; close: () => void }) {
  const [name, setName] = useState(project.name);
  const [color, setColor] = useState(project.color);
  const [description, setDescription] = useState(project.description);
  const d = useData();
  const access = d.membership(project.id)?.mcpAccess ?? 'rw';
  const [mcp, setMcp] = useState<'rw' | 'ro' | 'none'>(access);
  return (
    <form
      className="form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!name.trim()) return;
        if (!project.isInbox) updateProject(project.id, { name: name.trim(), color, description });
        if (mcp !== access) setMembership(project.id, { mcpAccess: mcp });
        close();
      }}
    >
      <h2>{project.isInbox ? 'Inbox settings' : 'Edit project'}</h2>
      {!project.isInbox && (
        <>
          <label className="field"><span>Name</span><input value={name} onChange={(e) => setName(e.target.value)} autoFocus /></label>
          <label className="field"><span>Description</span><textarea rows={3} value={description} onChange={(e) => setDescription(e.target.value)} /></label>
        </>
      )}
      {!project.isInbox && <div className="field"><span>Color</span><ColorSwatches value={color} onChange={setColor} /></div>}
      <details className="disclosure" open={access !== 'rw'}>
        <summary>AI assistants<span className="muted">{mcp === 'rw' ? 'Read and write' : mcp === 'ro' ? 'Read only' : 'No access'}</span></summary>
        <div className="disclosure-body">
        <div className="segmented" role="radiogroup" aria-label="AI assistant access">
          {([['none', 'No access'], ['ro', 'Read only'], ['rw', 'Read and write']] as const).map(([v, label]) => (
            <button key={v} type="button" role="radio" aria-checked={mcp === v} aria-pressed={mcp === v} onClick={() => setMcp(v)}>{label}</button>
          ))}
        </div>
        <small className="muted">What AI assistants connected to your account (MCP) can do in this project. Only affects you.</small>
        </div>
      </details>
      <div className="dialog-actions">
        <button type="button" className="btn" onClick={close}>Cancel</button>
        <button className="btn btn-primary">Save</button>
      </div>
    </form>
  );
}

function ShareDialog({ project, close }: { project: Project; close: () => void }) {
  const d = useData();
  const members = d.members().get(project.id) ?? [];
  const memberIds = new Set(members.map((m) => m.userId));
  const others = d.users().filter((u) => !memberIds.has(u.id));
  const isOwner = project.ownerId === d.me;
  const [busy, setBusy] = useState(false);
  // Pick up accounts created since the last sync.
  useEffect(() => getStore().requestSync(), []);
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      toast((e as Error).message, { kind: 'error' });
    }
    setBusy(false);
  };
  return (
    <div className="form">
      <h2>Share "{project.name}"</h2>
      <ul className="people">
        {members.map((m) => (
          <li key={m.id}>
            <Avatar userId={m.userId} />
            <span className="grow">{d.user(m.userId)?.name ?? 'Unknown'}{m.userId === d.me ? ' (you)' : ''}</span>
            {m.role === 'owner' ? (
              <span className="muted">Owner</span>
            ) : isOwner ? (
              <>
                <button className="btn" disabled={busy} onClick={() => run(() => post(`/api/projects/${project.id}/owner`, { userId: m.userId }))}>Make owner</button>
                <button className="btn btn-danger-quiet" disabled={busy} onClick={async () => { if (await confirm({ title: `Remove ${d.user(m.userId)?.name ?? 'them'} from "${project.name}"?`, body: 'They lose access to this project.', action: 'Remove', danger: true })) await run(() => api('DELETE', `/api/projects/${project.id}/members/${m.userId}`)); }}>Remove</button>
              </>
            ) : null}
          </li>
        ))}
      </ul>
      {others.length > 0 ? (
        <>
          <h3>Add someone</h3>
          <ul className="people">
            {others.map((u) => (
              <li key={u.id}>
                <Avatar userId={u.id} />
                <span className="grow">{u.name}</span>
                <button className="btn btn-primary" disabled={busy} onClick={() => run(() => post(`/api/projects/${project.id}/members`, { userId: u.id }))}>Add</button>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="muted">
          Everyone with an account here is already in this project.
          {getMe().user.isAdmin ? ' Invite more people from Settings, under People.' : ' An admin can invite more people.'}
        </p>
      )}
      <div className="dialog-actions"><button className="btn" onClick={close}>Done</button></div>
    </div>
  );
}

function ProjectComments({ project, close }: { project: Project; close: () => void }) {
  const d = useData();
  const comments = d.projectComments(project.id);
  return (
    <div className="form">
      <h2>Comments on "{project.name}"</h2>
      {comments.length ? <CommentList comments={comments} onDelete={deleteComment} /> : <p className="muted">Notes about the whole project go here.</p>}
      <CommentBox onSubmit={(content, att) => addComment({ projectId: project.id }, content, att)} />
      <div className="dialog-actions"><button className="btn" onClick={close}>Done</button></div>
    </div>
  );
}

function ProjectNotifications({ project, close }: { project: Project; close: () => void }) {
  const d = useData();
  const m = d.membership(project.id);
  return (
    <div className="form">
      <h2>Notifications for "{project.name}"</h2>
      <p className="muted">Besides what your account settings already cover, notify me when someone else:</p>
      <label className="check-row"><input type="checkbox" checked={!!m?.notifyAdded} onChange={(e) => setMembership(project.id, { notifyAdded: e.target.checked })} /> <span>adds a task</span></label>
      <label className="check-row"><input type="checkbox" checked={!!m?.notifyCompleted} onChange={(e) => setMembership(project.id, { notifyCompleted: e.target.checked })} /> <span>completes a task</span></label>
      <p className="muted small">Notifications arrive on devices where reminders are turned on (Settings, Notifications).</p>
      <div className="dialog-actions"><button className="btn btn-primary" onClick={close}>Done</button></div>
    </div>
  );
}

/** Pick a file (our JSON, or Todoist's CSV or zip) and merge its project into this one. */
function importInto(project: Project): void {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.json,.csv,.zip,application/json,text/csv,application/zip';
  input.onchange = async () => {
    const file = input.files?.[0];
    if (!file) return;
    try {
      const { data: incoming, unreadDates } = await readImportFile(file, data().today);
      const projects = (incoming.projects ?? []).filter((p) => !p.deletedAt);
      const source = projects.length === 1 ? projects[0] : projects.find((p) => p.name.trim().toLowerCase() === project.name.trim().toLowerCase());
      if (!source) {
        throw new Error(
          projects.length
            ? `That file holds ${projects.length} projects and none is called "${project.name}". Choose a file with one project.`
            : 'That file has no project in it.',
        );
      }
      const r = mergeIntoProject(project.id, incoming, source.id);
      const parts = [`Added ${r.added} task${r.added === 1 ? '' : 's'}`];
      if (r.sections) parts.push(`${r.sections} section${r.sections === 1 ? '' : 's'}`);
      let msg = parts.join(' and ') + '.';
      if (r.skipped) msg += ` ${r.skipped} already here ${r.skipped === 1 ? 'was' : 'were'} left as ${r.skipped === 1 ? 'it is' : 'they are'}.`;
      if (unreadDates) msg += ` ${unreadDates} date${unreadDates === 1 ? '' : 's'} couldn't be read; each is kept in its task's description.`;
      toast(msg, { ms: 10000 });
    } catch (e) {
      toast((e as Error).message, { kind: 'error' });
    }
  };
  input.click();
}

function projectMenu(project: Project, me: string, favorite: boolean, shared: boolean): MenuItem[] {
  const isOwner = project.ownerId === me;
  if (project.isInbox) {
    return [
      { label: 'Settings', icon: <Pencil size={16} />, onSelect: () => openDialog((c) => <EditProject project={project} close={c} />, { label: 'Inbox settings' }) },
      { label: 'Activity', icon: <History size={16} />, onSelect: () => navigate(`/activity?project=${project.id}`) },
    ];
  }
  return [
    { label: 'Edit', icon: <Pencil size={16} />, onSelect: () => openDialog((c) => <EditProject project={project} close={c} />, { label: 'Edit project' }) },
    { label: favorite ? 'Remove from favorites' : 'Add to favorites', icon: favorite ? <StarOff size={16} /> : <Star size={16} />, onSelect: () => setMembership(project.id, { favorite: !favorite }) },
    { label: 'Duplicate project', icon: <Copy size={16} />, onSelect: () => { const id = duplicateProject(project.id); if (id) navigate(`/project/${id}`); } },
    { label: 'Activity', icon: <History size={16} />, onSelect: () => navigate(`/activity?project=${project.id}`) },
    ...(shared
      ? [{ label: 'Notifications…', icon: <BellRing size={16} />, onSelect: () => openDialog((c) => <ProjectNotifications project={project} close={c} />, { label: 'Project notifications' }) }]
      : []),
    {
      label: 'Export as JSON',
      icon: <Download size={16} />,
      onSelect: () => {
        const a = document.createElement('a');
        a.href = `/api/export?project=${project.id}`;
        a.download = '';
        a.click();
      },
    },
    { label: 'Export as Todoist CSV', icon: <Download size={16} />, onSelect: () => downloadTodoistCsv(data(), project.id) },
    { label: 'Import into this project…', icon: <Upload size={16} />, onSelect: () => importInto(project) },
    'separator',
    {
      label: project.archivedAt ? 'Unarchive' : 'Archive',
      icon: <Archive size={16} />,
      onSelect: () => {
        updateProject(project.id, { archivedAt: project.archivedAt ? null : Date.now() });
        toast(project.archivedAt ? `Unarchived "${project.name}"` : `Archived "${project.name}". Find it under Archived, at the bottom of the sidebar.`);
      },
    },
    ...(shared && !isOwner
      ? [{
          label: 'Leave project',
          icon: <LogOut size={16} />,
          danger: true,
          onSelect: async () => {
            if (await confirm({ title: `Leave "${project.name}"?`, body: 'You will no longer see its tasks. The owner can add you back.', action: 'Leave', danger: true })) {
              leaveProject(project.id);
              navigate('/today');
            }
          },
        }]
      : []),
    ...(isOwner
      ? [{
          label: 'Delete',
          icon: <Trash2 size={16} />,
          danger: true,
          onSelect: async () => {
            if (shared) {
              // A shared list is only deleted once nobody else is in it, so one slip can't take it from everyone.
              if (await confirm({ title: `"${project.name}" is shared`, body: 'Remove everyone it is shared with before deleting it.', action: 'Open sharing' })) {
                openDialog((c) => <ShareDialog project={project} close={c} />, { label: 'Share project' });
              }
              return;
            }
            if (await confirm({ title: `Delete "${project.name}"?`, body: 'This cannot be reversed.', action: 'Delete project', danger: true })) {
              deleteProject(project.id);
              navigate('/today');
            }
          },
        }]
      : []),
  ];
}

/** Everything that can be done to a project, for a right-click on it in the sidebar. */
export function projectContextMenu(project: Project): MenuItem[] {
  const d = data();
  const share: MenuItem[] = project.isInbox
    ? []
    : [{ label: 'Share…', icon: <Users size={16} />, onSelect: () => openDialog((c) => <ShareDialog project={project} close={c} />, { label: 'Share project' }) }];
  return [...share, ...projectMenu(project, d.me, !!d.membership(project.id)?.favorite, d.isShared(project.id))];
}

export function ProjectView({ id }: { id: string }) {
  const d = useData();
  const project = d.project(id);
  if (!project) {
    return (
      <div className="page">
        <div className="empty">
          <h1>This project isn't here</h1>
          <p>It may have been deleted, or you may no longer be a member of it.</p>
          <button className="btn btn-primary" onClick={() => navigate('/today')}>Go to Today</button>
        </div>
      </div>
    );
  }
  const membership = d.membership(id);
  // Like the layout, this is the project's own setting: every member sees the same.
  const showCompleted = !!project.showCompleted;
  const shared = d.isShared(id);
  // An archived project is read-only here: no adding, no dragging.
  const opts: ListOptions = { showCompleted, sortable: !project.archivedAt };
  const comments = d.projectComments(id).length;
  const layouts = [
    { v: 'list', label: 'List', icon: <List size={16} /> },
    { v: 'board', label: 'Board', icon: <Columns3 size={16} /> },
    { v: 'calendar', label: 'Calendar', icon: <CalendarDays size={16} /> },
  ] as const;
  const displayMenu: MenuItem[] = [
    ...layouts.map((l) => ({ label: l.label, icon: l.icon, checked: project.view === l.v, onSelect: () => updateProject(id, { view: l.v }) })),
    'separator',
    {
      label: showCompleted ? 'Hide completed tasks' : 'Show completed tasks',
      icon: showCompleted ? <EyeOff size={16} /> : <Eye size={16} />,
      onSelect: () => updateProject(id, { showCompleted: !showCompleted }),
    },
    ...(shared ? ['separator' as const, { note: 'This setting is synced to everyone on this project.' }] : []),
  ];
  const current = layouts.find((l) => l.v === project.view) ?? layouts[0];
  return (
    <div className={`page page-${project.view}`}>
      <header className="page-head">
        <div className="page-title">
          {project.isInbox ? <Inbox size={24} className="page-icon" /> : <Hash size={24} {...tint(project.color, 'page-icon')} />}
          <h1>{project.name}</h1>

          <span className="grow" />
          {!project.isInbox && (
            <button className="btn btn-quiet" aria-label="Share" onClick={() => openDialog((c) => <ShareDialog project={project} close={c} />, { label: 'Share project' })}>
              <Users size={16} /> <span className="btn-label">{shared ? `${d.members().get(id)?.length ?? 0} people` : 'Share'}</span>
            </button>
          )}
          <button className="btn btn-quiet" aria-label={`Layout: ${current.label}`} onClick={(e) => openMenu(e.currentTarget, displayMenu, 'end')}>
            {current.icon} <span className="btn-label">{current.label}</span>
            {showCompleted && <CheckCircle2 size={14} aria-label="Completed tasks are shown" />}
          </button>
          <button className="icon-btn" aria-label="Project comments" title="Project comments" onClick={() => openDialog((c) => <ProjectComments project={project} close={c} />, { label: 'Project comments' })}>
            <MessageSquare size={17} />
            {comments > 0 && <span className="pip">{comments}</span>}
          </button>
          <button className="icon-btn" aria-label="Project actions" onClick={(e) => openMenu(e.currentTarget, projectMenu(project, d.me, !!membership?.favorite, shared), 'end')}>
            <MoreHorizontal size={18} />
          </button>
        </div>
        {project.description && <div className="page-desc"><Markdown text={project.description} /></div>}
      </header>
      {project.archivedAt && (
        <div className="archived-banner" role="status">
          <Archive size={17} />
          <span className="grow">This project is archived. Unarchive it to add tasks to it.</span>
          <button className="btn" onClick={() => { updateProject(id, { archivedAt: null }); toast(`Unarchived "${project.name}"`); }}>Unarchive</button>
        </div>
      )}
      {project.view === 'board' ? (
        <BoardLayout project={project} opts={opts} />
      ) : project.view === 'calendar' ? (
        <CalendarLayout readOnly={!!project.archivedAt} tasks={d.projectTasks(id)} place={{ projectId: id, sectionId: null, parentId: null }} />
      ) : (
        <ListLayout project={project} opts={opts} />
      )}
    </div>
  );
}
