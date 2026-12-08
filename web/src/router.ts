// A small router on the History API. The open task is a query parameter
// (?task=id) so it layers over whichever view is showing.

import { useSyncExternalStore } from 'react';

export type Route =
  | { name: 'inbox' | 'today' | 'upcoming' | 'browse' | 'filters' | 'activity' | 'search' | 'archived' | 'login' | 'setup' | 'recover' | 'enroll' | 'authorize' | 'share' }
  | { name: 'project'; id: string }
  | { name: 'filter'; id: string }
  | { name: 'label'; label: string }
  | { name: 'settings'; tab: string };

export interface Location {
  route: Route;
  path: string;
  query: URLSearchParams;
  taskId: string | null;
}

function parse(): Location {
  const path = window.location.pathname;
  const query = new URLSearchParams(window.location.search);
  const seg = path.split('/').filter(Boolean).map(decodeURIComponent);
  let route: Route;
  switch (seg[0]) {
    case 'project': route = seg[1] ? { name: 'project', id: seg[1] } : { name: 'today' }; break;
    case 'filter': route = seg[1] ? { name: 'filter', id: seg[1] } : { name: 'filters' }; break;
    case 'label': route = seg[1] ? { name: 'label', label: seg[1] } : { name: 'filters' }; break;
    case 'settings': route = { name: 'settings', tab: seg[1] ?? 'general' }; break;
    case 'oauth': route = { name: 'authorize' }; break;
    case 'inbox': case 'today': case 'upcoming': case 'browse': case 'filters': case 'activity': case 'search': case 'archived':
    case 'login': case 'setup': case 'recover': case 'enroll': case 'share':
      route = { name: seg[0] }; break;
    default: route = { name: 'today' };
  }
  return { route, path, query, taskId: query.get('task') };
}

let current = parse();
const listeners = new Set<() => void>();
function changed(): void {
  current = parse();
  for (const fn of listeners) fn();
}
window.addEventListener('popstate', changed);

export function navigate(to: string, opts: { replace?: boolean } = {}): void {
  if (to === window.location.pathname + window.location.search) return;
  if (opts.replace) history.replaceState(null, '', to);
  else history.pushState(null, '', to);
  changed();
}

/** Open or close the task panel without leaving the current view. */
export function openTask(id: string | null): void {
  const q = new URLSearchParams(window.location.search);
  if (id) q.set('task', id);
  else q.delete('task');
  const s = q.toString();
  navigate(window.location.pathname + (s ? `?${s}` : ''), { replace: !!current.taskId && !!id });
}

export function useLocation(): Location {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => current,
  );
}

export function getLocation(): Location {
  return current;
}

export function onLinkClick(e: React.MouseEvent<HTMLAnchorElement>): void {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const href = e.currentTarget.getAttribute('href');
  if (!href || !href.startsWith('/')) return;
  e.preventDefault();
  navigate(href);
}
