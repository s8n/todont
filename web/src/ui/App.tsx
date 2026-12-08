import { useEffect, useState } from 'react';
import { ArrowLeft, CalendarDays, CalendarRange, Inbox, Menu as MenuIcon, Plus } from 'lucide-react';
import { useData, useSession } from '../session';
import { getLocation, navigate, onLinkClick, openTask, useLocation, type Route } from '../router';
import type { Data } from '../data';
import { applyTheme } from '../theme';
import { reportTimezone } from '../timezone';
import { Sidebar } from './Sidebar';
import { ProjectView } from './project';
import { FiltersLabelsView, FilterView, LabelView, SearchView, TodayView, UpcomingView } from './views';
import { ActivityView } from './activity';
import { SettingsView } from './Settings';
import { ArchivedView } from './views';
import { TaskDetail } from './TaskDetail';
import { Authorize, SignedOut, Wordmark } from './auth';
import { Overlays, closeAll } from './overlay';
import { Toasts } from './toasts';
import { openQuickAdd } from './QuickAdd';
import { openPalette } from './Palette';
import { clearSelection, SelectionBar } from './tasks';

const TABS = [
  { name: 'inbox', label: 'Inbox', icon: <Inbox size={22} /> },
  { name: 'today', label: 'Today', icon: <CalendarDays size={22} /> },
  { name: 'upcoming', label: 'Upcoming', icon: <CalendarRange size={22} /> },
  { name: 'browse', label: 'Browse', icon: <MenuIcon size={22} /> },
] as const;

function titleOf(r: Route, d: Data): string {
  switch (r.name) {
    case 'inbox': return 'Inbox';
    case 'today': return 'Today';
    case 'upcoming': return 'Upcoming';
    case 'browse': return 'Browse';
    case 'filters': return 'Filters & Labels';
    case 'activity': return 'Activity';
    case 'search': return 'Search';
    case 'settings': return 'Settings';
    case 'archived': return 'Archived projects';
    case 'project': return d.project(r.id)?.name ?? '';
    case 'filter': return d.filter(r.id)?.name ?? '';
    case 'label': return `@${r.label}`;
    default: return '';
  }
}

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
    // The phone's Browse tab. On a wide screen the sidebar is already there.
    case 'browse': return <div className="browse"><Sidebar page /><div className="browse-wide"><TodayView /></div></div>;
    case 'filters': return <FiltersLabelsView />;
    case 'filter': return <FilterView id={r.id} />;
    case 'label': return <LabelView name={r.label} />;
    case 'search': return <SearchView />;
    case 'activity': return <ActivityView />;
    case 'settings': return <SettingsView tab={r.tab} />;
    case 'archived': return <ArchivedView />;
    default: return <TodayView />;
  }
}

function Shell() {
  const d = useData();
  const loc = useLocation();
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
  useEffect(() => applyTheme(d.settings.theme, d.settings.accent, d.settings.animations), [d.settings.theme, d.settings.accent, d.settings.animations]);
  // The tab title names what is open, then the instance: "shopping list | ave's todont".
  const instanceName = useSession().instance?.name ?? 'todont';
  const viewTitle = titleOf(loc.route, d);
  useEffect(() => {
    document.title = viewTitle ? `${viewTitle} | ${instanceName}` : instanceName;
  }, [viewTitle, instanceName]);
  useEffect(() => {
    // Report this device's time zone once the account's data is here, and again
    // whenever the page comes back (the device may have traveled meanwhile).
    // Never in reaction to the synced value: see reportTimezone.
    if (!d.inbox()) return;
    reportTimezone();
    const onVisible = () => document.visibilityState === 'visible' && reportTimezone();
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [!!d.inbox()]);
  useEffect(() => {
    clearSelection();
  }, [loc.path]);

  if (loc.route.name === 'authorize') return <Authorize />;
  const wide = loc.route.name === 'project' ? d.project(loc.route.id)?.view !== 'list' : false;
  const tab = TABS.find((t) => t.name === loc.route.name)?.name ?? null;
  // The panel stays a moment after it is closed, long enough to slide out.
  const [shownTask, setShownTask] = useState<string | null>(loc.taskId);
  useEffect(() => {
    if (loc.taskId) return setShownTask(loc.taskId);
    const motion = document.documentElement.dataset.motion !== 'off';
    const t = setTimeout(() => setShownTask(null), motion ? 160 : 0);
    return () => clearTimeout(t);
  }, [loc.taskId]);
  const inbox = d.inbox();
  const inboxCount = inbox ? d.openCount(inbox.id) : 0;
  const dueNow = d.openTasks().filter((t) => t.dueDate && t.dueDate <= d.today);
  const dueCount = dueNow.length;
  const overdue = dueNow.some((t) => t.dueDate! < d.today);
  return (
    <div className={`app${shownTask ? ' has-detail' : ''}${tab ? ' is-tab' : ''}`}>
      <Sidebar />
      <div
        className="main"
        onMouseDown={(e) => {
          // A click on the list beside an open task closes it, unless it lands on something that does its own thing.
          if (loc.taskId && !(e.target as Element).closest('.task, .task-card, button, a, input, textarea, select, label, [role=menu], .popover, .editor')) openTask(null);
        }}
      >
        {/* Phones only: screens reached from Browse get a way back to it. */}
        {!tab && (
          <header className="topbar">
            <a className="icon-btn" href="/browse" onClick={onLinkClick} aria-label="Back to Browse"><ArrowLeft size={22} /></a>
          </header>
        )}
        <div className={`content${wide ? ' is-wide' : ''}`} id="content">
          <Main />
        </div>
        <SelectionBar />
        <nav className="tabbar" aria-label="Main">
          {TABS.map((t) => (
            <a key={t.name} href={`/${t.name}`} onClick={onLinkClick} className={tab === t.name ? 'is-active' : ''} aria-current={tab === t.name ? 'page' : undefined}>
              <span className="tab-icon">
                {t.icon}
                {t.name === 'inbox' && inboxCount > 0 && <span className="tab-count">{inboxCount}</span>}
                {t.name === 'today' && dueCount > 0 && <span className={`tab-count${overdue ? ' is-alert' : ''}`}>{dueCount}</span>}
              </span>
              {t.label}
            </a>
          ))}
        </nav>
      </div>
      {shownTask && (
        <>
          <div className={`detail-scrim${loc.taskId ? '' : ' is-closing'}`} onClick={() => openTask(null)} />
          <div className={`detail-wrap${loc.taskId ? '' : ' is-closing'}`}>
            <TaskDetail id={shownTask} key={shownTask} />
          </div>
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
