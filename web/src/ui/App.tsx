import { useEffect, useState } from 'react';
import { Menu as MenuIcon, Plus } from 'lucide-react';
import { useData, useSession } from '../session';
import { getLocation, navigate, openTask, useLocation } from '../router';
import { applyTheme } from '../theme';
import { saveSettings } from '../actions';
import { Sidebar } from './Sidebar';
import { ProjectView } from './project';
import { FiltersLabelsView, FilterView, LabelView, SearchView, TodayView, UpcomingView } from './views';
import { ActivityView } from './activity';
import { SettingsView } from './Settings';
import { TaskDetail } from './TaskDetail';
import { Authorize, SignedOut, Wordmark } from './auth';
import { Overlays, closeAll } from './overlay';
import { Toasts } from './toasts';
import { openQuickAdd } from './QuickAdd';
import { openPalette } from './Palette';
import { clearSelection, SelectionBar } from './tasks';

function typing(e: KeyboardEvent): boolean {
  const el = e.target as HTMLElement | null;
  return !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
}

function useShortcuts(): void {
  useEffect(() => {
    let g = 0;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        closeAll();
        openPalette();
        return;
      }
      if (typing(e) || e.metaKey || e.ctrlKey || e.altKey || document.querySelector('.dialog-backdrop')) return;
      // A task row handles its own keys.
      if ((e.target as Element).closest?.('.task')) return;
      const k = e.key.toLowerCase();
      if (Date.now() - g < 1200) {
        g = 0;
        const to = ({ i: '/inbox', t: '/today', u: '/upcoming', f: '/filters', a: '/activity', s: '/settings' } as Record<string, string>)[k];
        if (to) {
          e.preventDefault();
          navigate(to);
        }
        return;
      }
      if (k === 'q') {
        e.preventDefault();
        openQuickAdd();
      } else if (k === '/') {
        e.preventDefault();
        openPalette();
      } else if (k === 'g') g = Date.now();
      else if (k === 'escape') clearSelection();
      else if (k === '?') navigate('/settings/shortcuts');
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
}

function Main() {
  const d = useData();
  const loc = useLocation();
  const r = loc.route;
  const inbox = d.inbox();
  switch (r.name) {
    case 'inbox': return inbox ? <ProjectView id={inbox.id} /> : null;
    case 'project': return <ProjectView id={r.id} />;
    case 'upcoming': return <UpcomingView />;
    case 'filters': return <FiltersLabelsView />;
    case 'filter': return <FilterView id={r.id} />;
    case 'label': return <LabelView name={r.label} />;
    case 'search': return <SearchView />;
    case 'activity': return <ActivityView />;
    case 'settings': return <SettingsView tab={r.tab} />;
    default: return <TodayView />;
  }
}

function Shell() {
  const d = useData();
  const loc = useLocation();
  const [drawer, setDrawer] = useState(false);
  useShortcuts();

  // First load: go where the user asked to start, and pick up shared text.
  useEffect(() => {
    const l = getLocation();
    if (l.path === '/' || l.path === '/login' || l.path === '/setup') {
      const home = d.settings.home;
      navigate(home && !['today', 'inbox', 'upcoming'].includes(home) ? `/project/${home}` : `/${home ?? 'today'}`, { replace: true });
    }
    if (l.route.name === 'share') {
      const text = [l.query.get('title'), l.query.get('text'), l.query.get('url')].filter(Boolean).join(' ');
      navigate('/inbox', { replace: true });
      openQuickAdd(text);
    } else if (l.query.get('add')) {
      navigate(l.path, { replace: true });
      openQuickAdd();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => applyTheme(d.settings.theme), [d.settings.theme]);
  useEffect(() => {
    // The server needs the time zone for reminders; keep it in step with the device.
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (tz && d.settings.timezone !== tz && d.inbox()) saveSettings({ timezone: tz });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [d.settings.timezone, !!d.inbox()]);
  useEffect(() => {
    clearSelection();
    setDrawer(false);
  }, [loc.path]);

  if (loc.route.name === 'authorize') return <Authorize />;
  const wide = loc.route.name === 'project' ? d.project(loc.route.id)?.view !== 'list' : false;
  return (
    <div className={`app${drawer ? ' drawer-open' : ''}${loc.taskId ? ' has-detail' : ''}`}>
      <Sidebar onNavigate={() => setDrawer(false)} />
      <div className="scrim" onClick={() => setDrawer(false)} />
      <div className="main">
        <header className="topbar">
          <button className="icon-btn" aria-label="Open menu" onClick={() => setDrawer(true)}><MenuIcon size={20} /></button>
          <Wordmark size={20} />
          <span className="grow" />
        </header>
        <div className={`content${wide ? ' is-wide' : ''}`} id="content">
          <Main />
        </div>
        <SelectionBar />
      </div>
      {loc.taskId && (
        <>
          <div className="detail-scrim" onClick={() => openTask(null)} />
          <TaskDetail id={loc.taskId} key={loc.taskId} />
        </>
      )}
      <button className="fab" aria-label="Add task" onClick={() => openQuickAdd()}><Plus size={26} strokeWidth={2.5} /></button>
    </div>
  );
}

export function App() {
  const s = useSession();
  return (
    <>
      {s.phase === 'loading' ? (
        <main className="auth"><div className="auth-card"><Wordmark /></div></main>
      ) : s.phase === 'signed-in' && s.store ? (
        <Shell />
      ) : (
        <SignedOut />
      )}
      <Overlays />
      <Toasts />
    </>
  );
}
