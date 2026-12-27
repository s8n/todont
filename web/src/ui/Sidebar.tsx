import { useEffect, useRef, useState } from 'react';
import {
  Activity, Archive, CalendarDays, CalendarRange, ChevronDown, ChevronRight, CloudOff, Filter as FilterIcon, Hash, Inbox, LayoutGrid, LoaderCircle, LogOut, MoreHorizontal, Plus,
  Search, Settings, Tag, TriangleAlert, Users,
} from 'lucide-react';
import { closestCenter, DndContext, useSensors } from '@dnd-kit/core';
import { SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { orderBetween, type Project } from '@todont/shared';
import { getMe, signOut, unsentChanges, useData, useSyncStatus } from '../session';
import { addProject, setMembership } from '../actions';
import { navigate, onLinkClick, useLocation } from '../router';
import { confirm, openDialog, openMenu } from './overlay';
import { isDragging as dragActive, swallowClick, useDragSensors, watchDrag, type DragWatch } from './drag';
import { ColorSwatches, tint } from './pickers';
import { openQuickAdd } from './QuickAdd';
import { openPalette } from './Palette';
import { projectContextMenu } from './project';
import { Avatar } from './Avatar';

function NewProject({ close }: { close: () => void }) {
  const [name, setName] = useState('');
  const [color, setColor] = useState('charcoal');
  const [view, setView] = useState('list');
  return (
    <form
      className="form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!name.trim()) return;
        const id = addProject({ name: name.trim(), color, view });
        close();
        navigate(`/project/${id}`);
      }}
    >
      <h2>New project</h2>
      <label className="field"><span>Name</span><input value={name} onChange={(e) => setName(e.target.value)} autoFocus placeholder="shopping list" /></label>
      <div className="field"><span>Color</span><ColorSwatches value={color} onChange={setColor} /></div>
      <div className="field">
        <span>Layout</span>
        <div className="segmented" role="group">
          {['list', 'board', 'calendar'].map((v) => (
            <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)}>{v[0]!.toUpperCase() + v.slice(1)}</button>
          ))}
        </div>
      </div>
      <div className="dialog-actions">
        <button type="button" className="btn" onClick={close}>Cancel</button>
        <button className="btn btn-primary" disabled={!name.trim()}>Add project</button>
      </div>
    </form>
  );
}

function NavItem({ href, icon, label, count, alert, active }: { href: string; icon: React.ReactNode; label: string; count?: number; alert?: boolean; active: boolean }) {
  return (
    <a href={href} onClick={onLinkClick} className={`nav-item${active ? ' is-active' : ''}`} aria-current={active ? 'page' : undefined}>
      <span className="nav-icon">{icon}</span>
      <span className="nav-label">{label}</span>
      {!!count && <span className={`nav-count${alert ? ' is-alert' : ''}`}>{count}</span>}
    </a>
  );
}

function ProjectItem({ project, active, sortable }: { project: Project; active: boolean; sortable: boolean }) {
  const d = useData();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: project.id, disabled: !sortable });
  return (
    <a
      ref={setNodeRef}
      href={`/project/${project.id}`}
      onClick={onLinkClick}
      className={`nav-item${active ? ' is-active' : ''}${isDragging ? ' is-dragging' : ''}`}
      aria-current={active ? 'page' : undefined}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      {...attributes}
      {...listeners}
      role="link"
      // The browser's own dragging of links would take over from ours on touch.
      draggable={sortable ? false : undefined}
      onContextMenu={(e) => {
        e.preventDefault();
        if (dragActive()) return;
        openMenu({ x: e.clientX, y: e.clientY }, projectContextMenu(project));
      }}
    >
      <span className="nav-icon"><Hash size={17} {...tint(project.color)} /></span>
      <span className="nav-label">{project.name}</span>
      {d.isShared(project.id) && <Users size={13} className="nav-shared" aria-label="Shared" />}
      {d.openCount(project.id) > 0 && <span className="nav-count">{d.openCount(project.id)}</span>}
      {/* On hover the count gives way to the same menu a right-click opens. */}
      <button
        type="button"
        className="nav-more"
        aria-label={`Actions for ${project.name}`}
        title="More actions"
        onMouseDown={(e) => e.stopPropagation()}
        onTouchStart={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          openMenu(e.currentTarget, projectContextMenu(project), 'end');
        }}
      >
        <MoreHorizontal size={16} />
      </button>
    </a>
  );
}

/** Signing out deletes this browser's copy, so say so when some changes would go with it. */
async function askSignOut(): Promise<void> {
  const n = await unsentChanges();
  if (n) {
    const ok = await confirm({
      title: 'Sign out?',
      body: `${n === 1 ? "1 change hasn't" : `${n} changes haven't`} reached the server yet and will be lost.`,
      action: 'Sign out',
      danger: true,
    });
    if (!ok) return;
  }
  await signOut();
}

function SyncNote() {
  const s = useSyncStatus();
  if (s.error) return <div className="sync-note is-error" title={s.error}><TriangleAlert size={14} /> Sync problem. Retrying.</div>;
  if (!s.online) return <div className="sync-note"><CloudOff size={14} /> Offline{s.pending ? `, ${s.pending} change${s.pending === 1 ? '' : 's'} waiting` : ''}</div>;
  if (s.pending > 3 || (s.syncing && s.pending)) return <div className="sync-note"><LoaderCircle size={14} className="spin" /> Saving {s.pending} change{s.pending === 1 ? '' : 's'}</div>;
  return null;
}

/**
 * The navigation. On a desktop it is the sidebar; on a phone the same list is
 * the Browse page (`page`), which leaves out Inbox, Today and Upcoming where
 * the bottom bar has them, and the button for adding a task floats over the page.
 */
export function Sidebar({ page }: { page?: boolean }) {
  const d = useData();
  const loc = useLocation();
  const me = getMe();
  const [projectsOpen, setProjectsOpen] = useState(true);
  const [favoritesOpen, setFavoritesOpen] = useState(true);
  const sensors = useSensors(...useDragSensors());
  const navRef = useRef<HTMLElement>(null);
  const watch = useRef<DragWatch | null>(null);
  useEffect(() => () => watch.current?.stop(), []);
  const r = loc.route;
  const inbox = d.inbox();
  const all = d.projects();
  const projects = all.filter((p) => !p.archivedAt);
  const archivedCount = d.projects().filter((p) => p.archivedAt).length;
  const favorites = projects.filter((p) => d.membership(p.id)?.favorite);
  const favFilters = d.filters().filter((f) => f.favorite);
  const favLabels = d.labels().filter((l) => l.favorite);
  const dueNow = d.openTasks().filter((t) => t.dueDate && t.dueDate <= d.today);
  const overdue = dueNow.some((t) => t.dueDate! < d.today);
  // On the Browse page, only what the bottom bar does not already show.
  const listed = (tab: string) => !page || !d.tabs().includes(tab);
  const isProject = (id: string) => r.name === 'project' && r.id === id;

  return (
    <nav ref={navRef} className={page ? 'sidebar sidebar-page' : 'sidebar'} aria-label={page ? 'Browse' : 'Main'}>
      <div className="sidebar-top">
        <button
          className="user-btn"
          onClick={(e) =>
            openMenu(e.currentTarget, [
              { label: 'Activity', icon: <Activity size={16} />, onSelect: () => navigate('/activity') },
              'separator',
              { label: 'Sign out', icon: <LogOut size={16} />, onSelect: () => void askSignOut() },
            ])
          }
        >
          <Avatar userId={me.user.id} />
          <span className="user-name">{me.user.name}</span>
          <ChevronDown size={14} />
        </button>
        <span className="grow" />
        <a className={`icon-btn${r.name === 'settings' ? ' is-active' : ''}`} href="/settings" onClick={onLinkClick} aria-label="Settings" title="Settings" aria-current={r.name === 'settings' ? 'page' : undefined}>
          <Settings size={page ? 20 : 17} />
        </a>
      </div>

      {!page && (
        <button className="add-btn" onClick={() => openQuickAdd()}>
          <span className="add-plus"><Plus size={16} strokeWidth={3} /></span> Add task
          <kbd>Q</kbd>
        </button>
      )}

      <div className="nav-group">
        <button className="nav-item" onClick={() => openPalette()}>
          <span className="nav-icon"><Search size={17} /></span>
          <span className="nav-label">Search</span>
          <kbd>/</kbd>
        </button>
        {listed('inbox') && inbox && <NavItem href="/inbox" icon={<Inbox size={17} />} label="Inbox" count={d.openCount(inbox.id)} active={r.name === 'inbox'} />}
        {listed('today') && <NavItem href="/today" icon={<CalendarDays size={17} />} label="Today" count={dueNow.length} alert={overdue} active={r.name === 'today'} />}
        {listed('upcoming') && <NavItem href="/upcoming" icon={<CalendarRange size={17} />} label="Upcoming" active={r.name === 'upcoming'} />}
        <NavItem href="/filters" icon={<LayoutGrid size={17} />} label="Filters & Labels" active={r.name === 'filters'} />
        {page && <NavItem href="/activity" icon={<Activity size={17} />} label="Activity" active={false} />}
      </div>

      {(favorites.length > 0 || favFilters.length > 0 || favLabels.length > 0) && (
        <div className="nav-group">
          <div className="nav-head-row">
            <button className="nav-head-btn" aria-expanded={favoritesOpen} onClick={() => setFavoritesOpen(!favoritesOpen)}>
              <h2 className="nav-head">Favorites</h2>
              {favoritesOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            </button>
          </div>
          {favoritesOpen && favorites.map((p) => <ProjectItem key={p.id} project={p} active={isProject(p.id)} sortable={false} />)}
          {favoritesOpen && favFilters.map((f) => (
            <NavItem key={f.id} href={`/filter/${f.id}`} icon={<FilterIcon size={17} {...tint(f.color)} />} label={f.name} active={r.name === 'filter' && r.id === f.id} />
          ))}
          {favoritesOpen && favLabels.map((l) => (
            <NavItem key={l.id} href={`/label/${encodeURIComponent(l.name)}`} icon={<Tag size={17} {...tint(l.color)} />} label={l.name} active={r.name === 'label' && r.label === l.name} />
          ))}
        </div>
      )}

      <div className="nav-group">
        <div className="nav-head-row">
          <button className="nav-head-btn" aria-expanded={projectsOpen} onClick={() => setProjectsOpen(!projectsOpen)}>
            <h2 className="nav-head">My projects</h2>
            {projectsOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          </button>
          <button className="icon-btn" aria-label="New project" title="New project" onClick={() => openDialog((c) => <NewProject close={c} />, { label: 'New project' })}>
            <Plus size={16} />
          </button>
        </div>
        {projectsOpen && (
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            autoScroll={false}
            onDragStart={(e) => { watch.current?.stop(); watch.current = watchDrag(e.activatorEvent, navRef.current); }}
            onDragCancel={() => { swallowClick(); watch.current?.stop(); }}
            onDragEnd={({ active, over }) => {
              swallowClick();
              watch.current?.stop();
              if (!over || active.id === over.id) return;
              const from = projects.findIndex((p) => p.id === active.id);
              const to = projects.findIndex((p) => p.id === over.id);
              const rest = projects.filter((p) => p.id !== active.id);
              const at = rest.findIndex((p) => p.id === over.id) + (from < to ? 1 : 0);
              const order = (p: Project | undefined) => (p ? d.membership(p.id)?.sortOrder : undefined);
              setMembership(String(active.id), { sortOrder: orderBetween(order(rest[at - 1]), order(rest[at])) });
            }}
          >
            <SortableContext items={projects.map((p) => p.id)} strategy={verticalListSortingStrategy}>
              {projects.map((p) => <ProjectItem key={p.id} project={p} active={isProject(p.id)} sortable />)}
            </SortableContext>
          </DndContext>
        )}
        {projectsOpen && !projects.length && <p className="nav-empty">No projects yet.</p>}
      </div>

      <div className="sidebar-foot">
        <NavItem href="/archived" icon={<Archive size={17} />} label="Archived" count={archivedCount || undefined} active={r.name === 'archived'} />
        <SyncNote />
      </div>
    </nav>
  );
}
