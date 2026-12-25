// The phone layouts' bottom bar: which tabs it shows. Browse is always there,
// last, and is not part of the stored list.

export const DEFAULT_TABS = ['inbox', 'today', 'upcoming'] as const;
/** Most tabs besides Browse: five in all is what fits a narrow phone. */
export const MAX_TABS = 4;

const isDefault = (tab: string) => (DEFAULT_TABS as readonly string[]).includes(tab);

/**
 * The tabs to show, from the `tabs` setting. Projects `isOpen` does not know
 * (deleted, archived, left) are passed over without being forgotten.
 */
export function bottomTabs(stored: unknown, isOpen: (projectId: string) => boolean): string[] {
  if (!Array.isArray(stored)) return [...DEFAULT_TABS];
  const known = stored.filter((t): t is string => typeof t === 'string' && (isDefault(t) || isOpen(t)));
  return [...new Set(known)].slice(0, MAX_TABS);
}

/** `shown` with one tab switched on or off: the built-in ones first in their usual order, then projects as they were added. */
export function toggleTab(shown: string[], tab: string, on: boolean): string[] {
  const rest = shown.filter((t) => t !== tab);
  if (!on) return rest;
  if (rest.length >= MAX_TABS) return shown;
  const next = [...rest, tab];
  return [...DEFAULT_TABS.filter((t) => next.includes(t)), ...next.filter((t) => !isDefault(t))];
}
