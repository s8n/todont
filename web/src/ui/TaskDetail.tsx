// The task panel: everything about one task, opened beside the list.

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  AlarmClock, ArrowRightLeft, CalendarDays, ChevronRight, Clock, Flag, Hash, Inbox, MoreHorizontal, Repeat, Tag, Target, User, X,
} from 'lucide-react';
import { formatDue, parseDate, type Task } from '@todont/shared';
import { useData } from '../session';
import { addComment, addReminder, deleteComment, deleteReminder, uncompleteTask, completeTasks, updateTask } from '../actions';
import { openTask } from '../router';
import { get } from '../api';
import { Checkbox, AddTask, DndArea, TaskList, taskMenu, moveTo } from './tasks';
import { assigneeItems, dueOf, openDatePicker, openLabelPicker, openPriorityMenu, PRIORITY_NAMES, tint } from './pickers';
import { confirm, openMenu, prompt } from './overlay';
import { Markdown, InlineText } from './markdown';
import { CommentBox, CommentList } from './comments';
import { describeActivity, type ActivityRow } from './activity';
import { toast } from './toasts';

function Title({ task }: { task: Task }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(task.title);
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [text, editing]);
  // Follow edits from elsewhere, but never while the field is open: that would throw away what is being typed.
  useEffect(() => {
    if (!editing) setText(task.title);
  }, [task.title, editing]);
  const save = () => {
    setEditing(false);
    const next = text.replace(/\n/g, ' ').trim();
    if (next && next !== task.title) updateTask(task.id, { title: next });
    else setText(task.title);
  };
  if (!editing) {
    return (
      <h1 className={`detail-title${task.completedAt ? ' is-done' : ''}`} tabIndex={0} onClick={() => setEditing(true)} onKeyDown={(e) => e.key === 'Enter' && setEditing(true)}>
        <span className="strike"><InlineText text={task.title} /></span>
      </h1>
    );
  }
  return (
    <textarea
      ref={ref}
      className="detail-title-input"
      autoFocus
      rows={1}
      value={text}
      aria-label="Task name"
      onChange={(e) => setText(e.target.value)}
      onBlur={save}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          save();
        } else if (e.key === 'Escape') {
          e.stopPropagation();
          setText(task.title);
          setEditing(false);
        }
      }}
    />
  );
}

function Description({ task }: { task: Task }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(task.description);
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [text, editing]);
  // Follow edits from elsewhere, but never while the field is open: that would throw away what is being typed.
  useEffect(() => {
    if (!editing) setText(task.description);
  }, [task.description, editing]);
  const save = () => {
    setEditing(false);
    if (text !== task.description) updateTask(task.id, { description: text });
  };
  if (!editing) {
    return (
      <div className={`detail-desc${task.description ? '' : ' is-empty'}`} tabIndex={0} onClick={(e) => !(e.target as Element).closest('a') && setEditing(true)} onKeyDown={(e) => e.key === 'Enter' && setEditing(true)}>
        {task.description ? <Markdown text={task.description} /> : 'Add a description'}
      </div>
    );
  }
  return (
    <textarea
      ref={ref}
      className="detail-desc-input"
      autoFocus
      value={text}
      aria-label="Description"
      onChange={(e) => setText(e.target.value)}
      onBlur={save}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          setText(task.description);
          setEditing(false);
        } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) save();
      }}
    />
  );
}

function reminderLabel(r: { kind: string; at: string | null; minutesBefore: number | null }, today: string): string {
  if (r.kind === 'at' && r.at) return formatDue(r.at.slice(0, 10), today, r.at.slice(11));
  const m = r.minutesBefore ?? 0;
  if (m === 0) return 'When it is due';
  if (m % 1440 === 0) return `${m / 1440} day${m === 1440 ? '' : 's'} before`;
  if (m % 60 === 0) return `${m / 60} hour${m === 60 ? '' : 's'} before`;
  return `${m} minutes before`;
}

function Field({ icon, label, children, onClick, onClear, unset }: { icon: React.ReactNode; label: string; children: React.ReactNode; onClick: (e: React.MouseEvent<HTMLButtonElement>) => void; onClear?: () => void; unset?: boolean }) {
  return (
    <div className="detail-field">
      <span className="detail-label">{label}</span>
      <button className={`detail-value${unset ? ' is-unset' : ''}`} onClick={onClick}>
        {icon}
        <span className="grow">{children}</span>
      </button>
      {onClear && <button className="icon-btn" aria-label={`Clear ${label.toLowerCase()}`} onClick={onClear}><X size={14} /></button>}
    </div>
  );
}

function TaskActivity({ taskId }: { taskId: string }) {
  const d = useData();
  const [rows, setRows] = useState<ActivityRow[] | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    let live = true;
    get<{ activity: ActivityRow[] }>(`/api/activity?taskId=${taskId}&limit=30`)
      .then((r) => live && setRows(r.activity))
      .catch(() => live && setRows([]));
    return () => {
      live = false;
    };
  }, [open, taskId]);
  return (
    <div className="detail-activity">
      <button className="btn btn-quiet" aria-expanded={open} onClick={() => setOpen(!open)}>
        <ChevronRight size={14} className={open ? 'rot' : ''} /> History
      </button>
      {open && (
        <ul className="history">
          {rows === null && <li className="muted">Loading…</li>}
          {rows?.length === 0 && <li className="muted">Nothing recorded, or the server can't be reached.</li>}
          {rows?.map((r) => (
            <li key={r.id}>
              <span>{d.user(r.userId)?.name ?? 'Someone'} {describeActivity(r, d).verb}</span>
              <time>{new Date(r.at).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</time>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function TaskDetail({ id }: { id: string }) {
  const d = useData();
  const task = d.task(id);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !(e.target as Element).closest?.('input, textarea')) openTask(null);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
  if (!task) {
    return (
      <aside className="detail">
        <div className="detail-bar"><span className="grow" /><button className="icon-btn" aria-label="Close" onClick={() => openTask(null)}><X size={18} /></button></div>
        <div className="empty"><h2>This task isn't here any more</h2><p>It was deleted, or moved somewhere you can't see.</p></div>
      </aside>
    );
  }
  const project = d.project(task.projectId);
  const section = d.section(task.sectionId);
  const parent = d.task(task.parentId);
  const subs = d.children(task.id);
  const comments = d.taskComments(task.id);
  const reminders = d.reminders(task.id);
  const shared = d.isShared(task.projectId);
  const set = (f: Partial<Task>) => updateTask(task.id, f);
  const due = task.dueDate ? formatDue(task.dueDate, d.today, task.dueTime) : null;

  const reminderMenu = (anchor: Element) =>
    openMenu(anchor, [
      ...[0, 10, 30, 60, 1440].map((m) => ({ label: reminderLabel({ kind: 'before', at: null, minutesBefore: m }, d.today), onSelect: () => addReminder(task.id, { kind: 'before', minutesBefore: m }) })),
      'separator',
      {
        label: 'At a set time…',
        onSelect: async () => {
          const text = await prompt({ title: 'Remind me at', placeholder: 'tomorrow 9am', action: 'Set reminder' });
          if (!text) return;
          const m = parseDate(text, d.today);
          if (!m?.date) return toast("That doesn't read as a date and time", { kind: 'error' });
          addReminder(task.id, { kind: 'at', at: `${m.date}T${m.time ?? '09:00'}` });
        },
      },
    ]);

  return (
    <aside className="detail" aria-label="Task">
      <div className="detail-bar">
        <button className="crumb" onClick={() => void moveTo([task.id])} title="Move to another project">
          {project?.isInbox ? <Inbox size={15} /> : <Hash size={15} {...tint(project?.color ?? 'charcoal')} />}
          {project?.name}
          {section && <span className="muted">/ {section.name}</span>}
        </button>
        <span className="grow" />
        <button className="icon-btn" aria-label="More actions" onClick={(e) => openMenu(e.currentTarget, taskMenu(task, e.currentTarget, {}), 'end')}><MoreHorizontal size={18} /></button>
        <button className="icon-btn" aria-label="Close" onClick={() => openTask(null)}><X size={18} /></button>
      </div>
      <div className="detail-scroll">
        {parent && (
          <button className="crumb crumb-parent" onClick={() => openTask(parent.id)}>
            <ArrowRightLeft size={13} /> Subtask of <InlineText text={parent.title} />
          </button>
        )}
        <div className="detail-main">
          <Checkbox task={task} onToggle={() => (task.completedAt ? uncompleteTask(task.id) : completeTasks([task.id]))} />
          <div className="grow">
            <Title task={task} />
            <Description task={task} />
          </div>
        </div>

        <div className="detail-fields">
          <Field icon={<CalendarDays size={15} />} label="Date" unset={!task.dueDate} onClick={(e) => openDatePicker(e.currentTarget, dueOf(task), set)} onClear={task.dueDate ? () => set({ dueDate: null, dueTime: null, recurrence: null }) : undefined}>
            <span className={task.dueDate && task.dueDate < d.today && !task.completedAt ? 'is-overdue' : ''}>{due ?? 'No date'}</span>
            {task.recurrence && <span className="muted"> <Repeat size={12} /> {task.recurrence.text}</span>}
          </Field>
          <Field icon={<Target size={15} />} label="Deadline" unset={!task.deadline} onClick={(e) => openDatePicker(e.currentTarget, { dueDate: task.deadline, dueTime: null, recurrence: null }, (v) => set({ deadline: v.dueDate }), true)} onClear={task.deadline ? () => set({ deadline: null }) : undefined}>
            {task.deadline ? formatDue(task.deadline, d.today) : 'None'}
          </Field>
          <Field icon={<Flag size={15} className={`p${task.priority}`} fill={task.priority < 4 ? 'currentColor' : 'none'} />} label="Priority" unset={task.priority === 4} onClick={(e) => openPriorityMenu(e.currentTarget, task.priority, (p) => set({ priority: p }))}>
            {PRIORITY_NAMES[task.priority]}
          </Field>
          <Field icon={<Tag size={15} />} label="Labels" unset={!task.labels.length} onClick={(e) => openLabelPicker(e.currentTarget, task.labels, (labels) => set({ labels }))}>
            {task.labels.length ? task.labels.join(', ') : 'None'}
          </Field>
          <Field
            icon={<Clock size={15} />}
            label="Duration"
            unset={!task.durationMin}
            onClick={(e) =>
              openMenu(e.currentTarget, [15, 30, 45, 60, 90, 120, 240].map((m) => ({ label: m < 60 ? `${m} minutes` : `${m / 60} hour${m === 60 ? '' : 's'}`, checked: task.durationMin === m, onSelect: () => set({ durationMin: m }) })))
            }
            onClear={task.durationMin ? () => set({ durationMin: null }) : undefined}
          >
            {task.durationMin ? (task.durationMin < 60 ? `${task.durationMin} minutes` : `${+(task.durationMin / 60).toFixed(2)} hours`) : 'None'}
          </Field>
          {shared && (
            <Field icon={<User size={15} />} label="Assignee" unset={!task.assigneeId} onClick={(e) => openMenu(e.currentTarget, assigneeItems(task.projectId, task.assigneeId, (assigneeId) => set({ assigneeId })))}>
              {d.user(task.assigneeId)?.name ?? 'Nobody'}
            </Field>
          )}
          <div className="detail-field">
            <span className="detail-label">Reminders</span>
            <div className="detail-reminders">
              {reminders.map((r) => (
                <span key={r.id} className="chip chip-on">
                  <AlarmClock size={13} />
                  {reminderLabel(r, d.today)}
                  <span role="button" aria-label="Remove reminder" className="chip-x" onClick={async () => { if (await confirm({ title: 'Remove this reminder?', body: reminderLabel(r, d.today), action: 'Remove reminder', danger: true })) deleteReminder(r.id); }}><X size={12} /></span>
                </span>
              ))}
              <button className="chip" onClick={(e) => reminderMenu(e.currentTarget)}><AlarmClock size={13} /> Add reminder</button>
            </div>
          </div>
        </div>

        {/* Subtasks go one level deep: a subtask shows this only for subtasks it had from before. */}
        {(!task.parentId || subs.length > 0) && <section className="detail-section">
          <h2>Subtasks {subs.length > 0 && <span className="count">{subs.filter((s) => s.completedAt).length}/{subs.length}</span>}</h2>
          <DndArea>
            <TaskList tasks={subs} opts={{ sortable: true, showCompleted: true }} depth={0} containerId={`detail:${task.id}`} place={{ projectId: task.projectId, sectionId: task.sectionId, parentId: task.id }} />
          </DndArea>
          {!task.parentId && !project?.archivedAt && <AddTask place={{ projectId: task.projectId, sectionId: task.sectionId, parentId: task.id }} label="Add subtask" />}
        </section>}

        <section className="detail-section">
          <h2>Comments {comments.length > 0 && <span className="count">{comments.length}</span>}</h2>
          {comments.length > 0 && <CommentList comments={comments} onDelete={deleteComment} />}
          <CommentBox onSubmit={(content, att) => addComment({ taskId: task.id }, content, att)} />
        </section>
        <TaskActivity taskId={task.id} />
        {task.createdAt > 0 && <p className="detail-added">Added {new Date(task.createdAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</p>}
      </div>
    </aside>
  );
}
