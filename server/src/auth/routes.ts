// Accounts: passkey registration and login, recovery codes, invite and reset
// links, and the settings-page lists of passkeys, sessions and tokens.

import { Hono } from 'hono';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';
import { memberId, newId } from '@todont/shared';
import { bad, type Env } from '../env';
import { BUMP_SEQ, SEQ, b64url, fromB64url, randomToken, sha256 } from '../db';
import { adoptOrigin, getInstance, pickRpId, requestOrigin, setExtraOrigins, type Instance } from './instance';
import {
  createSession,
  interactiveOnly,
  requireAuth,
  sessionCookie,
  authenticate,
  type AppEnv,
} from './session';

const MIN = 60_000;
const DAY = 86_400_000;

async function userCount(env: Env): Promise<number> {
  const r = await env.DB.prepare('SELECT count(*) AS n FROM users WHERE deletedAt IS NULL').first<{ n: number }>();
  return r?.n ?? 0;
}

/**
 * Origins a passkey response may have been made on: the instance's listed
 * domains, the Android app, and the host this request arrived at (never the
 * Origin header, which is the caller's own claim).
 */
function allowedOrigins(inst: Instance, reqUrl: string): string[] {
  return [...new Set([...inst.origins, ...inst.androidOrigins, new URL(reqUrl).origin])];
}

/** Refuse ceremonies from pages that are not this instance. */
function checkOrigin(inst: Instance, origin: string, reqUrl: string): void {
  if (origin === new URL(reqUrl).origin || inst.origins.includes(origin)) return;
  bad('This domain is not one of the instance\'s origins', 403);
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function cleanName(name: unknown): string {
  if (typeof name !== 'string') bad('A name is needed');
  const n = name.trim().replace(/\s+/g, ' ');
  if (n.length < 1 || n.length > 40) bad('Names are 1 to 40 characters long');
  return n;
}

async function nameTaken(env: Env, name: string, exceptId?: string): Promise<boolean> {
  const r = await env.DB
    .prepare('SELECT id FROM users WHERE lower(name) = lower(?1) AND deletedAt IS NULL')
    .bind(name)
    .first<{ id: string }>();
  return !!r && r.id !== exceptId;
}

/** Create an account with its inbox and settings. */
export async function createUser(env: Env, user: { id: string; name: string; isAdmin: boolean }, now: number): Promise<void> {
  const inbox = newId();
  await env.DB.batch([
    env.DB.prepare(BUMP_SEQ),
    env.DB
      .prepare(`INSERT INTO users (id, seq, updatedAt, name, isAdmin, createdAt) VALUES (?1, ${SEQ}, ?2, ?3, ?4, ?2)`)
      .bind(user.id, now, user.name, user.isAdmin ? 1 : 0),
    env.DB
      .prepare(`INSERT INTO settings (id, seq, updatedAt, userId, data) VALUES (?1, ${SEQ}, ?2, ?1, '{}')`)
      .bind(user.id, now),
    env.DB
      .prepare(
        `INSERT INTO projects (id, seq, updatedAt, name, isInbox, ownerId, createdAt) VALUES (?1, ${SEQ}, ?2, 'Inbox', 1, ?3, ?2)`,
      )
      .bind(inbox, now, user.id),
    env.DB
      .prepare(
        `INSERT INTO members (id, seq, updatedAt, projectId, userId, role, sortOrder, joinedAt) VALUES (?1, ${SEQ}, ?2, ?3, ?4, 'owner', 0, ?2)`,
      )
      .bind(memberId(inbox, user.id), now, inbox, user.id),
  ]);
}

function formatCode(raw: string): string {
  return raw.match(/.{4}/g)!.join('-');
}

async function issueRecoveryCodes(env: Env, userId: string): Promise<string[]> {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  const codes: string[] = [];
  for (let i = 0; i < 8; i++) {
    const bytes = new Uint8Array(12);
    crypto.getRandomValues(bytes);
    codes.push(formatCode([...bytes].map((b) => alphabet[b % alphabet.length]).join('')));
  }
  const stmts = [env.DB.prepare('DELETE FROM recovery_codes WHERE userId = ?1').bind(userId)];
  for (const c of codes) {
    stmts.push(env.DB.prepare('INSERT INTO recovery_codes (hash, userId) VALUES (?1, ?2)').bind(await sha256(`${userId}:${c}`), userId));
  }
  await env.DB.batch(stmts);
  return codes;
}

export interface EnrollToken {
  kind: 'invite' | 'reset';
  userId: string | null;
  name: string | null;
  isAdmin: boolean;
}

export async function mintEnrollToken(
  env: Env,
  t: EnrollToken & { createdBy?: string | null; ttl?: number },
): Promise<string> {
  const token = 'tde_' + randomToken(24);
  const now = Date.now();
  await env.DB
    .prepare(
      `INSERT INTO enroll_tokens (hash, kind, userId, name, isAdmin, createdBy, createdAt, expiresAt)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`,
    )
    .bind(await sha256(token), t.kind, t.userId, t.name, t.isAdmin ? 1 : 0, t.createdBy ?? null, now, now + (t.ttl ?? 7 * DAY))
    .run();
  return token;
}

async function readEnrollToken(env: Env, token: string): Promise<(EnrollToken & { hash: string }) | null> {
  const hash = await sha256(token);
  const r = await env.DB
    .prepare('SELECT * FROM enroll_tokens WHERE hash = ?1 AND usedAt IS NULL AND expiresAt > ?2')
    .bind(hash, Date.now())
    .first<{ kind: 'invite' | 'reset'; userId: string | null; name: string | null; isAdmin: number }>();
  return r ? { kind: r.kind, userId: r.userId, name: r.name, isAdmin: !!r.isAdmin, hash } : null;
}

interface ChallengeData {
  purpose: 'register' | 'login';
  /** Registration: who the passkey is for. */
  userId?: string;
  newUser?: { name: string; isAdmin: boolean };
  tokenHash?: string;
  setup?: boolean;
}

async function saveChallenge(env: Env, challenge: string, rpId: string, data: ChallengeData): Promise<string> {
  const id = randomToken(16);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM challenges WHERE expiresAt < ?1').bind(Date.now()),
    env.DB
      .prepare('INSERT INTO challenges (id, challenge, rpId, data, expiresAt) VALUES (?1, ?2, ?3, ?4, ?5)')
      .bind(id, challenge, rpId, JSON.stringify(data), Date.now() + 10 * MIN),
  ]);
  return id;
}

async function takeChallenge(env: Env, id: unknown, purpose: string): Promise<{ challenge: string; rpId: string; data: ChallengeData }> {
  if (typeof id !== 'string') bad('challengeId is missing');
  const r = await env.DB
    .prepare('DELETE FROM challenges WHERE id = ?1 AND expiresAt > ?2 RETURNING challenge, rpId, data')
    .bind(id, Date.now())
    .first<{ challenge: string; rpId: string; data: string }>();
  if (!r) bad('The sign-in attempt expired; try again', 400, 'challenge_expired');
  const data = JSON.parse(r.data) as ChallengeData;
  if (data.purpose !== purpose) bad('Wrong kind of challenge');
  return { challenge: r.challenge, rpId: r.rpId, data };
}

export const auth = new Hono<AppEnv>();

// ---- public ------------------------------------------------------------------

auth.get('/instance', async (c) => {
  const inst = await getInstance(c.env);
  return c.json({
    name: inst.name,
    needsSetup: (await userCount(c.env)) === 0,
    rpId: inst.rpId,
    origins: inst.origins,
    attachments: !!c.env.FILES,
  });
});

/** Look at an invite or reset link before using it. */
auth.post('/auth/enroll/check', async (c) => {
  const { token } = await c.req.json<{ token?: string }>();
  const t = token ? await readEnrollToken(c.env, token) : null;
  if (!t) bad('This link has expired or was already used', 404);
  let name = t.name;
  if (t.userId) {
    name = (await c.env.DB.prepare('SELECT name FROM users WHERE id = ?1').bind(t.userId).first<{ name: string }>())?.name ?? null;
  }
  return c.json({ kind: t.kind, name });
});

auth.post('/auth/register/options', async (c) => {
  const body = await c.req.json<{ token?: string; name?: string; related?: boolean }>();
  const env = c.env;
  const origin = requestOrigin(c.req.raw);
  let inst = await getInstance(env);
  const data: ChallengeData = { purpose: 'register' };
  let userName: string;

  const session = await authenticate(env, c.req.raw);
  if (session && !body.token) {
    // Signed in: adding another passkey to one's own account.
    if (session.kind !== 'web' && session.kind !== 'app') bad('Sign in to do this', 403);
    data.userId = session.userId;
    userName = session.userName;
  } else if ((await userCount(env)) === 0) {
    // First run. The setup secret proves the visitor is the instance's owner.
    if (!env.SETUP_TOKEN) bad('Set the SETUP_TOKEN secret to create the first account', 503, 'no_setup_token');
    if (!body.token || !timingSafeEqual(body.token, env.SETUP_TOKEN)) bad('Wrong setup token', 403);
    userName = cleanName(body.name);
    data.userId = newId();
    data.newUser = { name: userName, isAdmin: true };
    data.setup = true;
    if (!inst.rpId) {
      await adoptOrigin(env, origin);
      inst = await getInstance(env);
    }
  } else {
    const t = body.token ? await readEnrollToken(env, body.token) : null;
    if (!t) bad('This link has expired or was already used', 403);
    data.tokenHash = t.hash;
    if (t.userId) {
      const u = await env.DB.prepare('SELECT name FROM users WHERE id = ?1 AND deletedAt IS NULL').bind(t.userId).first<{ name: string }>();
      if (!u) bad('The account no longer exists', 404);
      data.userId = t.userId;
      userName = u.name;
    } else {
      userName = cleanName(body.name ?? t.name);
      if (await nameTaken(env, userName)) bad('That name is taken', 409, 'name_taken');
      data.userId = newId();
      data.newUser = { name: userName, isAdmin: t.isAdmin };
    }
  }
  if (!inst.rpId) bad('The instance is not set up yet', 503);
  checkOrigin(inst, origin, c.req.url);

  const rpId = pickRpId(inst, origin, body.related);
  const existing = await env.DB
    .prepare('SELECT id, transports FROM credentials WHERE userId = ?1 AND rpId = ?2')
    .bind(data.userId, rpId)
    .all<{ id: string; transports: string | null }>();
  const options = await generateRegistrationOptions({
    rpName: inst.name,
    rpID: rpId,
    userName,
    userDisplayName: userName,
    userID: new TextEncoder().encode(data.userId!) as Uint8Array<ArrayBuffer>,
    attestationType: 'none',
    authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    excludeCredentials: existing.results.map((r) => ({ id: r.id, transports: r.transports ? JSON.parse(r.transports) : undefined })),
  });
  const challengeId = await saveChallenge(env, options.challenge, rpId, data);
  return c.json({ challengeId, options });
});

auth.post('/auth/register/verify', async (c) => {
  const body = await c.req.json<{ challengeId?: string; response?: any; passkeyName?: string; kind?: 'web' | 'app'; deviceName?: string }>();
  const env = c.env;
  const { challenge, rpId, data } = await takeChallenge(env, body.challengeId, 'register');
  const inst = await getInstance(env);

  let verified;
  try {
    verified = await verifyRegistrationResponse({
      response: body.response,
      expectedChallenge: challenge,
      expectedOrigin: allowedOrigins(inst, c.req.url),
      expectedRPID: rpId,
      requireUserVerification: true,
    });
  } catch (e) {
    bad(`The passkey could not be verified: ${(e as Error).message}`);
  }
  if (!verified.verified) bad('The passkey could not be verified');
  const cred = verified.registrationInfo.credential;
  const now = Date.now();

  if (data.setup && (await userCount(env)) > 0) bad('The instance is already set up', 409);
  let reset = false;
  if (data.tokenHash) {
    // Claim the link; if someone else used it in the meantime, stop here.
    const used = await env.DB
      .prepare('UPDATE enroll_tokens SET usedAt = ?1 WHERE hash = ?2 AND usedAt IS NULL RETURNING kind')
      .bind(now, data.tokenHash)
      .first<{ kind: string }>();
    if (!used) bad('This link was already used', 403);
    reset = used.kind === 'reset';
  }
  if (data.newUser) {
    if (await nameTaken(env, data.newUser.name)) bad('That name is taken', 409, 'name_taken');
    await createUser(env, { id: data.userId!, ...data.newUser }, now);
    // Everyone's list of people to share with just grew.
    c.executionCtx.waitUntil(env.HUB.get(env.HUB.idFromName('hub')).pokeAll().catch(() => {}));
  }
  await env.DB
    .prepare(
      `INSERT INTO credentials (id, userId, publicKey, counter, transports, rpId, name, createdAt)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`,
    )
    .bind(
      cred.id, data.userId, b64url(cred.publicKey), cred.counter,
      cred.transports ? JSON.stringify(cred.transports) : null, rpId,
      (body.passkeyName ?? '').slice(0, 80) || 'Passkey', now,
    )
    .run();

  const existing = await authenticate(env, c.req.raw).catch(() => null);
  const res: Record<string, unknown> = { ok: true, userId: data.userId };
  if (data.newUser) res.recoveryCodes = await issueRecoveryCodes(env, data.userId!);
  let keep = existing && existing.userId === data.userId ? existing.sessionId : null;
  if (!keep) {
    const kind = body.kind === 'app' ? 'app' : 'web';
    const s = await createSession(env, data.userId!, kind, { name: (body.deviceName ?? '').slice(0, 80) });
    if (kind === 'web') c.header('Set-Cookie', sessionCookie(s.token, c.req.raw));
    else res.token = s.token;
    keep = s.id;
  }
  if (reset) {
    // Access was reset, perhaps because someone else got in. Everything that could let them
    // back in or keep them informed ends here: other sign-ins, tokens and assistant connections,
    // device registrations, other passkeys, old recovery codes, webhooks and unused links.
    await env.DB.batch([
      env.DB.prepare('DELETE FROM push_endpoints WHERE userId = ?1 AND (sessionId IS NULL OR sessionId <> ?2)').bind(data.userId, keep),
      env.DB.prepare('DELETE FROM sessions WHERE userId = ?1 AND id <> ?2').bind(data.userId, keep),
      env.DB.prepare('DELETE FROM credentials WHERE userId = ?1 AND id <> ?2').bind(data.userId, cred.id),
      env.DB.prepare('DELETE FROM webhooks WHERE userId = ?1').bind(data.userId),
      env.DB.prepare('UPDATE enroll_tokens SET usedAt = ?2 WHERE userId = ?1 AND usedAt IS NULL').bind(data.userId, now),
    ]);
    res.recoveryCodes = await issueRecoveryCodes(env, data.userId!);
    res.signedOutElsewhere = true;
  }
  return c.json(res);
});

auth.post('/auth/login/options', async (c) => {
  const body = await c.req.json<{ related?: boolean }>().catch(() => ({}) as { related?: boolean });
  const inst = await getInstance(c.env);
  if (!inst.rpId) bad('The instance is not set up yet', 503, 'needs_setup');
  const origin = requestOrigin(c.req.raw);
  checkOrigin(inst, origin, c.req.url);
  const rpId = pickRpId(inst, origin, body.related);
  const options = await generateAuthenticationOptions({ rpID: rpId, userVerification: 'required' });
  const challengeId = await saveChallenge(c.env, options.challenge, rpId, { purpose: 'login' });
  return c.json({ challengeId, options });
});

auth.post('/auth/login/verify', async (c) => {
  const body = await c.req.json<{ challengeId?: string; response?: any; kind?: 'web' | 'app'; deviceName?: string }>();
  const env = c.env;
  const { challenge, rpId } = await takeChallenge(env, body.challengeId, 'login');
  const inst = await getInstance(env);
  const credId = body.response?.id;
  const cred = typeof credId === 'string'
    ? await env.DB
        .prepare('SELECT c.* FROM credentials c JOIN users u ON u.id = c.userId AND u.deletedAt IS NULL WHERE c.id = ?1')
        .bind(credId)
        .first<{ id: string; userId: string; publicKey: string; counter: number; transports: string | null }>()
    : null;
  if (!cred) bad('This passkey is not known here', 401, 'unknown_passkey');

  let verified;
  try {
    verified = await verifyAuthenticationResponse({
      response: body.response,
      expectedChallenge: challenge,
      expectedOrigin: allowedOrigins(inst, c.req.url),
      expectedRPID: rpId,
      credential: {
        id: cred.id,
        publicKey: fromB64url(cred.publicKey) as Uint8Array<ArrayBuffer>,
        counter: cred.counter,
        transports: cred.transports ? JSON.parse(cred.transports) : undefined,
      },
      requireUserVerification: true,
    });
  } catch (e) {
    bad(`Sign-in failed: ${(e as Error).message}`, 401);
  }
  if (!verified.verified) bad('Sign-in failed', 401);
  await env.DB
    .prepare('UPDATE credentials SET counter = ?1, lastUsedAt = ?2 WHERE id = ?3')
    .bind(verified.authenticationInfo.newCounter, Date.now(), cred.id)
    .run();

  const kind = body.kind === 'app' ? 'app' : 'web';
  const s = await createSession(env, cred.userId, kind, { name: (body.deviceName ?? '').slice(0, 80) });
  if (kind === 'web') {
    c.header('Set-Cookie', sessionCookie(s.token, c.req.raw));
    return c.json({ ok: true, userId: cred.userId });
  }
  return c.json({ ok: true, userId: cred.userId, token: s.token });
});

/** Trade a recovery code for a link that enrolls a new passkey. */
auth.post('/auth/recover', async (c) => {
  const body = await c.req.json<{ name?: string; code?: string }>();
  const env = c.env;
  const fail: () => never = () => bad('That name and code do not match', 403);
  if (typeof body.name !== 'string' || typeof body.code !== 'string') fail();
  const user = await env.DB
    .prepare('SELECT id FROM users WHERE lower(name) = lower(?1) AND deletedAt IS NULL')
    .bind(body.name.trim())
    .first<{ id: string }>();
  if (!user) fail();
  const raw = body.code.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (raw.length !== 12) fail();
  const used = await env.DB
    .prepare('UPDATE recovery_codes SET usedAt = ?1 WHERE hash = ?2 AND userId = ?3 AND usedAt IS NULL RETURNING hash')
    .bind(Date.now(), await sha256(`${user.id}:${formatCode(raw)}`), user.id)
    .first();
  if (!used) fail();
  const token = await mintEnrollToken(env, { kind: 'reset', userId: user.id, name: null, isAdmin: false, ttl: 30 * MIN });
  return c.json({ token });
});

auth.post('/auth/logout', async (c) => {
  const a = await authenticate(c.env, c.req.raw).catch(() => null);
  if (a) {
    await c.env.DB.batch([
      c.env.DB.prepare('DELETE FROM sessions WHERE id = ?1').bind(a.sessionId),
      c.env.DB.prepare('DELETE FROM push_endpoints WHERE sessionId = ?1').bind(a.sessionId),
    ]);
  }
  c.header('Set-Cookie', sessionCookie(null, c.req.raw));
  return c.json({ ok: true });
});

// ---- signed in ---------------------------------------------------------------

auth.get('/me', requireAuth(), async (c) => {
  const a = c.get('auth');
  const db = c.env.DB;
  const [passkeys, sessions, codes, clients] = await db.batch([
    db.prepare('SELECT id, name, rpId, createdAt, lastUsedAt FROM credentials WHERE userId = ?1 ORDER BY createdAt').bind(a.userId),
    db
      .prepare(
        `SELECT s.id, s.kind, s.name, s.scope, s.clientId, s.createdAt, s.lastUsedAt, s.expiresAt, o.name AS clientName
         FROM sessions s LEFT JOIN oauth_clients o ON o.id = s.clientId WHERE s.userId = ?1 ORDER BY s.lastUsedAt DESC`,
      )
      .bind(a.userId),
    db.prepare('SELECT count(*) AS n FROM recovery_codes WHERE userId = ?1 AND usedAt IS NULL').bind(a.userId),
    db.prepare('SELECT 1'),
  ]);
  void clients;
  return c.json({
    user: { id: a.userId, name: a.userName, isAdmin: a.isAdmin },
    session: { id: a.sessionId, kind: a.kind, scope: a.scope },
    passkeys: passkeys!.results,
    sessions: sessions!.results,
    recoveryCodesLeft: (codes!.results[0] as { n: number }).n,
  });
});

auth.patch('/me', requireAuth(), async (c) => {
  interactiveOnly(c);
  const a = c.get('auth');
  const name = cleanName((await c.req.json<{ name?: string }>()).name);
  if (await nameTaken(c.env, name, a.userId)) bad('That name is taken', 409, 'name_taken');
  await c.env.DB.batch([
    c.env.DB.prepare(BUMP_SEQ),
    c.env.DB.prepare(`UPDATE users SET name = ?1, updatedAt = ?2, seq = ${SEQ} WHERE id = ?3`).bind(name, Date.now(), a.userId),
  ]);
  c.executionCtx.waitUntil(c.env.HUB.get(c.env.HUB.idFromName('hub')).pokeAll().catch(() => {}));
  return c.json({ ok: true, name });
});

auth.patch('/auth/passkeys/:id', requireAuth(), async (c) => {
  interactiveOnly(c);
  const { name } = await c.req.json<{ name?: string }>();
  await c.env.DB
    .prepare('UPDATE credentials SET name = ?1 WHERE id = ?2 AND userId = ?3')
    .bind(String(name ?? '').slice(0, 80) || 'Passkey', c.req.param('id'), c.get('auth').userId)
    .run();
  return c.json({ ok: true });
});

auth.delete('/auth/passkeys/:id', requireAuth(), async (c) => {
  interactiveOnly(c);
  const a = c.get('auth');
  const n = await c.env.DB.prepare('SELECT count(*) AS n FROM credentials WHERE userId = ?1').bind(a.userId).first<{ n: number }>();
  if ((n?.n ?? 0) <= 1) bad('This is your only passkey. Add another before removing it.', 409);
  await c.env.DB.prepare('DELETE FROM credentials WHERE id = ?1 AND userId = ?2').bind(c.req.param('id'), a.userId).run();
  return c.json({ ok: true });
});

auth.post('/auth/recovery-codes', requireAuth(), async (c) => {
  interactiveOnly(c);
  return c.json({ recoveryCodes: await issueRecoveryCodes(c.env, c.get('auth').userId) });
});

auth.delete('/auth/sessions/:id', requireAuth(), async (c) => {
  interactiveOnly(c);
  const id = c.req.param('id');
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM sessions WHERE id = ?1 AND userId = ?2').bind(id, c.get('auth').userId),
    c.env.DB.prepare('DELETE FROM push_endpoints WHERE sessionId = ?1 AND userId = ?2').bind(id, c.get('auth').userId),
  ]);
  return c.json({ ok: true });
});

/** Personal API tokens, for scripts and the REST API. */
auth.post('/auth/tokens', requireAuth(), async (c) => {
  interactiveOnly(c);
  const body = await c.req.json<{ name?: string; scope?: string }>();
  const s = await createSession(c.env, c.get('auth').userId, 'api', {
    name: String(body.name ?? '').slice(0, 80) || 'API token',
    scope: body.scope === 'ro' ? 'ro' : 'rw',
  });
  return c.json({ id: s.id, token: s.token });
});

// ---- admin -------------------------------------------------------------------

auth.get('/admin/users', requireAuth({ admin: true }), async (c) => {
  const r = await c.env.DB
    .prepare(
      `SELECT u.id, u.name, u.isAdmin, u.createdAt,
              (SELECT count(*) FROM credentials c WHERE c.userId = u.id) AS passkeys,
              (SELECT max(lastUsedAt) FROM sessions s WHERE s.userId = u.id) AS lastSeenAt
       FROM users u WHERE u.deletedAt IS NULL ORDER BY u.createdAt`,
    )
    .all();
  const invites = await c.env.DB
    // The token's hash identifies an invite for revoking; the link itself can't be recovered from it.
    .prepare(
      `SELECT e.hash AS id, e.name, e.isAdmin, e.createdAt, e.expiresAt, u.name AS createdBy
       FROM enroll_tokens e LEFT JOIN users u ON u.id = e.createdBy
       WHERE e.kind = 'invite' AND e.usedAt IS NULL AND e.expiresAt > ?1 ORDER BY e.createdAt DESC`,
    )
    .bind(Date.now())
    .all();
  return c.json({ users: r.results.map((u) => ({ ...u, isAdmin: !!u.isAdmin })), invites: invites.results });
});

auth.post('/admin/invites', requireAuth({ admin: true }), async (c) => {
  const body = await c.req.json<{ name?: string; isAdmin?: boolean }>();
  const name = body.name ? cleanName(body.name) : null;
  if (name && (await nameTaken(c.env, name))) bad('That name is taken', 409, 'name_taken');
  const token = await mintEnrollToken(c.env, { kind: 'invite', userId: null, name, isAdmin: !!body.isAdmin, createdBy: c.get('auth').userId });
  return c.json({ token, path: `/enroll#${token}` });
});

/** Withdraw an unused invite link: it stops working at once. */
auth.delete('/admin/invites/:id', requireAuth({ admin: true }), async (c) => {
  await c.env.DB
    .prepare("UPDATE enroll_tokens SET expiresAt = ?1 WHERE hash = ?2 AND kind = 'invite' AND usedAt IS NULL")
    .bind(Date.now(), c.req.param('id'))
    .run();
  return c.json({ ok: true });
});

auth.post('/admin/users/:id/reset', requireAuth({ admin: true }), async (c) => {
  const id = c.req.param('id');
  const u = await c.env.DB.prepare('SELECT id FROM users WHERE id = ?1 AND deletedAt IS NULL').bind(id).first();
  if (!u) bad('No such user', 404);
  const token = await mintEnrollToken(c.env, { kind: 'reset', userId: id, name: null, isAdmin: false, createdBy: c.get('auth').userId, ttl: DAY });
  return c.json({ token, path: `/enroll#${token}` });
});

auth.delete('/admin/users/:id', requireAuth({ admin: true }), async (c) => {
  const id = c.req.param('id');
  if (id === c.get('auth').userId) bad('You cannot delete your own account here', 409);
  const now = Date.now();
  const db = c.env.DB;
  // Projects the user owns go with them; shared projects they were only a member of stay.
  await db.batch([
    db.prepare(BUMP_SEQ),
    db.prepare(`UPDATE users SET deletedAt = ?1, updatedAt = ?1, seq = ${SEQ} WHERE id = ?2`).bind(now, id),
    ...(['sections', 'tasks', 'comments', 'members'] as const).map((t) =>
      db
        .prepare(`UPDATE ${t} SET deletedAt = ?1, updatedAt = ?1, seq = ${SEQ} WHERE deletedAt IS NULL AND projectId IN (SELECT id FROM projects WHERE ownerId = ?2)`)
        .bind(now, id),
    ),
    db.prepare(`UPDATE projects SET deletedAt = ?1, updatedAt = ?1, seq = ${SEQ} WHERE ownerId = ?2 AND deletedAt IS NULL`).bind(now, id),
    db.prepare(`UPDATE members SET deletedAt = ?1, updatedAt = ?1, seq = ${SEQ} WHERE userId = ?2 AND deletedAt IS NULL`).bind(now, id),
    db.prepare(`UPDATE tasks SET assigneeId = NULL, updatedAt = ?1, seq = ${SEQ} WHERE assigneeId = ?2`).bind(now, id),
    ...['sessions', 'credentials', 'recovery_codes', 'push_endpoints', 'webhooks'].map((t) =>
      db.prepare(`DELETE FROM ${t} WHERE userId = ?1`).bind(id),
    ),
    ...(['labels', 'filters', 'reminders', 'settings'] as const).map((t) =>
      db.prepare(`UPDATE ${t} SET deletedAt = ?1, updatedAt = ?1, seq = ${SEQ} WHERE userId = ?2 AND deletedAt IS NULL`).bind(now, id),
    ),
  ]);
  const hub = c.env.HUB.get(c.env.HUB.idFromName('hub'));
  await hub.drop(id);
  c.executionCtx.waitUntil(hub.pokeAll().catch(() => {}));
  return c.json({ ok: true });
});

auth.get('/admin/origins', requireAuth({ admin: true }), async (c) => {
  const inst = await getInstance(c.env);
  return c.json({ rpId: inst.rpId, origins: inst.origins, fixed: !!c.env.ORIGINS });
});

auth.put('/admin/origins', requireAuth({ admin: true }), async (c) => {
  const { origins } = await c.req.json<{ origins?: string[] }>();
  if (!Array.isArray(origins)) bad('origins must be a list');
  await setExtraOrigins(c.env, origins);
  const inst = await getInstance(c.env);
  return c.json({ rpId: inst.rpId, origins: inst.origins });
});
