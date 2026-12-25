import { useEffect, useRef, useState } from 'react';
import { ArrowDownUp, Bell, Copy, Settings as SettingsIcon, Keyboard, KeyRound, Plug, Server, SlidersHorizontal, Smartphone, Trash2, UserRound, Users } from 'lucide-react';
import { ACCENTS, DEFAULT_TABS, MAX_TABS, NOTIFY_EVENTS, toggleTab } from '@todont/shared';
import { downloadTodoistZip, readImportFile } from '../transfer';
import { api, get, post } from '../api';
import { boot, getStore, refreshMe, useData, useSession } from '../session';
import { saveSettings, updateProject } from '../actions';
import { navigate, onLinkClick } from '../router';
import { deviceName, register } from '../webauthn';
import { RecoveryCodes } from './auth';
import { Avatar } from './Avatar';
import { confirm, openDialog, prompt } from './overlay';
import { toast } from './toasts';
import { applyTheme } from '../theme';
import { OBTAINIUM_URL } from '../obtainium';

const TABS = [
  ['general', 'General', SlidersHorizontal],
  ['account', 'Account', UserRound],
  ['notifications', 'Notifications', Bell],
  ['connections', 'Connections', Plug],
  ['data', 'Import & export', ArrowDownUp],
  ['people', 'People', Users],
  ['instance', 'Instance', Server],
  ['shortcuts', 'Shortcuts', Keyboard],
] as const;

/** Crop to a square and scale down to 256px, as a JPEG small enough to keep in the database. */
async function shrinkImage(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) throw new Error("That file isn't an image this browser can read");
  const side = Math.min(bitmap.width, bitmap.height);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  canvas.getContext('2d')!.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, 256, 256);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
  if (!blob) throw new Error('The picture could not be prepared');
  return blob;
}

function date(ms: number | null): string {
  return ms ? new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : 'never';
}

function dateTime(ms: number): string {
  return new Date(ms).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function copy(text: string, what = 'Copied'): void {
  void navigator.clipboard?.writeText(text);
  toast(what);
}

async function attempt(fn: () => Promise<unknown>, ok?: string): Promise<boolean> {
  try {
    await fn();
    if (ok) toast(ok);
    return true;
  } catch (e) {
    toast((e as Error).message, { kind: 'error' });
    return false;
  }
}

/** A secret shown once, with a copy button. */
function showSecret(title: string, value: string, note: string): void {
  openDialog(
    (close) => (
      <div className="form">
        <h2>{title}</h2>
        <p>{note}</p>
        <div className="secret"><code>{value}</code><button className="btn" onClick={() => copy(value)}><Copy size={15} /> Copy</button></div>
        <div className="dialog-actions"><button className="btn btn-primary" onClick={close}>Done</button></div>
      </div>
    ),
    { label: title },
  );
}

/** Which tabs the phone layout's bottom bar has. */
function BottomBar() {
  const d = useData();
  const shown = d.tabs();
  const full = shown.length >= MAX_TABS;
  const set = (tab: string, on: boolean) => saveSettings({ tabs: toggleTab(shown, tab, on) });
  const projects = d.projects().filter((p) => !p.archivedAt);
  const rows = [
    ...DEFAULT_TABS.map((t) => [t, t[0]!.toUpperCase() + t.slice(1)] as const),
    ...shown.flatMap((t) => projects.filter((p) => p.id === t).map((p) => [t, p.name] as const)),
  ];
  const others = projects.filter((p) => !shown.includes(p.id));
  return (
    <div className="field" role="group" aria-label="Bottom bar">
      <span>Bottom bar</span>
      <small className="muted">The tabs on phones, here and in the Android app. Up to {MAX_TABS}, and Browse is always there.</small>
      {rows.map(([tab, label]) => (
        <label key={tab} className="check-row">
          <input type="checkbox" checked={shown.includes(tab)} disabled={full && !shown.includes(tab)} onChange={(e) => set(tab, e.target.checked)} />
          <span>{label}</span>
        </label>
      ))}
      {others.length > 0 && (
        <select aria-label="Add a project to the bottom bar" value="" disabled={full} onChange={(e) => set(e.target.value, true)}>
          <option value="">{full ? 'Untick one to add a project' : 'Add a project…'}</option>
          {others.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      )}
    </div>
  );
}

// ---- general -------------------------------------------------------------------------------

function General() {
  const d = useData();
  const s = d.settings;
  const set = (patch: Record<string, unknown>) => saveSettings(patch);
  return (
    <>
      <label className="field">
        <span>Theme</span>
        <select value={s.theme ?? 'system'} onChange={(e) => { set({ theme: e.target.value }); applyTheme(e.target.value, s.accent, s.animations); }}>
          <option value="system">Match device</option>
          <option value="dark">Dark</option>
          <option value="amoled">Black (for OLED screens)</option>
          <option value="light">Light</option>
        </select>
      </label>
      <div className="field">
        <span>Accent color</span>
        <div className="swatches" role="radiogroup" aria-label="Accent color">
          {Object.entries(ACCENTS).map(([name, fill]) => (
            <button
              key={name}
              type="button"
              role="radio"
              aria-checked={(s.accent ?? 'lamp') === name}
              aria-label={name}
              title={name}
              className={`swatch${(s.accent ?? 'lamp') === name ? ' is-selected' : ''}`}
              style={{ background: fill }}
              onClick={() => { set({ accent: name }); applyTheme(s.theme, name, s.animations); }}
            />
          ))}
        </div>
        <small className="muted">Used on all your devices. The theme above is for the web app; the Android app has its own.</small>
      </div>
      <label className="field">
        <span>Open todont on</span>
        <select value={s.home ?? 'today'} onChange={(e) => set({ home: e.target.value })}>
          <option value="today">Today</option>
          <option value="inbox">Inbox</option>
          <option value="upcoming">Upcoming</option>
          {d.projects().filter((p) => !p.archivedAt).map((p) => <option key={p.id} value={p.id}>Project: {p.name}</option>)}
        </select>
      </label>
      <BottomBar />
      <label className="field">
        <span>Week starts on</span>
        <select value={s.weekStart ?? 0} onChange={(e) => set({ weekStart: +e.target.value })}>
          <option value={0}>Monday</option>
          <option value={6}>Sunday</option>
          <option value={5}>Saturday</option>
        </select>
      </label>
      <label className="check-row">
        <input type="checkbox" checked={s.animations !== false} onChange={(e) => { set({ animations: e.target.checked }); applyTheme(s.theme, s.accent, e.target.checked); }} />
        <span>Show animations</span>
      </label>
      <label className="check-row">
        <input type="checkbox" checked={s.unfurl !== false} onChange={(e) => set({ unfurl: e.target.checked })} />
        <span>
          Replace pasted links with the page's title
          <small className="muted">The server fetches the page. Links it cannot read stay as they are.</small>
        </span>
      </label>
      <p className="muted small">Time zone for reminders: {s.timezone ?? 'not set yet'} (taken from this device).</p>
      {/Android/.test(navigator.userAgent) && (
        <div className="field">
          <span>Android app</span>
          <div className="row"><a className="btn" href={OBTAINIUM_URL} target="_blank" rel="noreferrer"><Smartphone size={15} /> Get it with Obtainium</a></div>
          <small className="muted">Obtainium installs the app and keeps it up to date. You need to have Obtainium installed first.</small>
        </div>
      )}
    </>
  );
}

// ---- account --------------------------------------------------------------------------------

function Account() {
  const { me } = useSession();
  const [busy, setBusy] = useState(false);
  const d = useData();
  const pictureRef = useRef<HTMLInputElement>(null);
  if (!me) return null;
  const hasPicture = !!d.user(me.user.id)?.avatarAt;
  const others = me.sessions.filter((s) => s.kind === 'web' || s.kind === 'app');
  const setPicture = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    try {
      const res = await fetch('/api/me/avatar', { method: 'PUT', credentials: 'same-origin', headers: { 'Content-Type': 'image/jpeg' }, body: await shrinkImage(file) });
      if (!res.ok) throw new Error(((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? 'The picture could not be saved');
      getStore().requestSync();
      toast('Picture saved');
    } catch (e) {
      toast((e as Error).message, { kind: 'error' });
    }
    setBusy(false);
    if (pictureRef.current) pictureRef.current.value = '';
  };
  const run = async (fn: () => Promise<unknown>, ok?: string) => {
    setBusy(true);
    if (await attempt(fn, ok)) await refreshMe().catch(() => {});
    setBusy(false);
  };
  return (
    <>
      <h2>Picture</h2>
      <div className="row">
        <Avatar userId={me.user.id} className="avatar avatar-large" />
        <input ref={pictureRef} type="file" accept="image/*" hidden onChange={(e) => void setPicture(e.target.files?.[0])} />
        <button className="btn" disabled={busy} onClick={() => pictureRef.current?.click()}>Choose a picture</button>
        {hasPicture && <button className="btn btn-quiet" disabled={busy} onClick={async () => { if (await confirm({ title: 'Remove your picture?', body: 'Your initial is shown instead.', action: 'Remove picture', danger: true })) await run(async () => { await api('DELETE', '/api/me/avatar'); getStore().requestSync(); }, 'Picture removed'); }}>Remove</button>}
      </div>
      <p className="muted small">Other people on this instance will be able to see it next to your name.</p>

      <h2>Name</h2>
      <div className="row">
        <span className="grow">{me.user.name}</span>
        <button className="btn" onClick={async () => { const name = await prompt({ title: 'Change your name', initial: me.user.name, action: 'Save' }); if (name) await run(() => api('PATCH', '/api/me', { name }), 'Name changed'); }}>
          Change
        </button>
      </div>

      <h2>Passkeys</h2>
      <p className="muted">Keeping multiple passkeys is highly recommended.</p>
      <ul className="rows">
        {me.passkeys.map((p) => (
          <li key={p.id}>
            <KeyRound size={16} />
            <span className="grow">
              {p.name}
              <small className="muted">Added {date(p.createdAt)}, last used {date(p.lastUsedAt)}, for {p.rpId}</small>
            </span>
            <button className="btn btn-quiet" onClick={async () => { const name = await prompt({ title: 'Rename passkey', initial: p.name, action: 'Rename' }); if (name) await run(() => api('PATCH', `/api/auth/passkeys/${p.id}`, { name })); }}>Rename</button>
            <button
              className="icon-btn"
              aria-label={`Remove ${p.name}`}
              disabled={me.passkeys.length < 2}
              title={me.passkeys.length < 2 ? 'Add another passkey before removing your only one' : 'Remove'}
              onClick={async () => { if (await confirm({ title: `Remove "${p.name}"?`, body: 'It will no longer sign you in.', action: 'Remove passkey', danger: true })) await run(() => api('DELETE', `/api/auth/passkeys/${p.id}`)); }}
            >
              <Trash2 size={15} />
            </button>
          </li>
        ))}
      </ul>
      <button className="btn" disabled={busy} onClick={() => run(() => register({ passkeyName: deviceName() }), 'Passkey added')}><KeyRound size={15} /> Add a passkey on this device</button>

      <h2>Recovery codes</h2>
      <p className="muted">{me.recoveryCodesLeft} unused code{me.recoveryCodesLeft === 1 ? '' : 's'} left. Recovery codes can be used to recover when you lose your passkeys.</p>
      <button
        className="btn"
        disabled={busy}
        onClick={async () => {
          if (!(await confirm({ title: 'Make new recovery codes?', body: 'The codes you have now stop working.', action: 'Make new codes' }))) return;
          setBusy(true);
          try {
            const { recoveryCodes } = await post('/api/auth/recovery-codes');
            openDialog((close) => <RecoveryCodes codes={recoveryCodes} onDone={close} />, { label: 'Recovery codes' });
            await refreshMe();
          } catch (e) {
            toast((e as Error).message, { kind: 'error' });
          }
          setBusy(false);
        }}
      >
        Make new codes
      </button>

      <h2>Signed-in devices</h2>
      <ul className="rows">
        {others.map((s) => (
          <li key={s.id}>
            <span className="grow">
              {s.name || (s.kind === 'app' ? 'Android app' : 'Browser')}{s.id === me.session.id ? ' (current session)' : ''}
              <small className="muted">Signed in {date(s.createdAt)}, last active {date(s.lastUsedAt)}</small>
            </span>
            {s.id !== me.session.id && <button className="btn btn-quiet btn-danger-quiet" onClick={() => run(() => api('DELETE', `/api/auth/sessions/${s.id}`), 'Signed out that device')}>Sign out</button>}
          </li>
        ))}
      </ul>
    </>
  );
}

// ---- notifications --------------------------------------------------------------------------

function urlKey(b64: string): Uint8Array {
  const s = atob(b64.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}
function b64url(buf: ArrayBuffer | null): string {
  if (!buf) return '';
  return btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function Notifications() {
  const d = useData();
  const supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const [state, setState] = useState<'unknown' | 'on' | 'off' | 'blocked'>('unknown');
  const [busy, setBusy] = useState(false);
  const refresh = async () => {
    if (!supported) return;
    if (Notification.permission === 'denied') return setState('blocked');
    const reg = await navigator.serviceWorker.getRegistration();
    setState((await reg?.pushManager.getSubscription()) ? 'on' : 'off');
  };
  useEffect(() => void refresh(), []);
  const enable = async () => {
    setBusy(true);
    try {
      if ((await Notification.requestPermission()) !== 'granted') throw new Error('Notifications were not allowed for this site.');
      const reg = await navigator.serviceWorker.ready;
      const { publicKey } = await get('/api/push/key');
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlKey(publicKey) as BufferSource });
      await post('/api/push', { kind: 'webpush', endpoint: sub.endpoint, p256dh: b64url(sub.getKey('p256dh')), auth: b64url(sub.getKey('auth')) });
      toast('Notifications are on in this browser');
    } catch (e) {
      toast((e as Error).message, { kind: 'error' });
    }
    setBusy(false);
    void refresh();
  };
  const disable = async () => {
    setBusy(true);
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    if (sub) {
      await attempt(() => api('DELETE', '/api/push', { endpoint: sub.endpoint }));
      await sub.unsubscribe();
    }
    setBusy(false);
    void refresh();
  };
  const auto = d.settings.autoReminder === undefined ? 0 : d.settings.autoReminder;
  return (
    <>
      <h2>This browser</h2>
      {!supported && <p className="muted">This browser can't receive push notifications. On a phone, add todont to the home screen first; the Android app has its own notifications.</p>}
      {supported && state === 'blocked' && <p className="field-error">Notifications are blocked for this site. Allow them in the browser's site settings, then come back.</p>}
      {supported && state === 'off' && <button className="btn btn-primary" disabled={busy} onClick={enable}>Turn on notifications in this browser</button>}
      {supported && state === 'on' && (
        <div className="row">
          <span className="grow">Notifications are on in this browser.</span>
          <button className="btn" disabled={busy} onClick={() => attempt(async () => { const r = await post('/api/push/test'); if (!r.sent) throw new Error('No device accepted the test message.'); }, 'Test sent')}>Send a test</button>
          <button className="btn" disabled={busy} onClick={disable}>Turn off</button>
        </div>
      )}
      <h2>Notification settings</h2>
      <p className="muted">These settings are account-wide.</p>
      {NOTIFY_EVENTS.map(([key, label, hint]) => (
        <label key={key} className="check-row">
          <input
            type="checkbox"
            checked={d.settings.notify?.[key] !== false}
            // Only this switch: another device may be flipping a different one at the same moment.
            onChange={(e) => saveSettings({ notify: { [key]: e.target.checked } })}
          />
          <span>
            {label}
            {hint && <small className="muted">{hint}</small>}
          </span>
        </label>
      ))}
      <p className="muted small">To hear about every task added to or completed in one project, open that project's menu and choose Notifications.</p>
      <label className="field">
        <span>Automatic reminders for tasks with a time set</span>
        <select value={auto === null ? 'off' : String(auto)} onChange={(e) => saveSettings({ autoReminder: e.target.value === 'off' ? null : +e.target.value })}>
          <option value="off">Don't remind me</option>
          <option value="0">When they are due</option>
          <option value="10">10 minutes before</option>
          <option value="30">30 minutes before</option>
          <option value="60">1 hour before</option>
        </select>
        <small className="muted">This can be overridden on a per-task level.</small>
      </label>

    </>
  );
}

// ---- connections ------------------------------------------------------------------------------

function Connections() {
  const { me } = useSession();
  const [hooks, setHooks] = useState<{ id: string; url: string; failures: number }[]>([]);
  const loadHooks = () => get('/api/webhooks').then((r) => setHooks(r.webhooks)).catch(() => {});
  useEffect(() => void loadHooks(), []);
  if (!me) return null;
  const grants = me.sessions.filter((s) => s.kind === 'oauth');
  const tokens = me.sessions.filter((s) => s.kind === 'api' && (s.scope === 'rw' || s.scope === 'ro'));
  const feed = me.sessions.find((s) => s.scope === 'ical');
  const mail = me.sessions.find((s) => s.scope === 'email');
  const revoke = (id: string, ok: string) => attempt(() => api('DELETE', `/api/auth/sessions/${id}`), ok).then(() => refreshMe().catch(() => {}));
  const mcpUrl = `${location.origin}/mcp`;
  return (
    <>
      <h2>AI assistants (MCP)</h2>
      <p className="muted">Add this address as a custom connector in Claude or another MCP client. It will send you here to approve the connection.</p>
      <div className="secret"><code>{mcpUrl}</code><button className="btn" onClick={() => copy(mcpUrl)}><Copy size={15} /> Copy</button></div>
      <h3>Connected MCPs</h3>
      <ul className="rows">
        {grants.map((s) => (
          <li key={s.id}>
            <span className="grow">
              {s.clientName ?? s.name}
              <small className="muted">{s.scope === 'ro' ? 'Can read' : 'Can read and change'}. Connected {date(s.createdAt)}, last used {date(s.lastUsedAt)}</small>
            </span>
            <button className="btn btn-quiet btn-danger-quiet" onClick={() => revoke(s.id, 'Disconnected')}>Disconnect</button>
          </li>
        ))}
      </ul>
      {!grants.length && <p className="muted small">Nothing is connected.</p>}

      <h2>API tokens</h2>
      <p className="muted">For your own scripts. The endpoints are described in docs/API.md in the repository.</p>
      <ul className="rows">
        {tokens.map((s) => (
          <li key={s.id}>
            <span className="grow">{s.name}<small className="muted">{s.scope === 'ro' ? 'Read-only' : 'Read and write'}. Created {date(s.createdAt)}, last used {date(s.lastUsedAt)}</small></span>
            <button className="btn btn-quiet" onClick={() => revoke(s.id, 'Token revoked')}>Revoke</button>
          </li>
        ))}
      </ul>
      <div className="row">
        {(['rw', 'ro'] as const).map((scope) => (
          <button
            key={scope}
            className="btn"
            onClick={async () => {
              const name = await prompt({ title: scope === 'ro' ? 'New read-only token' : 'New token', label: 'What is it for?', placeholder: 'backup script', action: 'Create token' });
              if (!name) return;
              await attempt(async () => {
                const { token } = await post('/api/auth/tokens', { name, scope });
                showSecret('Your new token', token, 'Copy it now. It is not shown again.');
                await refreshMe();
              });
            }}
          >
            {scope === 'ro' ? 'Create read-only token' : 'Create token'}
          </button>
        ))}
      </div>

      <h2>Calendar feed</h2>
      <p className="muted">A private address your calendar app can subscribe to. It shows your open tasks that have a date.</p>
      <div className="row">
        <button
          className="btn"
          onClick={async () => {
            if (feed && !(await confirm({ title: 'Replace the calendar address?', body: 'The old address stops working; calendars using it need the new one.', action: 'Replace' }))) return;
            await attempt(async () => {
              const { path } = await post('/api/calendar-feed');
              showSecret('Calendar address', location.origin + path, 'Add this as a subscribed calendar. Anyone with the address can read your dated tasks, so keep it to yourself.');
              await refreshMe();
            });
          }}
        >
          {feed ? 'Replace the address' : 'Create the address'}
        </button>
        {feed && <button className="btn btn-quiet" onClick={() => revoke(feed.id, 'Calendar feed turned off')}>Turn off</button>}
      </div>

      <h2>Email to task</h2>
      <p className="muted">Mail sent to your private address becomes a task in your Inbox: the subject is the task, the body its description. The instance's owner has to set up Cloudflare Email Routing for this to work.</p>
      <div className="row">
        <button
          className="btn"
          onClick={() =>
            attempt(async () => {
              const { localPart } = await post('/api/email-address');
              showSecret('Your address', `${localPart}@your-domain`, 'Replace "your-domain" with the domain Email Routing is set up on. Anyone who knows the address can add tasks to your Inbox.');
              await refreshMe();
            })
          }
        >
          {mail ? 'Replace the address' : 'Create an address'}
        </button>
        {mail && <button className="btn btn-quiet" onClick={() => revoke(mail.id, 'Email address turned off')}>Turn off</button>}
      </div>

      <h2>Webhooks</h2>
      <p className="muted">todont can POST to an address of yours whenever something happens in your projects. Each call is signed with the secret shown when you add it.</p>
      <ul className="rows">
        {hooks.map((h) => (
          <li key={h.id}>
            <span className="grow">{h.url}{h.failures > 0 && <small className="field-error">{h.failures} failed deliveries in a row</small>}</span>
            <button className="btn btn-quiet btn-danger-quiet" onClick={async () => { if (await confirm({ title: 'Remove this webhook?', body: h.url, action: 'Remove webhook', danger: true })) await attempt(() => api('DELETE', `/api/webhooks/${h.id}`)).then(loadHooks); }}>Remove</button>
          </li>
        ))}
      </ul>
      <button
        className="btn"
        onClick={async () => {
          const url = await prompt({ title: 'Add a webhook', label: 'Address (https)', placeholder: 'https://example.org/hook', action: 'Add webhook' });
          if (!url) return;
          await attempt(async () => {
            const r = await post('/api/webhooks', { url });
            showSecret('Webhook secret', r.secret, 'Each request carries an X-Todont-Signature header: the HMAC-SHA256 of the body with this secret, in hex.');
          });
          void loadHooks();
        }}
      >
        Add a webhook
      </button>
    </>
  );
}

// ---- data -------------------------------------------------------------------------------------

function DataTab() {
  const d = useData();
  const fileRef = useRef<HTMLInputElement>(null);
  const todoistRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const importAll = async (file: File | undefined, which: string, ref: React.RefObject<HTMLInputElement | null>) => {
    if (!file) return;
    setBusy(which);
    try {
      const { data: incoming, unreadDates } = await readImportFile(file, d.today);
      const r = await post('/api/import', { format: 'todont-export', version: 1, data: incoming });
      let msg = `Imported ${summary(r.imported)}.`;
      if (unreadDates) msg += ` ${unreadDates} date${unreadDates === 1 ? '' : 's'} couldn't be read; each is kept in its task's description.`;
      toast(msg, { ms: 15000 });
      getStore().requestSync();
    } catch (e) {
      toast((e as Error).message, { kind: 'error' });
    }
    setBusy(null);
    if (ref.current) ref.current.value = '';
  };
  const summary = (s: Record<string, number>) => Object.entries(s).filter(([, n]) => n).map(([k, n]) => `${n} ${k}`).join(', ') || 'nothing';
  return (
    <>
      <h2>Import</h2>
      <p className="muted">
        Each project in the file is added as a new project. To add to a project you already have, open that project's menu and choose
        "Import into this project": tasks it already has are skipped.
      </p>
      <h3>From todont</h3>
      <p className="muted">A JSON export from this page or from a project's menu.</p>
      <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={(e) => void importAll(e.target.files?.[0], 'import', fileRef)} />
      <button className="btn" disabled={!!busy} onClick={() => fileRef.current?.click()}>{busy === 'import' ? 'Importing…' : 'Choose a JSON file'}</button>
      <h3>From Todoist</h3>
      <p className="muted">
        A backup zip from Todoist (Settings, Backups) or one project's CSV ("Export as CSV" in the project's menu). Todoist's files leave
        out completed tasks and attachments. The file is read in this browser.
      </p>
      <input ref={todoistRef} type="file" accept=".zip,.csv,application/zip,text/csv" hidden onChange={(e) => void importAll(e.target.files?.[0], 'todoist', todoistRef)} />
      <button className="btn" disabled={!!busy} onClick={() => todoistRef.current?.click()}>{busy === 'todoist' ? 'Importing…' : 'Choose a Todoist file'}</button>

      <h2>Export</h2>
      <p className="muted">One JSON with all data for projects, tasks, comments, labels and filters, excluding attachments.</p>
      <a className="btn" href="/api/export" download>Download JSON</a>
      <h3>For Todoist</h3>
      <p className="muted">
        A zip with one CSV per project, in the layout of Todoist's own backups. Todoist imports one CSV at a time, into a project you choose.
        Open tasks, sections, descriptions, labels, dates and comments are written; completed tasks are not.
      </p>
      <button className="btn" onClick={() => downloadTodoistZip(d)}>Download Todoist CSVs</button>
      <p className="muted small">A single project can be exported from its menu, as JSON or as a Todoist CSV.</p>

    </>
  );
}

// ---- people (admin) -----------------------------------------------------------------------------

function People() {
  const { me } = useSession();
  const [list, setList] = useState<{ users: any[]; invites: any[] } | null>(null);
  const load = () => get('/api/admin/users').then(setList).catch((e) => toast((e as Error).message, { kind: 'error' }));
  useEffect(() => void (me?.user.isAdmin && load()), [me?.user.isAdmin]);
  if (!me?.user.isAdmin) return <p className="muted">Only an admin can invite people or reset their access. Ask whoever runs this instance.</p>;
  const link = (path: string) => location.origin + path;
  return (
    <>
      <h2>Accounts</h2>
      <ul className="rows">
        {list?.users.map((u) => (
          <li key={u.id}>
            <Avatar userId={u.id} />
            <span className="grow">
              {u.name}{u.isAdmin ? ' (admin)' : ''}{u.id === me.user.id ? ' (you)' : ''}
              <small className="muted">{u.passkeys} passkey{u.passkeys === 1 ? '' : 's'}, last active {date(u.lastSeenAt)}</small>
            </span>
            <button
              className="btn btn-quiet btn-danger-quiet"
              onClick={() =>
                attempt(async () => {
                  const r = await post(`/api/admin/users/${u.id}/reset`);
                  showSecret(`Reset link for ${u.name}`, link(r.path), 'Send this link to them. It lets them add a new passkey, works once, and expires in a day.');
                })
              }
            >
              <span className="wide-only">Generate reset link</span>
              <span className="narrow-only">Reset link</span>
            </button>
            {u.id !== me.user.id && (
              <button
                className="icon-btn"
                aria-label={`Delete ${u.name}`}
                onClick={async () => {
                  if (!(await confirm({ title: `Delete ${u.name}'s account?`, body: 'Their projects and tasks are deleted. Projects that others own stay, without them.', action: 'Delete account', danger: true }))) return;
                  await attempt(() => api('DELETE', `/api/admin/users/${u.id}`), 'Account deleted');
                  void load();
                }}
              >
                <Trash2 size={15} />
              </button>
            )}
          </li>
        ))}
      </ul>
      <button
        className="btn btn-primary"
        onClick={async () => {
          const name = await prompt({ title: 'Invite someone', label: 'Their name (they can\'t change it during sign-up)', placeholder: 'sam', action: 'Create invite link' });
          if (!name) return;
          await attempt(async () => {
            const r = await post('/api/admin/invites', { name });
            showSecret(`Invite link for ${name}`, link(r.path), 'Send this link to them. It works once and expires in a week.');
          });
          void load();
        }}
      >
        Invite someone
      </button>
      {!!list?.invites.length && (
        <>
          <h3>Waiting invites</h3>
          <ul className="rows">
            {list.invites.map((i) => (
              <li key={i.id}>
                <span className="grow">
                  {i.name ?? 'Anyone with the link'}
                  {i.isAdmin ? ' (admin)' : ''}
                  <small className="muted">
                    Sent {dateTime(i.createdAt)}{i.createdBy ? ` by ${i.createdBy}` : ''}, works until {date(i.expiresAt)}
                  </small>
                </span>
                <button
                  className="btn btn-quiet btn-danger-quiet"
                  onClick={async () => {
                    if (!(await confirm({ title: `Revoke the invite${i.name ? ` for ${i.name}` : ''}?`, body: 'The link stops working.', action: 'Revoke invite', danger: true }))) return;
                    await attempt(() => api('DELETE', `/api/admin/invites/${encodeURIComponent(i.id)}`), 'Invite revoked');
                    void load();
                  }}
                >
                  Revoke
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

// ---- instance (admin) -----------------------------------------------------------------------------

function Instance() {
  const { me, instance } = useSession();
  const [origins, setOrigins] = useState<{ rpId: string; origins: string[]; fixed: boolean } | null>(null);
  const [backups, setBackups] = useState<{ enabled: boolean; lastAt: number | null; backups: { name: string; size: number; at: number }[] } | null>(null);
  const load = () => {
    get('/api/admin/origins').then(setOrigins).catch(() => {});
    get('/api/admin/backups').then(setBackups).catch(() => {});
  };
  useEffect(() => void (me?.user.isAdmin && load()), [me?.user.isAdmin]);
  if (!me?.user.isAdmin) return <p className="muted">Only an admin can change instance settings.</p>;
  const extra = origins?.origins.filter((o) => new URL(o).hostname !== origins.rpId) ?? [];
  const saveOrigins = (list: string[]) => attempt(() => api('PUT', '/api/admin/origins', { origins: list }), 'Addresses saved').then(load);
  return (
    <>
      <h2>Addresses</h2>
      <p className="muted">
        Passkeys belong to <strong>{origins?.rpId ?? instance?.rpId}</strong>, the address this instance was set up on. Other addresses listed
        here can use the same passkeys in browsers that support it (Chrome, Edge, Safari); elsewhere each address needs its own passkey.
      </p>
      <ul className="rows">
        <li><span className="grow">https://{origins?.rpId}<small className="muted">Main address</small></span></li>
        {extra.map((o) => (
          <li key={o}>
            <span className="grow">{o}</span>
            {!origins?.fixed && <button className="btn btn-quiet" onClick={() => saveOrigins(extra.filter((x) => x !== o))}>Remove</button>}
          </li>
        ))}
      </ul>
      {origins?.fixed ? (
        <p className="muted small">Addresses are set by the ORIGINS setting of the deployment.</p>
      ) : (
        <button className="btn" onClick={async () => { const o = await prompt({ title: 'Add an address', label: 'Where this instance is also reachable', placeholder: 'https://todont.example.workers.dev', action: 'Add address' }); if (o) await saveOrigins([...extra, o]); }}>
          Add an address
        </button>
      )}

      <h2>Backups</h2>
      {backups && !backups.enabled && (
        <p className="muted">
          Automatic backups and attachments need an R2 bucket, which this deployment doesn't have. See docs/SELF_HOSTING.md. Without it, D1's
          Time Travel still lets you restore the database to any minute of the last 30 days (7 on the free plan).
        </p>
      )}
      {backups?.enabled && (
        <>
          <p className="muted">A full copy of the database is written to your R2 bucket every day. Last backup: {date(backups.lastAt)}.</p>
          <ul className="rows">
            {backups.backups.slice(0, 10).map((b) => (
              <li key={b.name}>
                <span className="grow">{new Date(b.at).toLocaleString()}<small className="muted">{Math.max(1, Math.round(b.size / 1024))} kB</small></span>
                <a className="btn btn-quiet" href={`/api/admin/backups/${b.name}`} download>Download</a>
              </li>
            ))}
          </ul>
          <button className="btn" onClick={() => attempt(() => post('/api/admin/backups'), 'Backup written').then(load)}>Back up now</button>
        </>
      )}
    </>
  );
}

function Shortcuts() {
  const general: [string, string][] = [
    ['Q', 'Add a task'],
    ['/ or Ctrl K', 'Search and commands'],
    ['G then I, T, U, F', 'Go to Inbox, Today, Upcoming, Filters & Labels'],
    ['Esc', 'Close what is open'],
  ];
  const task: [string, string][] = [
    ['Enter', 'Open the focused task'],
    ['E', 'Edit the focused task'],
    ['1 to 4', "Set the focused task's priority"],
    ['M', 'Move the focused task to another project'],
    ['D', 'Duplicate the focused task to another project'],
    ['X', 'Select the focused task (or Ctrl-click a task)'],
    ['Delete', 'Delete the focused task'],
  ];
  const table = (rows: [string, string][]) => (
    <table className="shortcuts"><tbody>{rows.map(([k, v]) => <tr key={k}><th><kbd>{k}</kbd></th><td>{v}</td></tr>)}</tbody></table>
  );
  return (
    <>
      <p className="muted">Shortcuts can only be used when the cursor isn't in a text field. Task shortcuts act on the task that has keyboard focus (Tab moves between tasks).</p>
      <h2>Shortcuts</h2>
      {table(general)}
      <h2>Task shortcuts</h2>
      {table(task)}
    </>
  );
}

export function SettingsView({ tab }: { tab: string }) {
  const { me } = useSession();
  useEffect(() => {
    // Connections and sessions change outside this page (approving an assistant
    // happens in another tab), so look again whenever the tab comes back.
    const again = () => { if (document.visibilityState === 'visible') void refreshMe().catch(() => {}); };
    again();
    document.addEventListener('visibilitychange', again);
    window.addEventListener('focus', again);
    return () => { document.removeEventListener('visibilitychange', again); window.removeEventListener('focus', again); };
  }, []);
  const tabs = TABS.filter(([id]) => me?.user.isAdmin || (id !== 'people' && id !== 'instance'));
  const current = tabs.find(([id]) => id === tab)?.[0] ?? 'general';
  return (
    <div className="page page-settings">
      <header className="page-head"><div className="page-title"><SettingsIcon size={24} className="page-icon" /><h1>Settings</h1></div></header>
      <div className="settings">
        <nav className="settings-tabs" aria-label="Settings sections">
          {tabs.map(([id, label, Icon]) => (
            <a key={id} href={`/settings/${id}`} onClick={onLinkClick} className={id === current ? 'is-active' : ''} aria-current={id === current ? 'page' : undefined}>
              <Icon size={16} /> {label}
            </a>
          ))}
        </nav>
        <div className="settings-body">
          {current === 'general' && <General />}
          {current === 'account' && <Account />}
          {current === 'notifications' && <Notifications />}
          {current === 'connections' && <Connections />}
          {current === 'data' && <DataTab />}
          {current === 'people' && <People />}
          {current === 'instance' && <Instance />}
          {current === 'shortcuts' && <Shortcuts />}
        </div>
      </div>
    </div>
  );
}


