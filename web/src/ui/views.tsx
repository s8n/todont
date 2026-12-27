// Views that cut across projects: Today, Upcoming, a filter, a label, search,
// and the Filters & Labels page.

import { useMemo, useState } from 'react';
import { Archive, ArrowDown, ArrowUp, CalendarDays, CalendarRange, Filter as FilterIcon, Hash, LayoutGrid, MoreHorizontal, Pencil, Plus, Search, Star, StarOff, Tag, Trash2 } from 'lucide-react';
import { addDays, bySortOrder, filterError, formatDue, parseFilter, plainText, weekday, type Filter, type Label, type Task } from '@todont/shared';
import { data, useData } from '../session';
import { deleteFilter, deleteLabel, placeOwned, saveFilter, saveLabel, updateProject, updateTasks } from '../actions';
import { navigate, onLinkClick, useLocation } from '../router';
import { AddTask, TaskList, type ListOptions } from './tasks';
import { CalendarLayout } from './project';
import { openDialog, openMenu, confirm, type MenuItem } from './overlay';
import { ColorSwatches, tint } from './pickers';
import { toast } from './toasts';

const CROSS: ListOptions = { showProject: true, flat: true };

/** Order for dated lists: time of day, then priority, then manual order. */
function byUrgency(a: Task, b: Task): number {
  return (
    (a.dueDate ?? '9').localeCompare(b.dueDate ?? '9') ||
    (a.dueTime ?? '99').localeCompare(b.dueTime ?? '99') ||
    a.priority - b.priority ||
    bySortOrder(a, b)
  );
}

function Empty({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="empty">
      <h2>{title}</h2>
      <p>{children}</p>
    </div>
  );
}

export function TodayView() {
  const d = useData();
  const inbox = d.inbox();
  const tasks = d.openTasks().filter((t) => t.dueDate && t.dueDate <= d.today).sort(byUrgency);
  const overdue = tasks.filter((t) => t.dueDate! < d.today);
  const today = tasks.filter((t) => t.dueDate === d.today);
  const place = { projectId: inbox?.id ?? '', sectionId: null, parentId: null };
  const date = new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
  return (
    <div className="page">
      <header className="page-head">
        <div className="page-title">
          <CalendarDays size={24} className="page-icon" />
          <h1>Today</h1>
          <span className="page-sub">{date}</span>
        </div>
      </header>
      {overdue.length > 0 && (
        <section className="section">
          <header className="section-head">
            <h2>Overdue</h2>
            <span className="count">{overdue.length}</span>
            <span className="grow" />
            {/* Recurring tasks keep their rule; only the day moves (as on Android). */}
            <button className="btn btn-quiet" onClick={() => updateTasks(overdue.filter((t) => !t.completedAt).map((t) => t.id), { dueDate: d.today })}>Move to today</button>
          </header>
          <TaskList tasks={overdue} opts={CROSS} containerId="overdue" />
        </section>
      )}
      <section className="section">
        {overdue.length > 0 && <header className="section-head"><h2>Today</h2>{today.length > 0 && <span className="count">{today.length}</span>}</header>}
        <TaskList tasks={today} opts={CROSS} containerId="today" />
        {!tasks.length && <Empty title="Nothing due today">Tasks with today's date show up here.</Empty>}
        <AddTask place={place} defaults={{ dueDate: d.today }} />
      </section>
    </div>
  );
}

export function UpcomingView() {
  const d = useData();
  const inbox = d.inbox();
  const [mode, setMode] = useState<'list' | 'calendar'>('list');
  const tasks = d.openTasks().filter((t) => t.dueDate);
  const place = { projectId: inbox?.id ?? '', sectionId: null, parentId: null };
  const days: string[] = [];
  for (let i = 0; i < 14; i++) days.push(addDays(d.today, i));
  const later = tasks.filter((t) => t.dueDate! > days[13]!).sort(byUrgency);
  const overdue = tasks.filter((t) => t.dueDate! < d.today).sort(byUrgency);
  const names = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  return (
    <div className={`page${mode === 'calendar' ? ' page-calendar' : ''}`}>
      <header className="page-head">
        <div className="page-title">
          <CalendarRange size={24} className="page-icon" />
          <h1>Upcoming</h1>
          <span className="grow" />
          <div className="segmented" role="group" aria-label="Layout">
            <button aria-pressed={mode === 'list'} onClick={() => setMode('list')}>List</button>
            <button aria-pressed={mode === 'calendar'} onClick={() => setMode('calendar')}>Calendar</button>
          </div>
        </div>
      </header>
      {mode === 'calendar' ? (
        <CalendarLayout tasks={d.openTasks()} />
      ) : (
        <>
          {overdue.length > 0 && (
            <section className="section">
              <header className="section-head"><h2>Overdue</h2><span className="count">{overdue.length}</span></header>
              <TaskList tasks={overdue} opts={CROSS} containerId="overdue" />
            </section>
          )}
          {days.map((day, i) => {
            const list = tasks.filter((t) => t.dueDate === day).sort(byUrgency);
            return (
              <section key={day} className="section">
                <header className="section-head">
                  <h2>
                    {+day.slice(8)} {new Date(`${day}T12:00`).toLocaleDateString(undefined, { month: 'short' })}
                    <span className="muted"> {i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : names[weekday(day)]}</span>
                  </h2>
                </header>
                <TaskList tasks={list} opts={CROSS} containerId={`day:${day}`} />
                <AddTask place={place} defaults={{ dueDate: day }} />
              </section>
            );
          })}
          {later.length > 0 && (
            <section className="section">
              <header className="section-head"><h2>Later</h2><span className="count">{later.length}</span></header>
              <TaskList tasks={later} opts={CROSS} containerId="later" />
            </section>
          )}
        </>
      )}
    </div>
  );
}

// ---- filters and labels -------------------------------------------------------------------

function FilterForm({ filter, close }: { filter?: Filter; close: () => void }) {
  const [name, setName] = useState(filter?.name ?? '');
  const [query, setQuery] = useState(filter?.query ?? '');
  const [color, setColor] = useState(filter?.color ?? 'charcoal');
  const error = query.trim() ? filterError(query) : null;
  return (
    <form
      className="form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!name.trim() || !query.trim() || error) return;
        const id = saveFilter(filter?.id ?? null, { name: name.trim(), query: query.trim(), color });
        close();
        if (!filter) navigate(`/filter/${id}`);
      }}
    >
      <h2>{filter ? 'Edit filter' : 'New filter'}</h2>
      <label className="field"><span>Name</span><input value={name} onChange={(e) => setName(e.target.value)} autoFocus placeholder="Urgent this week" /></label>
      <label className="field">
        <span>Query</span>
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="(p1 | p2) & 7 days" autoCapitalize="off" spellCheck={false} />
        {error ? <small className="field-error">{error}</small> : (
          <small className="muted">
            Combine terms with &amp; (and), | (or), ! (not). Try: today, overdue, no date, 7 days, p1, @label, #project, /section, assigned to: me,
            search: text. Commas make separate groups.
          </small>
        )}
      </label>
      <div className="field"><span>Color</span><ColorSwatches value={color} onChange={setColor} /></div>
      <div className="dialog-actions">
        <button type="button" className="btn" onClick={close}>Cancel</button>
        <button className="btn btn-primary" disabled={!name.trim() || !query.trim() || !!error}>{filter ? 'Save' : 'Add filter'}</button>
      </div>
    </form>
  );
}

function LabelForm({ label, close }: { label?: Label; close: () => void }) {
  const [name, setName] = useState(label?.name ?? '');
  const [color, setColor] = useState(label?.color ?? 'charcoal');
  return (
    <form
      className="form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!name.trim()) return;
        saveLabel(label?.id ?? null, { name: name.trim(), color });
        close();
      }}
    >
      <h2>{label ? 'Edit label' : 'New label'}</h2>
      <label className="field">
        <span>Name</span>
        <input value={name} onChange={(e) => setName(e.target.value)} autoFocus placeholder="waiting" />
        {label && name.trim() !== label.name && <small className="muted">Renaming changes the label on every task that has it.</small>}
      </label>
      <div className="field"><span>Color</span><ColorSwatches value={color} onChange={setColor} /></div>
      <div className="dialog-actions">
        <button type="button" className="btn" onClick={close}>Cancel</button>
        <button className="btn btn-primary" disabled={!name.trim()}>{label ? 'Save' : 'Add label'}</button>
      </div>
    </form>
  );
}

export const openFilterForm = (filter?: Filter) => openDialog((c) => <FilterForm filter={filter} close={c} />, { label: filter ? 'Edit filter' : 'New filter' });
export const openLabelForm = (label?: Label) => openDialog((c) => <LabelForm label={label} close={c} />, { label: label ? 'Edit label' : 'New label' });

/** Move up and Move down, for the order in lists and among the favorites. */
function orderItems(table: 'labels' | 'filters', all: { id: string; sortOrder: number }[], id: string): MenuItem[] {
  const at = all.findIndex((x) => x.id === id);
  const others = all.filter((x) => x.id !== id);
  return [
    ...(at > 0 ? [{ label: 'Move up', icon: <ArrowUp size={16} />, onSelect: () => placeOwned(table, id, others, at - 1) }] : []),
    ...(at >= 0 && at < all.length - 1 ? [{ label: 'Move down', icon: <ArrowDown size={16} />, onSelect: () => placeOwned(table, id, others, at + 1) }] : []),
  ];
}

function filterMenu(f: Filter): MenuItem[] {
  return [
    ...orderItems('filters', data().filters(), f.id),
    { label: 'Edit', icon: <Pencil size={16} />, onSelect: () => openFilterForm(f) },
    { label: f.favorite ? 'Remove from favorites' : 'Add to favorites', icon: f.favorite ? <StarOff size={16} /> : <Star size={16} />, onSelect: () => saveFilter(f.id, { favorite: !f.favorite }) },
    { label: 'Delete', icon: <Trash2 size={16} />, danger: true, onSelect: async () => { if (await confirm({ title: `Delete the filter "${f.name}"?`, body: 'Tasks are not affected.', action: 'Delete filter', danger: true })) { deleteFilter(f.id); navigate('/filters'); } } },
  ];
}

function labelMenu(l: Label): MenuItem[] {
  return [
    ...orderItems('labels', data().labels(), l.id),
    { label: 'Edit', icon: <Pencil size={16} />, onSelect: () => openLabelForm(l) },
    { label: l.favorite ? 'Remove from favorites' : 'Add to favorites', icon: l.favorite ? <StarOff size={16} /> : <Star size={16} />, onSelect: () => saveLabel(l.id, { favorite: !l.favorite }) },
    { label: 'Delete', icon: <Trash2 size={16} />, danger: true, onSelect: async () => { if (await confirm({ title: `Delete the label "${l.name}"?`, body: 'It is removed from every task that has it.', action: 'Delete label', danger: true })) { deleteLabel(l.id); navigate('/filters'); } } },
  ];
}

/** A label that is only on tasks so far gets its row when it is edited. */
function looseLabelMenu(name: string): MenuItem[] {
  return [
    { label: 'Edit', icon: <Pencil size={16} />, onSelect: () => { const id = saveLabel(null, { name }); openLabelForm(data().labels().find((l) => l.id === id)); } },
    { label: 'Add to favorites', icon: <Star size={16} />, onSelect: () => saveLabel(null, { name, favorite: true }) },
  ];
}

export function FiltersLabelsView() {
  const d = useData();
  const filters = d.filters();
  const labels = d.labels();
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const t of d.openTasks()) for (const l of t.labels) m.set(l, (m.get(l) ?? 0) + 1);
    return m;
  }, [d]);
  const loose = d.labelNames().filter((n) => !labels.some((l) => l.name === n));
  return (
    <div className="page">
      <header className="page-head"><div className="page-title"><LayoutGrid size={24} className="page-icon" /><h1>Filters &amp; Labels</h1></div></header>
      <section className="section">
        <header className="section-head">
          <h2>Filters</h2>
          <span className="grow" />
          <button className="btn btn-quiet" onClick={() => openFilterForm()}><Plus size={15} /> Add filter</button>
        </header>
        <ul className="rows">
          {filters.map((f) => (
            <li key={f.id}>
              <a href={`/filter/${f.id}`} onClick={onLinkClick} className="row-link">
                <FilterIcon size={16} {...tint(f.color)} />
                <span>{f.name}</span>
                <code className="muted">{f.query}</code>
              </a>
              <button className="icon-btn" aria-label={`Actions for ${f.name}`} onClick={(e) => openMenu(e.currentTarget, filterMenu(f), 'end')}><MoreHorizontal size={16} /></button>
            </li>
          ))}
        </ul>
        {!filters.length && <p className="muted">A filter is a saved search, such as "p1 &amp; today" or "@waiting &amp; #work".</p>}
      </section>
      <section className="section">
        <header className="section-head">
          <h2>Labels</h2>
          <span className="grow" />
          <button className="btn btn-quiet" onClick={() => openLabelForm()}><Plus size={15} /> Add label</button>
        </header>
        <ul className="rows">
          {labels.map((l) => (
            <li key={l.id}>
              <a href={`/label/${encodeURIComponent(l.name)}`} onClick={onLinkClick} className="row-link">
                <Tag size={16} {...tint(l.color)} />
                <span>{l.name}</span>
                <span className="count">{counts.get(l.name) ?? ''}</span>
              </a>
              <button className="icon-btn" aria-label={`Actions for ${l.name}`} onClick={(e) => openMenu(e.currentTarget, labelMenu(l), 'end')}><MoreHorizontal size={16} /></button>
            </li>
          ))}
          {loose.map((n) => (
            <li key={n}>
              <a href={`/label/${encodeURIComponent(n)}`} onClick={onLinkClick} className="row-link">
                <Tag size={16} className="c-charcoal" />
                <span>{n}</span>
                <span className="count">{counts.get(n) ?? ''}</span>
              </a>
              <button className="icon-btn" aria-label={`Actions for ${n}`} onClick={(e) => openMenu(e.currentTarget, looseLabelMenu(n), 'end')}><MoreHorizontal size={16} /></button>
            </li>
          ))}
        </ul>
        {!labels.length && !loose.length && <p className="muted">No labels yet. Type @name while adding a task to create one.</p>}
      </section>
    </div>
  );
}

export function FilterView({ id }: { id: string }) {
  const d = useData();
  const f = d.filter(id);
  const groups = useMemo(() => {
    if (!f) return null;
    try {
      const ctx = d.filterContext();
      return parseFilter(f.query).map((g) => ({ text: g.text, tasks: d.openTasks().filter((t) => g.test(t, ctx)).sort(byUrgency) }));
    } catch (e) {
      return (e as Error).message;
    }
  }, [d, f]);
  if (!f) return <div className="page"><Empty title="This filter isn't here">It may have been deleted.</Empty></div>;
  return (
    <div className="page">
      <header className="page-head">
        <div className="page-title">
          <FilterIcon size={24} {...tint(f.color, 'page-icon')} />
          <h1>{f.name}</h1>
          <span className="grow" />
          <button className="icon-btn" aria-label="Filter actions" onClick={(e) => openMenu(e.currentTarget, filterMenu(f), 'end')}><MoreHorizontal size={18} /></button>
        </div>
        <div className="page-desc"><code>{f.query}</code></div>
      </header>
      {typeof groups === 'string' ? (
        <Empty title="This filter's query has a mistake">{groups}. Edit the filter to fix it.</Empty>
      ) : (
        groups!.map((g, i) => (
          <section key={i} className="section">
            {groups!.length > 1 && <header className="section-head"><h2>{g.text}</h2><span className="count">{g.tasks.length}</span></header>}
            <TaskList tasks={g.tasks} opts={CROSS} containerId={`filter:${i}`} />
            {!g.tasks.length && <p className="muted">No open tasks match.</p>}
          </section>
        ))
      )}
    </div>
  );
}

export function LabelView({ name }: { name: string }) {
  const d = useData();
  const label = d.labels().find((l) => l.name === name);
  const tasks = d.openTasks().filter((t) => t.labels.includes(name)).sort(byUrgency);
  const inbox = d.inbox();
  return (
    <div className="page">
      <header className="page-head">
        <div className="page-title">
          <Tag size={24} {...tint(d.labelColor(name), 'page-icon')} />
          <h1>{name}</h1>
          <span className="grow" />
          {(label || tasks.length > 0) && <button className="icon-btn" aria-label="Label actions" onClick={(e) => openMenu(e.currentTarget, label ? labelMenu(label) : looseLabelMenu(name), 'end')}><MoreHorizontal size={18} /></button>}
        </div>
      </header>
      <TaskList tasks={tasks} opts={CROSS} containerId="label" />
      {!tasks.length && <Empty title="No open tasks have this label">Add @{name} to a task to see it here.</Empty>}
      <AddTask place={{ projectId: inbox?.id ?? '', sectionId: null, parentId: null }} defaults={{ labels: [name] }} />
    </div>
  );
}

export function SearchView() {
  const d = useData();
  const loc = useLocation();
  const q = loc.query.get('q') ?? '';
  const needle = q.trim().toLowerCase();
  const results = useMemo(() => {
    if (!needle) return { open: [], done: [] as Task[] };
    const hit = (t: Task) => plainText(t.title).toLowerCase().includes(needle) || t.description.toLowerCase().includes(needle) || t.labels.some((l) => l.toLowerCase().includes(needle));
    const all = d.tasks().filter(hit);
    return { open: all.filter((t) => !t.completedAt).sort(byUrgency), done: all.filter((t) => t.completedAt).sort((a, b) => b.completedAt! - a.completedAt!).slice(0, 50) };
  }, [d, needle]);
  return (
    <div className="page">
      <header className="page-head">
        <div className="page-title"><Search size={24} className="page-icon" /><h1>Search</h1></div>
        <input
          className="search-input"
          type="search"
          autoFocus
          value={q}
          placeholder="Search tasks, descriptions and labels"
          aria-label="Search"
          onChange={(e) => navigate(`/search?q=${encodeURIComponent(e.target.value)}`, { replace: true })}
        />
      </header>
      {needle && !results.open.length && !results.done.length && <Empty title={`Nothing matches "${q}"`}>Search looks at task names, descriptions and labels.</Empty>}
      {results.open.length > 0 && <TaskList tasks={results.open} opts={CROSS} containerId="search" />}
      {results.done.length > 0 && (
        <section className="section">
          <header className="section-head"><h2>Completed</h2><span className="count">{results.done.length}</span></header>
          <TaskList tasks={results.done} opts={{ ...CROSS, showCompleted: true }} containerId="search-done" />
        </section>
      )}
    </div>
  );
}

export { CalendarDays, formatDue };

/** Archived projects: out of the sidebar, still readable, and one click from coming back. */
export function ArchivedView() {
  const d = useData();
  const archived = d.projects().filter((p) => p.archivedAt).sort((a, b) => (b.archivedAt ?? 0) - (a.archivedAt ?? 0));
  return (
    <div className="page">
      <header className="page-head"><div className="page-title"><Archive size={24} className="page-icon" /><h1>Archived projects</h1></div></header>
      {archived.length ? (
        <ul className="rows archived-list">
          {archived.map((p) => (
            <li key={p.id}>
              <Hash size={17} {...tint(p.color)} />
              <a className="grow" href={`/project/${p.id}`} onClick={onLinkClick}>
                {p.name}
                <small className="muted">Archived {new Date(p.archivedAt!).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}</small>
              </a>
              <button className="btn" onClick={() => { updateProject(p.id, { archivedAt: null }); toast(`Unarchived "${p.name}"`); }}>Unarchive</button>
            </li>
          ))}
        </ul>
      ) : (
        <div className="empty"><h2>No archived projects</h2><p>Archive a project from its menu to tuck it away here.</p></div>
      )}
    </div>
  );
}
