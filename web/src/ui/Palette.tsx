// The command palette: jump to a project, find a task, run an action.

import { tint } from './pickers';
import { useMemo, useRef, useState } from 'react';
import { Activity, CalendarDays, CalendarRange, CheckSquare, Filter as FilterIcon, Hash, Inbox, LayoutGrid, Plus, Search, Settings, Tag } from 'lucide-react';
import { plainText } from '@todont/shared';
import { useData } from '../session';
import { navigate, openTask } from '../router';
import { openDialog } from './overlay';
import { openQuickAdd } from './QuickAdd';

interface Entry {
  key: string;
  label: string;
  hint?: string;
  icon: React.ReactNode;
  run: () => void;
}

function PaletteBody({ close }: { close: () => void }) {
  const d = useData();
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const entries = useMemo((): Entry[] => {
    const go = (path: string) => () => navigate(path);
    const base: Entry[] = [
      { key: 'add', label: 'Add task', icon: <Plus size={16} />, hint: 'Q', run: () => openQuickAdd() },
      { key: 'inbox', label: 'Inbox', icon: <Inbox size={16} />, run: go('/inbox') },
      { key: 'today', label: 'Today', icon: <CalendarDays size={16} />, run: go('/today') },
      { key: 'upcoming', label: 'Upcoming', icon: <CalendarRange size={16} />, run: go('/upcoming') },
      { key: 'filters', label: 'Filters & Labels', icon: <LayoutGrid size={16} />, run: go('/filters') },
      { key: 'activity', label: 'Activity', icon: <Activity size={16} />, run: go('/activity') },
      { key: 'settings', label: 'Settings', icon: <Settings size={16} />, run: go('/settings') },
      ...d.projects().filter((p) => !p.archivedAt).map((p) => ({ key: p.id, label: p.name, icon: <Hash size={16} {...tint(p.color)} />, hint: 'Project', run: go(`/project/${p.id}`) })),
      ...d.filters().map((f) => ({ key: f.id, label: f.name, icon: <FilterIcon size={16} {...tint(f.color)} />, hint: 'Filter', run: go(`/filter/${f.id}`) })),
      ...d.labelNames().map((n) => ({ key: `l:${n}`, label: n, icon: <Tag size={16} {...tint(d.labelColor(n))} />, hint: 'Label', run: go(`/label/${encodeURIComponent(n)}`) })),
    ];
    const needle = q.trim().toLowerCase();
    if (!needle) return base.slice(0, 7 + 8);
    const nav = base.filter((e) => e.label.toLowerCase().includes(needle));
    const tasks: Entry[] = d
      .openTasks()
      .filter((t) => plainText(t.title).toLowerCase().includes(needle) || t.description.toLowerCase().includes(needle))
      .slice(0, 20)
      .map((t) => ({ key: t.id, label: plainText(t.title), hint: d.project(t.projectId)?.name, icon: <CheckSquare size={16} />, run: () => { navigate(`/project/${t.projectId}`); openTask(t.id); } }));
    return [...nav, ...tasks, { key: 'search', label: `Search everything for "${q.trim()}"`, icon: <Search size={16} />, run: go(`/search?q=${encodeURIComponent(q.trim())}`) }];
  }, [d, q]);
  const choose = (i: number) => {
    const e = entries[i];
    if (!e) return;
    close();
    e.run();
  };
  return (
    <div className="palette">
      <input
        autoFocus
        value={q}
        placeholder="Go to a project, find a task, or run a command"
        aria-label="Search or run a command"
        onChange={(e) => {
          setQ(e.target.value);
          setActive(0);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            const n = (active + (e.key === 'ArrowDown' ? 1 : -1) + entries.length) % entries.length;
            setActive(n);
            listRef.current?.children[n]?.scrollIntoView({ block: 'nearest' });
          } else if (e.key === 'Enter') {
            e.preventDefault();
            choose(active);
          }
        }}
      />
      <div className="palette-list" ref={listRef} role="listbox">
        {entries.map((e, i) => (
          <button key={e.key} role="option" aria-selected={i === active} className={`palette-row${i === active ? ' is-active' : ''}`} onMouseEnter={() => setActive(i)} onClick={() => choose(i)}>
            {e.icon}
            <span className="grow">{e.label}</span>
            {e.hint && <span className="muted">{e.hint}</span>}
          </button>
        ))}
      </div>
    </div>
  );
}

export function openPalette(): void {
  openDialog((close) => <PaletteBody close={close} />, { label: 'Search and commands', wide: true });
}
