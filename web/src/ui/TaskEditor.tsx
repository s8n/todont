// The inline editor for adding or editing a task. When adding, the title is
// read as Quick Add text: "milk tomorrow #shopping list p2" fills in the date,
// project and priority, and what was recognized is tinted in the field.

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { CalendarDays, Flag, Hash, Inbox, Tag, User, X } from 'lucide-react';
import { formatDue, parseQuickAdd, type QuickAddResult, type Span, type Task } from '@todont/shared';
import { useData } from '../session';
import { addTask, placeChanges, updateTask, type Place } from '../actions';
import { assigneeItems, dueOf, openDatePicker, openLabelPicker, openPriorityMenu, pickDestination, tint, type DueValue } from './pickers';
import { openMenu } from './overlay';
import { toast } from './toasts';

interface Props {
  /** Editing this task; leave out to add a new one. */
  task?: Task;
  /** Where a new task goes unless the text says otherwise. */
  place?: Place;
  /** Start values for a new task (e.g. today's date in the Today view). */
  defaults?: Partial<Task>;
  initialText?: string;
  onDone: () => void;
  /** After adding, stay open for the next one. */
  keepOpen?: boolean;
  /** Called with each task that was added. */
  onAdded?: (id: string) => void;
}

function Highlights({ text, spans }: { text: string; spans: Span[] }) {
  const out: React.ReactNode[] = [];
  let at = 0;
  spans.forEach((s, i) => {
    out.push(text.slice(at, s.start));
    out.push(<mark key={i} className={`qa qa-${s.kind}`}>{text.slice(s.start, s.end)}</mark>);
    at = s.end;
  });
  out.push(text.slice(at));
  return <>{out}</>;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** What the editor's values change about the task it opened with. */
function changedFields(was: Task, next: Partial<Task>): Partial<Task> {
  const out: Partial<Task> = {};
  // The editor trims the title, so an untouched title with stray spaces does not count as a change.
  if (next.title !== was.title.trim()) out.title = next.title;
  for (const k of ['description', 'priority', 'assigneeId'] as const) {
    if (!same(was[k], next[k])) (out as any)[k] = next[k];
  }
  if (!same([...was.labels].sort(), [...(next.labels ?? [])].sort())) out.labels = next.labels;
  // The date, time and repeat rule are picked together and only make sense together.
  if (!same(was.dueDate, next.dueDate) || !same(was.dueTime, next.dueTime) || !same(was.recurrence, next.recurrence)) {
    out.dueDate = next.dueDate ?? null;
    out.dueTime = next.dueTime ?? null;
    out.recurrence = next.recurrence ?? null;
  }
  // The place only when the user moved it.
  Object.assign(out, placeChanges(was, { projectId: next.projectId!, sectionId: next.sectionId ?? null, parentId: next.parentId ?? null }));
  return out;
}

export function TaskEditor({ task, place, defaults, initialText, onDone, keepOpen, onAdded }: Props) {
  const d = useData();
  const adding = !task;
  const inbox = d.inbox();
  const [text, setText] = useState(task?.title ?? initialText ?? '');
  const [description, setDescription] = useState(task?.description ?? '');
  const [where, setWhere] = useState<Place | null>(task ? { projectId: task.projectId, sectionId: task.sectionId, parentId: task.parentId } : null);
  const [due, setDue] = useState<DueValue | null>(task ? dueOf(task) : null);
  const [priority, setPriority] = useState<1 | 2 | 3 | 4 | null>(task?.priority ?? null);
  const [labels, setLabels] = useState<string[] | null>(task?.labels ?? null);
  const [assignee, setAssignee] = useState<string | null | undefined>(task ? task.assigneeId : undefined);
  const [ignore, setIgnore] = useState<string[]>([]);
  // The task as it was when the editor opened. Saving sends only what differs
  // from it, so a field changed on another device meanwhile is not reverted.
  const [opened] = useState(task);
  const inputRef = useRef<HTMLInputElement>(null);
  const mirrorRef = useRef<HTMLDivElement>(null);
  const descRef = useRef<HTMLTextAreaElement>(null);

  const base: Place = place ?? { projectId: inbox?.id ?? '', sectionId: null, parentId: null };
  const parsed: QuickAddResult | null = useMemo(() => {
    if (!adding) return null;
    return parseQuickAdd(text, {
      today: d.today,
      projects: [...(inbox ? [inbox] : []), ...d.projects().filter((p) => !p.archivedAt)],
      sections: d.allSections(),
      users: d.users(),
      defaultProjectId: (where ?? base).projectId,
      ignore,
    });
  }, [adding, text, d, where, base.projectId, ignore]);

  // What will be saved: an explicit choice beats what the text says, which beats the defaults.
  const eff = {
    place:
      where ??
      (parsed?.projectId
        ? { projectId: parsed.projectId, sectionId: parsed.sectionId, parentId: null }
        : parsed?.sectionId
          ? { ...base, sectionId: parsed.sectionId, parentId: null }
          : base),
    due: due ?? (parsed?.dueDate ? { dueDate: parsed.dueDate, dueTime: parsed.dueTime, recurrence: parsed.recurrence } : null) ??
      (defaults?.dueDate ? { dueDate: defaults.dueDate, dueTime: null, recurrence: null } : null),
    priority: priority ?? parsed?.priority ?? defaults?.priority ?? 4,
    labels: [...new Set([...(labels ?? defaults?.labels ?? []), ...(parsed?.labels ?? [])])],
    assignee: assignee !== undefined ? assignee : (parsed?.assigneeId ?? null),
    title: (parsed ? parsed.title : text).trim(),
  };
  const project = d.project(eff.place.projectId);
  const section = d.section(eff.place.sectionId);
  const shared = d.isShared(eff.place.projectId);

  useEffect(() => {
    inputRef.current?.focus();
    if (task) inputRef.current?.setSelectionRange(text.length, text.length);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useLayoutEffect(() => {
    const el = descRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [description]);
  const syncScroll = () => {
    if (mirrorRef.current && inputRef.current) mirrorRef.current.scrollLeft = inputRef.current.scrollLeft;
  };

  const fieldsFor = (title: string) => ({
    title,
    description,
    ...eff.place,
    ...(eff.due ?? { dueDate: null, dueTime: null, recurrence: null }),
    priority: eff.priority as 1 | 2 | 3 | 4,
    labels: eff.labels,
    assigneeId: eff.assignee,
  });

  const submit = () => {
    if (!eff.title) return;
    if (task && opened) {
      const changes = changedFields(opened, fieldsFor(eff.title));
      if (Object.keys(changes).length) updateTask(task.id, changes);
      onDone();
      return;
    }
    const id = addTask(
      { ...fieldsFor(eff.title), deadline: parsed?.deadline ?? null, durationMin: parsed?.durationMin ?? null },
      parsed?.reminders,
    );
    onAdded?.(id);
    if (!keepOpen) {
      onDone();
      return;
    }
    // Ready for the next one, in the same place.
    setText('');
    setDescription('');
    setDue(null);
    setPriority(null);
    setLabels(null);
    setAssignee(undefined);
    setIgnore([]);
    inputRef.current?.focus();
  };

  // Pasting several lines adds one task per line.
  const onPaste = (e: React.ClipboardEvent) => {
    if (!adding) return;
    const lines = e.clipboardData.getData('text').split(/\r?\n/).map((l) => l.replace(/^\s*(?:[-*•]|\[[ x]?\])\s+/, '').trim()).filter(Boolean);
    if (lines.length < 2) return;
    e.preventDefault();
    for (const line of lines) {
      const id = addTask({ ...fieldsFor(line), deadline: null, durationMin: null });
      onAdded?.(id);
    }
    toast(`Added ${lines.length} tasks`);
    if (!keepOpen) onDone();
  };

  const forget = (kind: Span['kind']) => {
    const sp = parsed?.spans.filter((s) => s.kind === kind) ?? [];
    setIgnore((ig) => [...ig, ...sp.map((s) => text.slice(s.start, s.end))]);
  };
  const dueLabel = eff.due?.dueDate ? formatDue(eff.due.dueDate, d.today, eff.due.dueTime) : null;

  return (
    <form
      className="editor"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          onDone();
        } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          submit();
        }
      }}
    >
      <div className="editor-title">
        <div className="editor-mirror" ref={mirrorRef} aria-hidden="true">
          {parsed ? <Highlights text={text} spans={parsed.spans} /> : text}
        </div>
        <input
          ref={inputRef}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            requestAnimationFrame(syncScroll);
          }}
          onScroll={syncScroll}
          onPaste={onPaste}
          placeholder={adding ? 'Task name' : 'Task name'}
          aria-label="Task name"
          autoComplete="off"
          enterKeyHint="done"
        />
      </div>
      <textarea
        ref={descRef}
        className="editor-desc"
        rows={1}
        value={description}
        onChange={(e) => setDescription(e.target.value)}
        placeholder="Description"
        aria-label="Description"
      />
      <div className="editor-chips">
        <button
          type="button"
          className={`chip${dueLabel ? ' chip-on' : ''}${eff.due?.dueDate && eff.due.dueDate < d.today ? ' chip-overdue' : ''}`}
          onClick={(e) => openDatePicker(e.currentTarget, eff.due ?? { dueDate: null, dueTime: null, recurrence: null }, (v) => { setDue(v); if (parsed?.dueDate) forget('date'); })}
        >
          <CalendarDays size={15} />
          {dueLabel ?? 'Date'}
          {eff.due?.recurrence && <span className="chip-note">{eff.due.recurrence.text}</span>}
          {dueLabel && (
            <span
              role="button"
              aria-label="Remove date"
              className="chip-x"
              onClick={(e) => {
                e.stopPropagation();
                setDue({ dueDate: null, dueTime: null, recurrence: null });
                forget('date');
              }}
            >
              <X size={13} />
            </span>
          )}
        </button>
        <button type="button" className={`chip${eff.priority < 4 ? ' chip-on' : ''}`} onClick={(e) => openPriorityMenu(e.currentTarget, eff.priority, (p) => { setPriority(p); forget('priority'); })}>
          <Flag size={15} className={`p${eff.priority}`} fill={eff.priority < 4 ? 'currentColor' : 'none'} />
          {eff.priority < 4 ? `P${eff.priority}` : 'Priority'}
        </button>
        <button type="button" className={`chip${eff.labels.length ? ' chip-on' : ''}`} onClick={(e) => openLabelPicker(e.currentTarget, eff.labels, (v) => { setLabels(v); forget('label'); })}>
          <Tag size={15} />
          {eff.labels.length ? eff.labels.join(', ') : 'Labels'}
        </button>
        {shared && (
          <button type="button" className={`chip${eff.assignee ? ' chip-on' : ''}`} onClick={(e) => openMenu(e.currentTarget, assigneeItems(eff.place.projectId, eff.assignee, setAssignee))}>
            <User size={15} />
            {eff.assignee ? (d.user(eff.assignee)?.name ?? 'Someone') : 'Assign'}
          </button>
        )}
      </div>
      <div className="editor-foot">
        <button
          type="button"
          className="chip chip-quiet"
          disabled={!!eff.place.parentId}
          title={eff.place.parentId ? 'A subtask stays with its parent' : 'Choose a project'}
          onClick={async () => {
            const p = await pickDestination(adding ? 'Add to' : 'Move to');
            if (p) {
              setWhere(p);
              forget('project');
              forget('section');
            }
            inputRef.current?.focus();
          }}
        >
          {project?.isInbox ? <Inbox size={15} /> : <Hash size={15} {...tint(project?.color ?? 'charcoal')} />}
          {project?.name ?? 'Inbox'}
          {section && <span className="chip-note">/ {section.name}</span>}
        </button>
        <span className="grow" />
        <button type="button" className="btn" onClick={onDone}>Cancel</button>
        <button className="btn btn-primary" disabled={!eff.title}>{adding ? 'Add task' : 'Save'}</button>
      </div>
    </form>
  );
}
