// What this instance is called and which domains it answers on.
//
// Passkeys belong to one domain, the "RP ID". Other domains of the same
// instance are listed as related origins (/.well-known/webauthn), which lets
// browsers use the RP ID's passkeys there too.

import { ANDROID_CERT_DEFAULT, ANDROID_PACKAGE_DEFAULT, type Env } from '../env';
import { b64url, getMeta, setMeta } from '../db';

export interface Instance {
  name: string;
  /** Null until the first account is set up. */
  rpId: string | null;
  /** Web origins that may use this instance, the RP ID's own first. */
  origins: string[];
  /** Origins the Android app presents: android:apk-key-hash:… */
  androidOrigins: string[];
  androidPackage: string;
  androidCerts: string[];
}

interface Stored {
  rpId?: string;
  origins?: string[];
}

function list(v: string | undefined): string[] {
  return (v ?? '').split(',').map((s) => s.trim()).filter(Boolean);
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.replace(/[^0-9a-fA-F]/g, '');
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function normOrigin(o: string): string | null {
  try {
    return new URL(o.includes('://') ? o : `https://${o}`).origin;
  } catch {
    return null;
  }
}

export async function getInstance(env: Env): Promise<Instance> {
  const stored = (await getMeta<Stored>(env.DB, 'instance')) ?? {};
  const rpId = env.RP_ID?.trim() || stored.rpId || null;
  const origins: string[] = [];
  const add = (o: string | null) => {
    if (o && !origins.includes(o)) origins.push(o);
  };
  if (rpId && rpId !== 'localhost') add(normOrigin(rpId));
  for (const o of [...list(env.ORIGINS), ...(stored.origins ?? [])]) add(normOrigin(o));
  const androidCerts = list(env.ANDROID_CERT_SHA256 || ANDROID_CERT_DEFAULT).map((c) => c.toUpperCase());
  return {
    name: env.INSTANCE_NAME || 'todont',
    rpId,
    origins,
    androidOrigins: androidCerts.map((c) => `android:apk-key-hash:${b64url(hexToBytes(c))}`),
    androidPackage: env.ANDROID_PACKAGE || ANDROID_PACKAGE_DEFAULT,
    androidCerts,
  };
}

/** Called when the first account is created: the domain it happens on becomes the RP ID. */
export async function adoptOrigin(env: Env, origin: string): Promise<void> {
  const stored = (await getMeta<Stored>(env.DB, 'instance')) ?? {};
  if (stored.rpId || env.RP_ID) return;
  await setMeta(env.DB, 'instance', { rpId: new URL(origin).hostname, origins: [origin, ...(stored.origins ?? [])] });
}

export async function setExtraOrigins(env: Env, origins: string[]): Promise<string[]> {
  const stored = (await getMeta<Stored>(env.DB, 'instance')) ?? {};
  const clean = [...new Set(origins.map(normOrigin).filter((o): o is string => !!o))];
  await setMeta(env.DB, 'instance', { ...stored, origins: clean });
  return clean;
}

/** The origin a request was made from: the Origin header, else the URL's own. */
export function requestOrigin(req: Request): string {
  return req.headers.get('origin') || new URL(req.url).origin;
}

/**
 * Which RP ID a ceremony on `origin` should use. `related` is the client
 * saying whether its browser supports related origins; when it does not and
 * the page is on a secondary domain, the passkey is bound to that domain.
 */
export function pickRpId(inst: Instance, origin: string, related: boolean | undefined): string {
  const rpId = inst.rpId!;
  if (origin.startsWith('android:')) return rpId;
  const host = new URL(origin).hostname;
  if (host === rpId || host.endsWith(`.${rpId}`)) return rpId;
  return related === false ? host : rpId;
}
