// Web Push (RFC 8291 encryption, RFC 8292 VAPID) on WebCrypto.
// Browsers and UnifiedPush distributors take the same messages, so one sender
// serves the web app and the Android app.

import type { Env } from './env';
import { b64url, fromB64url, getMeta, setMeta } from './db';

export interface PushTarget {
  endpoint: string;
  p256dh: string;
  auth: string;
}

interface Vapid {
  publicKey: string;
  privateJwk: JsonWebKey;
}

let vapidCache: Vapid | null = null;

export async function getVapid(env: Env): Promise<Vapid> {
  if (vapidCache) return vapidCache;
  let v = await getMeta<Vapid>(env.DB, 'vapid');
  if (!v) {
    const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
    const raw = new Uint8Array((await crypto.subtle.exportKey('raw', pair.publicKey)) as ArrayBuffer);
    v = { publicKey: b64url(raw), privateJwk: (await crypto.subtle.exportKey('jwk', pair.privateKey)) as JsonWebKey };
    await setMeta(env.DB, 'vapid', v);
    // Another request may have raced us; whatever is stored wins.
    v = (await getMeta<Vapid>(env.DB, 'vapid'))!;
  }
  return (vapidCache = v);
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

const enc = new TextEncoder();

async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, len: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, len * 8));
}

/** Encrypt `payload` for a subscription. Returns the aes128gcm request body. */
export async function encryptPush(target: PushTarget, payload: Uint8Array): Promise<Uint8Array> {
  const uaPublic = fromB64url(target.p256dh);
  const authSecret = fromB64url(target.auth);
  const eph = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair;
  const asPublic = new Uint8Array((await crypto.subtle.exportKey('raw', eph.publicKey)) as ArrayBuffer);
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey } as any, eph.privateKey, 256));

  const ikm = await hkdf(authSecret, shared, concat(enc.encode('WebPush: info\0'), uaPublic, asPublic), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);

  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  // 0x02 marks the end of the last (and only) record.
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, concat(payload, new Uint8Array([2]))));
  const header = new Uint8Array(21 + asPublic.length);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, 4096);
  header[20] = asPublic.length;
  header.set(asPublic, 21);
  return concat(header, cipher);
}

async function vapidHeader(env: Env, endpoint: string, subject: string): Promise<string> {
  const v = await getVapid(env);
  const key = await crypto.subtle.importKey('jwk', v.privateJwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const head = b64url(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = b64url(
    enc.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subject })),
  );
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(`${head}.${claims}`)));
  return `vapid t=${head}.${claims}.${b64url(sig)}, k=${v.publicKey}`;
}

/** Returns 'ok', 'gone' (the subscription no longer exists) or 'failed'. */
export async function sendPush(env: Env, target: PushTarget, message: unknown, subject: string): Promise<'ok' | 'gone' | 'failed'> {
  try {
    if (!/^https:\/\//.test(target.endpoint)) return 'gone';
    const body = await encryptPush(target, enc.encode(JSON.stringify(message)));
    const res = await fetch(target.endpoint, {
      method: 'POST',
      headers: {
        'Content-Encoding': 'aes128gcm',
        'Content-Type': 'application/octet-stream',
        TTL: '86400',
        Urgency: 'high',
        Authorization: await vapidHeader(env, target.endpoint, subject),
      },
      body,
    });
    if (res.status === 404 || res.status === 410) return 'gone';
    return res.ok ? 'ok' : 'failed';
  } catch {
    return 'failed';
  }
}

export interface PushMessage {
  /** 'event' is something another member did; `event` then names the activity kind. */
  type: 'reminder' | 'test' | 'event';
  event?: string;
  title: string;
  body: string;
  taskId?: string;
  projectId?: string;
}

/** Send to every device of a user, pruning subscriptions that have gone away. */
export async function pushToUser(env: Env, userId: string, message: PushMessage): Promise<number> {
  const rows = await env.DB
    // Only devices whose sign-in still exists: a revoked session's endpoint gets nothing.
    .prepare('SELECT id, endpoint, p256dh, auth, failures FROM push_endpoints p WHERE userId = ?1 AND (sessionId IS NULL OR EXISTS (SELECT 1 FROM sessions s WHERE s.id = p.sessionId))')
    .bind(userId)
    .all<{ id: string; endpoint: string; p256dh: string; auth: string; failures: number }>();
  let sent = 0;
  const stmts: D1PreparedStatement[] = [];
  await Promise.all(
    rows.results.map(async (r) => {
      const outcome = await sendPush(env, r, message, 'mailto:todont@localhost');
      if (outcome === 'ok') {
        sent++;
        if (r.failures) stmts.push(env.DB.prepare('UPDATE push_endpoints SET failures = 0 WHERE id = ?1').bind(r.id));
      } else if (outcome === 'gone' || r.failures >= 20) {
        stmts.push(env.DB.prepare('DELETE FROM push_endpoints WHERE id = ?1').bind(r.id));
      } else {
        stmts.push(env.DB.prepare('UPDATE push_endpoints SET failures = failures + 1 WHERE id = ?1').bind(r.id));
      }
    }),
  );
  if (stmts.length) await env.DB.batch(stmts);
  return sent;
}
