// Which sections are folded away is a choice for this browser only, so it
// lives in localStorage and never syncs to other devices or other members.

import { useSyncExternalStore } from 'react';

const KEY = 'todont.collapsedSections';
let collapsed: ReadonlySet<string> = load();
const listeners = new Set<() => void>();

function load(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(KEY) ?? '[]') as string[]);
  } catch {
    return new Set();
  }
}

export function toggleSection(id: string): void {
  const next = new Set(collapsed);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  collapsed = next;
  try {
    localStorage.setItem(KEY, JSON.stringify([...next]));
  } catch {
    // private browsing: it still holds for this visit
  }
  listeners.forEach((fn) => fn());
}

export function useCollapsedSections(): ReadonlySet<string> {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => collapsed,
  );
}
