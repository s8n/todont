import { ACCENTS, darkPalette, onColor } from '@todont/shared';

const KEY = 'todont.look';

/**
 * Apply the look: `theme` is 'dark', 'light', 'amoled', or 'system' to follow
 * the device; `accent` is a name from ACCENTS; `animations` false turns motion
 * off. All are synced settings, and
 * also remembered on this device so the right look shows before data loads.
 */
export function applyTheme(theme: string | undefined, accent?: string, animations?: boolean): void {
  const t = theme === 'dark' || theme === 'light' || theme === 'amoled' ? theme : null;
  const root = document.documentElement;
  if (t) root.dataset.theme = t;
  else delete root.dataset.theme;
  const fill = ACCENTS[accent ?? ''] ?? ACCENTS.lamp!;
  root.style.setProperty('--accent', fill);
  root.style.setProperty('--on-accent', onColor(fill));
  // Dark surfaces take the accent's hue; the stylesheet uses these in the dark and black themes only.
  const dark = darkPalette(fill), black = darkPalette(fill, true);
  for (const [k, v] of Object.entries(dark)) root.style.setProperty(`--dk-${k}`, v);
  for (const [k, v] of Object.entries(black)) root.style.setProperty(`--bk-${k}`, v);
  // The tab icon is drawn in the accent too. (An installed app keeps the icon
  // it was installed with; the browser reads that one from the manifest.)
  const icon =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" rx="112" fill="#1c1a24"/>` +
    `<rect x="116" y="116" width="280" height="280" rx="64" fill="none" stroke="${fill}" stroke-width="36"/>` +
    `<path d="M72 300 C 170 250, 330 300, 440 222" fill="none" stroke="${fill}" stroke-width="36" stroke-linecap="round"/></svg>`;
  document.querySelector('link[rel="icon"]')?.setAttribute('href', `data:image/svg+xml,${encodeURIComponent(icon)}`);
  if (animations === false) root.dataset.motion = 'off';
  else delete root.dataset.motion;
  try {
    localStorage.setItem(KEY, JSON.stringify({ theme: t, accent: accent ?? null, animations: animations !== false }));
  } catch {
    // private browsing: the look still applies for this visit
  }
  const isDark = t ? t !== 'light' : matchMedia('(prefers-color-scheme: dark)').matches;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', t === 'amoled' ? '#000000' : isDark ? dark.bg : '#f7f5fb');
}

export function initTheme(): void {
  let saved: { theme?: string | null; accent?: string | null; animations?: boolean } = {};
  try {
    saved = JSON.parse(localStorage.getItem(KEY) ?? '{}');
  } catch {
    saved = {};
  }
  applyTheme(saved.theme ?? undefined, saved.accent ?? undefined, saved.animations);
}
