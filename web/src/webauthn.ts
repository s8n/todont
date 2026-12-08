// Passkey ceremonies against the server.

import { startAuthentication, startRegistration } from '@simplewebauthn/browser';
import { post } from './api';

/**
 * Whether this browser can use the instance's passkeys from a secondary
 * domain (WebAuthn related origins). Where it cannot, the server binds a
 * passkey to the domain the page is on instead.
 */
async function relatedOrigins(): Promise<boolean> {
  try {
    const caps = await (PublicKeyCredential as any).getClientCapabilities?.();
    return !!caps?.relatedOrigins;
  } catch {
    return false;
  }
}

export function passkeysAvailable(): boolean {
  return typeof PublicKeyCredential !== 'undefined';
}

export function deviceName(): string {
  const ua = navigator.userAgent;
  const browser = /Firefox\//.test(ua) ? 'Firefox' : /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Mac OS X/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : '';
  return os ? `${browser} on ${os}` : browser;
}

function explain(e: unknown): Error {
  const err = e as Error;
  if (err?.name === 'NotAllowedError') return new Error('The passkey prompt was dismissed or timed out.');
  if (err?.name === 'InvalidStateError') return new Error('This device already has a passkey for this account.');
  if (err?.name === 'SecurityError') return new Error("This browser won't use the instance's passkeys on this domain. Open the instance on its main address.");
  return err instanceof Error ? err : new Error(String(e));
}

export async function login(): Promise<void> {
  const related = await relatedOrigins();
  const { challengeId, options } = await post('/api/auth/login/options', { related });
  let response;
  try {
    response = await startAuthentication({ optionsJSON: options });
  } catch (e) {
    throw explain(e);
  }
  await post('/api/auth/login/verify', { challengeId, response, deviceName: deviceName() });
}

export interface RegisterResult {
  recoveryCodes?: string[];
}

/** Create a passkey: for a new account (token + name), from a reset link (token), or as an extra one when signed in. */
export async function register(opts: { token?: string; name?: string; passkeyName?: string } = {}): Promise<RegisterResult> {
  const related = await relatedOrigins();
  const { challengeId, options } = await post('/api/auth/register/options', { token: opts.token, name: opts.name, related });
  let response;
  try {
    response = await startRegistration({ optionsJSON: options });
  } catch (e) {
    throw explain(e);
  }
  return post('/api/auth/register/verify', { challengeId, response, passkeyName: opts.passkeyName ?? deviceName(), deviceName: deviceName() });
}
