// The server needs the account's time zone to send reminders at the right
// moment. Each device reports its own zone, but only when that zone changed
// since this device last reported it: reacting to the synced value instead
// would make two devices in different zones overwrite each other forever.

import { saveSettings } from './actions';
import { TZ_SENT_KEY } from './keys';

export function reportTimezone(): void {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (!tz) return;
  let sent: string | null = null;
  try {
    sent = localStorage.getItem(TZ_SENT_KEY);
  } catch {
    // private browsing: report once per visit
  }
  if (sent === tz) return;
  saveSettings({ timezone: tz });
  try {
    localStorage.setItem(TZ_SENT_KEY, tz);
  } catch {
    // as above
  }
}
