/** Apply the theme setting: 'dark', 'light', or 'system' to follow the device. */
export function applyTheme(theme: string | undefined): void {
  const t = theme === 'dark' || theme === 'light' ? theme : null;
  if (t) document.documentElement.dataset.theme = t;
  else delete document.documentElement.dataset.theme;
  try {
    // Remembered outside the synced settings so the right theme shows before data loads.
    if (t) localStorage.setItem('todont.theme', t);
    else localStorage.removeItem('todont.theme');
  } catch {
    // private browsing: the setting still applies for this visit
  }
  const dark = t ? t === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#1c1a24' : '#f7f5fb');
}

export function initTheme(): void {
  let saved: string | null = null;
  try {
    saved = localStorage.getItem('todont.theme');
  } catch {
    saved = null;
  }
  applyTheme(saved ?? undefined);
}
