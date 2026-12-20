// Signed-out screens: first-time setup, sign in, using an invite or reset
// link, recovery, and the consent screen for apps connecting over OAuth.

import { useEffect, useState } from 'react';
import { KeyRound, Copy, Download } from 'lucide-react';
import { post, type InstanceInfo } from '../api';
import { boot, useSession } from '../session';
import { navigate, onLinkClick, useLocation } from '../router';
import { login, passkeysAvailable, register } from '../webauthn';
import { download } from '../transfer';

export function Wordmark({ size = 34 }: { size?: number }) {
  // The name with a line through it: a list of things already dealt with.
  return (
    <span className="wordmark" style={{ fontSize: size }} aria-label="todont">
      todont
      <svg viewBox="0 0 100 20" preserveAspectRatio="none" aria-hidden="true">
        <path d="M2 12 C 20 6, 38 15, 58 9 S 88 8, 98 11" />
      </svg>
    </span>
  );
}

function Card({ children }: { children: React.ReactNode }) {
  return (
    <main className="auth">
      <div className="auth-card">
        <Wordmark />
        {children}
      </div>
    </main>
  );
}

function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  };
  return { busy, error, run, setError };
}

function saveCodes(text: string): void {
  const file = new File([text], 'todont-recovery-codes.txt', { type: 'text/plain' });
  // On a phone or tablet, hand the file to the share sheet (Save to Files, a
  // password manager). iOS asks "View or Download?" for a download and then
  // shows no sign of it, and a web app added to its home screen can't download at all.
  const touch = matchMedia('(pointer: coarse)').matches || (navigator as { standalone?: boolean }).standalone;
  if (touch && navigator.canShare?.({ files: [file] })) {
    void navigator.share({ files: [file] }).catch(() => {});
    return;
  }
  download(file.name, file, file.type);
}

export function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const text = codes.join('\n');
  const [saved, setSaved] = useState(false);
  return (
    <div className="recovery">
      <h1>Save your recovery codes</h1>
      <p>
        If you lose every device with a passkey, one of these codes gets you back in. Each works once. They are not shown again, so keep them
        somewhere safe, like a password manager.
      </p>
      <ol className="codes">{codes.map((c) => <li key={c}><code>{c}</code></li>)}</ol>
      <div className="row">
        <button className="btn" onClick={() => { void navigator.clipboard?.writeText(text); setSaved(true); }}><Copy size={15} /> Copy</button>
        <button className="btn" onClick={() => { saveCodes(text + '\n'); setSaved(true); }}><Download size={15} /> Download</button>
      </div>
      <button className="btn btn-primary btn-block" onClick={onDone}>{saved ? 'Continue' : "I've saved them, continue"}</button>
    </div>
  );
}

function NoPasskeys() {
  return <p className="field-error">This browser doesn't support passkeys, which todont needs to sign you in. Try a current version of Firefox, Chrome or Safari.</p>;
}

function Setup({ instance }: { instance: InstanceInfo }) {
  const a = useAction();
  const [codes, setCodes] = useState<string[] | null>(null);
  if (codes) return <Card><RecoveryCodes codes={codes} onDone={() => void boot()} /></Card>;
  return (
    <Card>
      <h1>Set up {instance.name}</h1>
      <p>This instance has no accounts yet. Create the first one; it will be the admin.</p>
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          void a.run(async () => {
            const r = await register({ token: String(f.get('token')).trim(), name: String(f.get('name')).trim() });
            if (r.recoveryCodes) setCodes(r.recoveryCodes);
            else await boot();
          });
        }}
      >
        <label className="field"><span>Your name</span><input name="name" required maxLength={40} autoFocus autoComplete="username" /></label>
        <label className="field">
          <span>Setup token</span>
          <input name="token" required autoComplete="off" spellCheck={false} />
          <small className="muted">The setup token that <code>pnpm todont setup</code> printed.</small>
        </label>
        {!passkeysAvailable() && <NoPasskeys />}
        {a.error && <p className="field-error" role="alert">{a.error}</p>}
        <button className="btn btn-primary btn-block" disabled={a.busy || !passkeysAvailable()}><KeyRound size={16} /> {a.busy ? 'Waiting for your passkey…' : 'Create account with a passkey'}</button>
      </form>
      <p className="muted small">The address you are on now, {location.host}, becomes this instance's main address for passkeys. You can add more addresses later.</p>
    </Card>
  );
}

function Login({ instance }: { instance: InstanceInfo | null }) {
  const a = useAction();
  return (
    <Card>
      <h1>Sign in{instance ? ` to ${instance.name}` : ''}</h1>
      {!passkeysAvailable() && <NoPasskeys />}
      {a.error && <p className="field-error" role="alert">{a.error}</p>}
      <button className="btn btn-primary btn-block" autoFocus disabled={a.busy || !passkeysAvailable()} onClick={() => void a.run(async () => { await login(); await boot(); })}>
        <KeyRound size={16} /> {a.busy ? 'Waiting for your passkey…' : 'Sign in with a passkey'}
      </button>
      <p className="muted small">
        Lost your passkey? <a href="/recover" onClick={onLinkClick}>Use a recovery code</a>, or ask the admin for a reset link.
      </p>
    </Card>
  );
}

function Recover() {
  const a = useAction();
  return (
    <Card>
      <h1>Use a recovery code</h1>
      <p>Enter your account name and one of the codes you saved. You will then create a new passkey on this device.</p>
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          void a.run(async () => {
            const { token } = await post('/api/auth/recover', { name: f.get('name'), code: f.get('code') });
            navigate(`/enroll#${token}`);
          });
        }}
      >
        <label className="field"><span>Account name</span><input name="name" required autoFocus autoComplete="username" /></label>
        <label className="field"><span>Recovery code</span><input name="code" required placeholder="abcd-efgh-jkmn" autoComplete="off" spellCheck={false} /></label>
        {a.error && <p className="field-error" role="alert">{a.error}</p>}
        <button className="btn btn-primary btn-block" disabled={a.busy}>Continue</button>
      </form>
      <p className="muted small"><a href="/login" onClick={onLinkClick}>Back to sign in</a></p>
    </Card>
  );
}

function Enroll() {
  const a = useAction();
  const { instance } = useSession();
  const token = location.hash.slice(1);
  const [info, setInfo] = useState<{ kind: 'invite' | 'reset'; name: string | null } | null>(null);
  const [bad, setBad] = useState<string | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  useEffect(() => {
    post('/api/auth/enroll/check', { token }).then(setInfo).catch((e) => setBad((e as Error).message));
  }, [token]);
  const finish = () => {
    history.replaceState(null, '', '/today');
    void boot();
  };
  if (codes) return <Card><RecoveryCodes codes={codes} onDone={finish} /></Card>;
  if (bad) {
    return (
      <Card>
        <h1>This link can't be used</h1>
        <p>{bad}. Ask whoever sent it for a new one.</p>
        <p className="muted small"><a href="/login" onClick={onLinkClick}>Go to sign in</a></p>
      </Card>
    );
  }
  if (!info) return <Card><p className="muted">Checking the link…</p></Card>;
  return (
    <Card>
      <h1>{info.kind === 'invite' ? `You're invited${instance?.name ? ` to ${instance.name}` : ''}` : `Add a passkey for ${info.name}`}</h1>
      <p>{info.kind === 'invite' ? 'Create your account by saving the passkey to your device or password manager.' : 'This link lets you add a new passkey to your account on this device.'}</p>
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          const name = String(new FormData(e.currentTarget).get('name') ?? '').trim();
          void a.run(async () => {
            const r = await register({ token, name: name || undefined });
            if (r.recoveryCodes) setCodes(r.recoveryCodes);
            else finish();
          });
        }}
      >
        {info.kind === 'invite' && (
          <label className="field"><span>Your name</span><input name="name" required maxLength={40} defaultValue={info.name ?? ''} readOnly={!!info.name} autoFocus autoComplete="username" /></label>
        )}
        {!passkeysAvailable() && <NoPasskeys />}
        {a.error && <p className="field-error" role="alert">{a.error}</p>}
        <button className="btn btn-primary btn-block" disabled={a.busy || !passkeysAvailable()}><KeyRound size={16} /> {a.busy ? 'Waiting for your passkey…' : 'Create a passkey'}</button>
        <p className="muted small">todont only authenticates with passkeys.</p>
      </form>
    </Card>
  );
}

/** Shown to a signed-in user when an app asks for access through OAuth. */
export function Authorize() {
  const loc = useLocation();
  const { me } = useSession();
  const a = useAction();
  const params = Object.fromEntries(loc.query.entries());
  const [info, setInfo] = useState<{ name: string; redirectHost: string; scope: 'ro' | 'rw' } | null>(null);
  const [readOnly, setReadOnly] = useState(false);
  useEffect(() => {
    post('/api/oauth/client', params).then(setInfo).catch((e) => a.setError((e as Error).message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const decide = (approve: boolean) =>
    a.run(async () => {
      const { redirect } = await post('/api/oauth/approve', { ...params, approve, readOnly });
      location.href = redirect;
    });
  if (!info) {
    return (
      <Card>
        <h1>{a.error ? "This connection request can't be used" : 'Checking the request…'}</h1>
        {a.error && <p>{a.error}. Start again from the app you were connecting.</p>}
      </Card>
    );
  }
  return (
    <Card>
      <h1>Connect {info.name}?</h1>
      <p>
        <strong>{info.name}</strong> wants to use your todont account, <strong>{me?.user.name}</strong>. After you decide, you'll be sent back to{' '}
        <code>{info.redirectHost}</code>.
      </p>
      <ul className="grants">
        <li>Read your projects, tasks, labels, filters and comments</li>
        {info.scope === 'rw' && !readOnly && <li>Add, change, complete, move and delete tasks and projects</li>}
        <li>Use features added to todont later, within the same access</li>
      </ul>
      {info.scope === 'rw' && (
        <label className="check-row"><input type="checkbox" checked={readOnly} onChange={(e) => setReadOnly(e.target.checked)} /> Restrict to read-only access</label>
      )}
      <p className="muted small">It cannot manage your account, passkeys or other connections. You can disconnect it at any time in Settings, under Connections.</p>
      {a.error && <p className="field-error" role="alert">{a.error}</p>}
      <div className="row">
        <button className="btn grow" disabled={a.busy} onClick={() => void decide(false)}>Abort</button>
        <button className="btn btn-primary grow" disabled={a.busy} onClick={() => void decide(true)}>Connect</button>
      </div>
    </Card>
  );
}

export function SignedOut() {
  const { instance, phase } = useSession();
  const loc = useLocation();
  if (phase === 'unreachable') {
    return (
      <Card>
        <h1>Can't reach the server</h1>
        <p>Check your connection. Signing in needs one; after that todont also opens offline.</p>
        <button className="btn btn-primary btn-block" onClick={() => void boot()}>Try again</button>
      </Card>
    );
  }
  if (loc.route.name === 'enroll') return <Enroll />;
  if (instance?.needsSetup) return <Setup instance={instance} />;
  if (loc.route.name === 'recover') return <Recover />;
  return <Login instance={instance} />;
}

export { Enroll };
