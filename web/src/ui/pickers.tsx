// Small choosers used from several places: a date, a destination project,
// labels, priority, color.

import { useMemo, useRef, useState } from 'react';
import { CalendarDays, CalendarX, ChevronLeft, ChevronRight, Flag, Hash, Inbox, Palette, Repeat, Sofa, Sun, Sunrise, X } from 'lucide-react';
import {
  bySortOrder,
  plainText,
  addDays,
  addMonths,
  formatDue,
  parseDate,
  parts,
  PROJECT_COLORS,
  startOfWeek,
  weekday,
  ymd,
  type Recurrence,
  type Task,
} from '@todont/shared';
import { data, useData } from '../session';
import { openDialog, openMenu, openPopover, type MenuItem } from './overlay';
import { moveTasks, type Place } from '../actions';

export interface DueValue {
  dueDate: string | null;
  dueTime: string | null;
  recurrence: Recurrence | null;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

export function DatePicker({ value, onChange, close, dateOnly }: { value: DueValue; onChange: (v: DueValue) => void; close: () => void; dateOnly?: boolean }) {
  const d = useData();
  const today = d.today;
  const [text, setText] = useState('');
  const [month, setMonth] = useState(() => (value.dueDate ?? today).slice(0, 7) + '-01');
  const parsed = text.trim() ? parseDate(text, today) : null;
  const weekStart = d.settings.weekStart ?? 0;

  const pick = (v: Partial<DueValue>, keepOpen = false) => {
    onChange({ ...value, ...v });
    if (!keepOpen) close();
  };
  const setDate = (date: string | null) =>
    // Picking a plain date keeps the time and the repeat rule that were set.
    pick(date ? { dueDate: date } : { dueDate: null, dueTime: null, recurrence: null });

  const sat = (() => {
    const s = addDays(startOfWeek(today), 5);
    return s <= today ? addDays(s, 7) : s;
  })();
  const quick: { label: string; date: string | null; icon: React.ReactNode }[] = [
    { label: 'Today', date: today, icon: <Sun size={16} /> },
    { label: 'Tomorrow', date: addDays(today, 1), icon: <Sunrise size={16} /> },
    { label: 'This weekend', date: sat, icon: <Sofa size={16} /> },
    { label: 'Next week', date: addDays(startOfWeek(today), 7), icon: <CalendarDays size={16} /> },
    { label: 'No date', date: null, icon: <CalendarX size={16} /> },
  ];

  const { y, m } = parts(month);
  const first = ymd(y, m, 1);
  const lead = (weekday(first) - weekStart + 7) % 7;
  const cells: (string | null)[] = [];
  for (let i = 0; i < lead; i++) cells.push(null);
  for (let day = first; day.slice(0, 7) === first.slice(0, 7); day = addDays(day, 1)) cells.push(day);

  return (
    <div className="datepicker">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (parsed) pick({ dueDate: parsed.date, dueTime: dateOnly ? null : parsed.time, recurrence: dateOnly ? null : parsed.recurrence });
        }}
      >
        <input
          autoFocus
          className="datepicker-input"
          placeholder={dateOnly ? 'fri, 24 dec, in 2 weeks' : 'tomorrow 5pm, every monday'}
          value={text}
          onChange={(e) => setText(e.target.value)}
          aria-label="Type a date"
        />
        {text.trim() && (
          <div className={`datepicker-preview${parsed ? '' : ' muted'}`}>
            {parsed?.date ? (
              <button className="link-button">
                {formatDue(parsed.date, today, dateOnly ? null : parsed.time)}
                {parsed.recurrence && !dateOnly ? `, repeats ${parsed.recurrence.text}` : ''}
              </button>
            ) : (
              "That doesn't read as a date"
            )}
          </div>
        )}
      </form>
      <div className="datepicker-quick">
        {quick.map((q) => (
          <button key={q.label} className="menu-item" onClick={() => setDate(q.date)}>
            <span className="menu-icon">{q.icon}</span>
            <span className="menu-label">{q.label}</span>
            {q.date && <span className="menu-hint">{['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][weekday(q.date)]}</span>}
          </button>
        ))}
      </div>
      <div className="cal">
        <div className="cal-head">
          <span>{MONTHS[m - 1]} {y}</span>
          <span>
            <button className="icon-btn" aria-label="Previous month" onClick={() => setMonth(addMonths(month, -1))}><ChevronLeft size={16} /></button>
            <button className="icon-btn" aria-label="Next month" onClick={() => setMonth(addMonths(month, 1))}><ChevronRight size={16} /></button>
          </span>
        </div>
        <div className="cal-grid">
          {WEEKDAYS.map((_, i) => <span key={i} className="cal-dow">{WEEKDAYS[(i + weekStart) % 7]}</span>)}
          {cells.map((day, i) =>
            day ? (
              <button
                key={i}
                className={`cal-day${day === today ? ' is-today' : ''}${day === value.dueDate ? ' is-selected' : ''}${day < today ? ' is-past' : ''}`}
                onClick={() => setDate(day)}
              >
                {+day.slice(8)}
              </button>
            ) : (
              <span key={i} />
            ),
          )}
        </div>
      </div>
      {!dateOnly && (
        <div className="datepicker-extra">
          <label className="inline-field">
            <span>Time</span>
            <input
              type="time"
              value={value.dueTime ?? ''}
              onChange={(e) => pick({ dueTime: e.target.value || null, dueDate: value.dueDate ?? today }, true)}
            />
            {value.dueTime && <button className="icon-btn" aria-label="Remove time" onClick={() => pick({ dueTime: null }, true)}><X size={14} /></button>}
          </label>
          {value.recurrence && (
            <div className="inline-field">
              <Repeat size={14} />
              <span className="grow">{value.recurrence.text}</span>
              <button className="icon-btn" aria-label="Stop repeating" onClick={() => pick({ recurrence: null }, true)}><X size={14} /></button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function openDatePicker(anchor: Element, value: DueValue, onChange: (v: DueValue) => void, dateOnly = false): void {
  openPopover(anchor, (close) => <DatePicker value={value} onChange={onChange} close={close} dateOnly={dateOnly} />);
}

export function dueOf(t: Pick<Task, 'dueDate' | 'dueTime' | 'recurrence'>): DueValue {
  return { dueDate: t.dueDate, dueTime: t.dueTime, recurrence: t.recurrence };
}

// ---- destination -------------------------------------------------------------------

function DestinationList({ title, onPick, close }: { title: string; onPick: (p: Place) => void; close: () => void }) {
  const d = useData();
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const rows = useMemo(() => {
    const out: { key: string; label: string; place: Place; depth: number; color: string; inbox?: boolean }[] = [];
    const inbox = d.inbox();
    const projects = [...(inbox ? [inbox] : []), ...d.projects().filter((p) => !p.archivedAt)];
    const needle = q.trim().toLowerCase();
    for (const p of projects) {
      const sections = d.sections(p.id);
      const pMatch = !needle || p.name.toLowerCase().includes(needle);
      const sMatches = sections.filter((s) => !needle || pMatch || s.name.toLowerCase().includes(needle));
      if (!pMatch && !sMatches.length) continue;
      out.push({ key: p.id, label: p.name, place: { projectId: p.id, sectionId: null, parentId: null }, depth: 0, color: p.color, inbox: p.isInbox });
      for (const s of sMatches) {
        out.push({ key: s.id, label: s.name, place: { projectId: p.id, sectionId: s.id, parentId: null }, depth: 1, color: p.color });
      }
    }
    return out;
  }, [d, q]);
  const choose = (i: number) => {
    const r = rows[i];
    if (!r) return;
    // Answer before closing: closing without an answer counts as canceling.
    onPick(r.place);
    close();
  };
  return (
    <div className="dest">
      <h2>{title}</h2>
      <input
        autoFocus
        placeholder="Type a project or section name"
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setActive(0);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            const n = Math.min(Math.max(active + (e.key === 'ArrowDown' ? 1 : -1), 0), rows.length - 1);
            setActive(n);
            listRef.current?.children[n]?.scrollIntoView({ block: 'nearest' });
          } else if (e.key === 'Enter') {
            e.preventDefault();
            choose(active);
          }
        }}
      />
      <div className="dest-list" ref={listRef} role="listbox">
        {rows.map((r, i) => (
          <button
            key={r.key}
            role="option"
            aria-selected={i === active}
            className={`dest-row${i === active ? ' is-active' : ''}${r.depth ? ' is-section' : ''}`}
            onMouseEnter={() => setActive(i)}
            onClick={() => choose(i)}
          >
            {r.depth === 0 ? (r.inbox ? <Inbox size={16} /> : <Hash size={16} {...tint(r.color)} />) : <span className="dest-indent" />}
            <span>{r.label}</span>
          </button>
        ))}
        {!rows.length && <p className="muted pad">No project or section matches "{q}".</p>}
      </div>
    </div>
  );
}

/** Ask where tasks should go. Resolves null when canceled. */
export function pickDestination(title: string): Promise<Place | null> {
  return new Promise((resolve) => {
    let done = false;
    openDialog(
      (close) => (
        <DestinationList
          title={title}
          close={close}
          onPick={(p) => {
            done = true;
            resolve(p);
          }}
        />
      ),
      { label: title, onClose: () => !done && resolve(null) },
    );
  });
}

function ParentList({ task, close }: { task: Task; close: () => void }) {
  const d = useData();
  const [q, setQ] = useState('');
  const needle = q.trim().toLowerCase();
  const rows = d.projectTasks(task.projectId)
    .filter((t) => !t.completedAt && !t.parentId && t.id !== task.id && plainText(t.title).toLowerCase().includes(needle))
    .sort(bySortOrder);
  const choose = (parent: Task | null) => {
    close();
    if ((parent?.id ?? null) !== task.parentId) moveTasks([task.id], { projectId: task.projectId, sectionId: parent ? parent.sectionId : task.sectionId, parentId: parent?.id ?? null });
  };
  return (
    <div className="dest">
      <h2>{task.parentId ? 'Parent task' : 'Make subtask of'}</h2>
      <input
        autoFocus
        placeholder="Type a task name"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return;
          e.preventDefault();
          if (needle && rows[0]) choose(rows[0]);
        }}
      />
      <div className="dest-list">
        {task.parentId && !needle && <button className="dest-row" onClick={() => choose(null)}><span>No parent task</span></button>}
        {rows.map((t) => (
          <button key={t.id} className={`dest-row${t.id === task.parentId ? ' is-active' : ''}`} onClick={() => choose(t)}><span>{plainText(t.title)}</span></button>
        ))}
        {!rows.length && <p className="muted pad">{needle ? `No task matches "${q}".` : 'No other tasks in this project.'}</p>}
      </div>
    </div>
  );
}

/** Put a task under another one of its project, or back at the top level. */
export function pickParent(task: Task): void {
  openDialog((close) => <ParentList task={task} close={close} />, { label: task.parentId ? 'Parent task' : 'Make subtask of' });
}

// ---- labels, priority, color ---------------------------------------------------

export function LabelPicker({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const d = useData();
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(value);
  const clean = q.trim().replace(/^@/, '').replace(/\s+/g, '_');
  const names = d.labelNames().filter((n) => n.toLowerCase().includes(clean.toLowerCase()));
  const toggle = (name: string) => {
    const next = sel.includes(name) ? sel.filter((x) => x !== name) : [...sel, name];
    setSel(next);
    onChange(next);
  };
  return (
    <div className="labelpicker">
      <input
        autoFocus
        placeholder="Find or create a label"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && clean) {
            e.preventDefault();
            toggle(names.find((n) => n.toLowerCase() === clean.toLowerCase()) ?? clean);
            setQ('');
          }
        }}
      />
      <div className="menu">
        {names.map((n) => (
          <label key={n} className="menu-item">
            <input type="checkbox" checked={sel.includes(n)} onChange={() => toggle(n)} />
            <span {...tint(d.labelColor(n), 'label-dot')} />
            <span className="menu-label">{n}</span>
          </label>
        ))}
        {clean && !names.some((n) => n.toLowerCase() === clean.toLowerCase()) && (
          <button className="menu-item" onClick={() => { toggle(clean); setQ(''); }}>
            <span className="menu-label">Create "{clean}"</span>
          </button>
        )}
        {!names.length && !clean && <p className="muted pad">No labels yet. Type a name to create one.</p>}
      </div>
    </div>
  );
}

export function openLabelPicker(anchor: Element, value: string[], onChange: (v: string[]) => void): void {
  openPopover(anchor, () => <LabelPicker value={value} onChange={onChange} />);
}

export const PRIORITY_NAMES: Record<number, string> = { 1: 'Priority 1', 2: 'Priority 2', 3: 'Priority 3', 4: 'No priority' };

export function priorityItems(current: number | null, onPick: (p: 1 | 2 | 3 | 4) => void): MenuItem[] {
  return ([1, 2, 3, 4] as const).map((p) => ({
    label: PRIORITY_NAMES[p]!,
    icon: <Flag size={16} className={`p${p}`} fill={p < 4 ? 'currentColor' : 'none'} />,
    checked: current === p,
    hint: String(p),
    onSelect: () => onPick(p),
  }));
}

export function openPriorityMenu(anchor: Element, current: number | null, onPick: (p: 1 | 2 | 3 | 4) => void): void {
  openMenu(anchor, priorityItems(current, onPick));
}

/**
 * A project, filter or label color as props: a named color uses its class, a
 * custom one (#rrggbb) an inline color. `extra` holds any other classes.
 */
export function tint(color: string | null | undefined, extra = ''): { className?: string; style?: React.CSSProperties } {
  const c = color ?? 'charcoal';
  if (/^#[0-9a-f]{6}$/i.test(c)) return { className: extra || undefined, style: { color: c } };
  return { className: `${extra ? extra + ' ' : ''}c-${c}` };
}

export function ColorSwatches({ value, onChange }: { value: string; onChange: (c: string) => void }) {
  const custom = /^#[0-9a-f]{6}$/i.test(value);
  return (
    <div className="swatches" role="radiogroup" aria-label="Color">
      {PROJECT_COLORS.map((c) => (
        <button
          key={c}
          type="button"
          role="radio"
          aria-checked={value === c}
          aria-label={c}
          title={c}
          className={`swatch bg-${c}${value === c ? ' is-selected' : ''}`}
          onClick={() => onChange(c)}
        />
      ))}
      {/* Any other color, through the browser's own picker. */}
      <label
        className={`swatch swatch-custom${custom ? ' is-selected' : ''}`}
        style={custom ? { background: value } : undefined}
        title="Custom color"
      >
        {!custom && <Palette size={15} />}
        <input type="color" aria-label="Custom color" value={custom ? value : '#7c7c8a'} onChange={(e) => onChange(e.target.value)} />
      </label>
    </div>
  );
}

export function assigneeItems(projectId: string, current: string | null, onPick: (userId: string | null) => void): MenuItem[] {
  const d = data();
  return [
    { label: 'Nobody', checked: !current, onSelect: () => onPick(null) },
    ...d.canAssign(projectId).map((u) => ({ label: u.id === d.me ? `${u.name} (you)` : u.name, checked: current === u.id, onSelect: () => onPick(u.id) })),
  ];
}
