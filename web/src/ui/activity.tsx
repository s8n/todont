// What happened, and how much got done.

import { useEffect, useState } from 'react';
import { Activity } from 'lucide-react';
import { plainText } from '@todont/shared';
import type { Data } from '../data';
import { getStore, useData } from '../session';
import { get } from '../api';
import { useLocation, openTask, navigate } from '../router';
import { toast } from './toasts';

export interface ActivityRow {
  id: number;
  at: number;
  userId: string;
  projectId: string | null;
  taskId: string | null;
  kind: string;
  title: string;
  extra: Record<string, any> | null;
  taskDeletedAt: number | null;
}

const VERBS: Record<string, string> = {
  'task.added': 'added',
  'task.completed': 'completed',
  'task.uncompleted': 'reopened',
  'task.deleted': 'deleted',
  'task.restored': 'restored',
  'task.updated': 'changed',
  'task.moved': 'moved',
  'task.assigned': 'assigned',
  'comment.added': 'commented on',
  'project.added': 'created the project',
  'project.deleted': 'deleted the project',
  'project.archived': 'archived the project',
  'project.unarchived': 'unarchived the project',
  'section.added': 'added the section',
  'section.deleted': 'deleted the section',
  'section.restored': 'brought back the section',
  'member.added': 'added',
  'member.removed': 'removed',
  'member.left': 'left',
};

export function describeActivity(r: ActivityRow, d: Data): { verb: string; object: string } {
  let verb = VERBS[r.kind] ?? r.kind;
  let object = plainText(r.title);
  if (r.kind === 'task.updated' && r.extra?.dueDate !== undefined && !r.extra?.oldTitle) verb = 'rescheduled';
  if (r.kind === 'task.updated' && r.extra?.oldTitle) verb = 'renamed';
  if (r.kind === 'task.assigned') object = `${object} to ${d.user(r.extra?.assigneeId)?.name ?? 'someone'}`;
  if (r.kind === 'member.added' || r.kind === 'member.removed') {
    object = `${d.user(r.extra?.userId)?.name ?? 'someone'} ${r.kind === 'member.added' ? 'to' : 'from'} ${object}`;
  }
  if (r.kind === 'member.left') object = 'the project';
  return { verb, object };
}

interface Stats {
  today: string;
  days: { date: string; completed: number }[];
}

function CompletedChart({ stats }: { stats: Stats }) {
  const max = Math.max(1, ...stats.days.map((x) => x.completed));
  const total = stats.days.reduce((n, x) => n + x.completed, 0);
  const week = stats.days.slice(-7).reduce((n, x) => n + x.completed, 0);
  return (
    <figure className="chart">
      <figcaption>
        <strong>{week}</strong> completed in the last 7 days, <strong>{total}</strong> in the last {stats.days.length}.
      </figcaption>
      <div className="chart-bars" role="img" aria-label={`Tasks completed per day over ${stats.days.length} days`}>
        {stats.days.map((x) => (
          <div key={x.date} className="chart-col" title={`${x.date}: ${x.completed}`}>
            <div className={`chart-bar${x.date === stats.today ? ' is-today' : ''}`} style={{ height: `${(x.completed / max) * 100}%` }} />
            <span className="chart-tick">{x.date.endsWith('-01') || x.date === stats.days[0]!.date ? `${+x.date.slice(8)}.${+x.date.slice(5, 7)}.` : ''}</span>
          </div>
        ))}
      </div>
    </figure>
  );
}

export function ActivityView() {
  const d = useData();
  const loc = useLocation();
  const projectId = loc.query.get('project');
  const project = d.project(projectId);
  const [rows, setRows] = useState<ActivityRow[]>([]);
  const [more, setMore] = useState(false);
  const [state, setState] = useState<'loading' | 'ok' | 'offline'>('loading');
  const [stats, setStats] = useState<Stats | null>(null);

  const load = async (before?: number) => {
    try {
      const q = new URLSearchParams({ limit: '60' });
      if (projectId) q.set('projectId', projectId);
      if (before) q.set('before', String(before));
      const r = await get<{ activity: ActivityRow[]; more: boolean }>(`/api/activity?${q}`);
      setRows((prev) => (before ? [...prev, ...r.activity] : r.activity));
      setMore(r.more);
      setState('ok');
    } catch {
      setState('offline');
    }
  };
  useEffect(() => {
    setRows([]);
    setState('loading');
    void load();
    get<Stats>('/api/stats?days=28').then(setStats).catch(() => setStats(null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  const byDay = new Map<string, ActivityRow[]>();
  for (const r of rows) {
    const day = new Date(r.at).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
    byDay.set(day, [...(byDay.get(day) ?? []), r]);
  }
  const restore = (r: ActivityRow) => {
    getStore().mutate([{ op: 'restore', table: 'tasks', id: r.taskId! }]);
    toast(`Restored "${plainText(r.title)}"`);
    setRows((prev) => prev.map((x) => (x.taskId === r.taskId ? { ...x, taskDeletedAt: null } : x)));
  };

  return (
    <div className="page">
      <header className="page-head">
        <div className="page-title">
          <Activity size={24} className="page-icon" />
          <h1>{project ? `Activity in ${project.name}` : 'Activity'}</h1>
          <span className="grow" />
          {project && <button className="btn btn-quiet" onClick={() => navigate('/activity')}>Show all projects</button>}
        </div>
      </header>
      {!projectId && stats && <CompletedChart stats={stats} />}
      {state === 'loading' && <p className="muted">Loading…</p>}
      {state === 'offline' && <p className="muted">The activity log is kept on the server, which can't be reached right now.</p>}
      {state === 'ok' && !rows.length && <p className="muted">Nothing has happened here yet.</p>}
      {[...byDay].map(([day, list]) => (
        <section key={day} className="section">
          <header className="section-head"><h2>{day}</h2></header>
          <ul className="log">
            {list.map((r) => {
              const { verb, object } = describeActivity(r, d);
              const live = r.taskId && d.task(r.taskId);
              return (
                <li key={r.id}>
                  <time>{new Date(r.at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}</time>
                  <span className="log-text">
                    <strong>{r.userId === d.me ? 'You' : (d.user(r.userId)?.name ?? 'Someone')}</strong> {verb}{' '}
                    {live ? <button className="link-button" onClick={() => openTask(r.taskId)}>{object}</button> : <span>{object}</span>}
                    {!projectId && r.projectId && !r.kind.startsWith('member.') && d.project(r.projectId) && <span className="muted"> in {d.project(r.projectId)!.name}</span>}
                  </span>
                  {r.kind === 'task.deleted' && r.taskDeletedAt && <button className="btn btn-quiet" onClick={() => restore(r)}>Restore</button>}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      {more && <button className="btn" onClick={() => void load(rows[rows.length - 1]!.id)}>Show earlier activity</button>}
    </div>
  );
}
