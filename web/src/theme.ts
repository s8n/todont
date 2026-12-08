import { ACCENTS, onColor } from '@todont/shared';

const KEY = 'todont.look';

/**
 * Apply the look: `theme` is 'dark', 'light', 'amoled', or 'system' to follow
 * the device; `accent` is a name from ACCENTS. Both are synced settings, and
 * also remembered on this device so the right look shows before data loads.
 */
export function applyTheme(theme: string | undefined, accent?: string): void {
  const t = theme === 'dark' || theme === 'light' || theme === 'amoled' ? theme : null;
  const root = document.documentElement;
  if (t) root.dataset.theme = t;
  else delete root.dataset.theme;
  const fill = ACCENTS[accent ?? ''] ?? ACCENTS.lamp!;
  root.style.setProperty('--accent', fill);
  root.style.setProperty('--on-accent', onColor(fill));
  try {
    localStorage.setItem(KEY, JSON.stringify({ theme: t, accent: accent ?? null }));
  } catch {
    // private browsing: the look still applies for this visit
  }
  const dark = t ? t !== 'light' : matchMedia('(prefers-color-scheme: dark)').matches;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', t === 'amoled' ? '#000000' : dark ? '#1c1a24' : '#f7f5fb');
}

export function initTheme(): void {
  let saved: { theme?: string | null; accent?: string | null } = {};
  try {
    saved = JSON.parse(localStorage.getItem(KEY) ?? '{}');
  } catch {
    saved = {};
  }
  applyTheme(saved.theme ?? undefined, saved.accent ?? undefined);
}
