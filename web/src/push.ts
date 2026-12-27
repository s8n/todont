// This browser's push subscription. The browser keeps it whoever is signed in,
// while the server ties it to a sign-in, so the two are brought together here.

import { api, post } from './api';

function b64url(buf: ArrayBuffer | null): string {
  if (!buf) return '';
  return btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function currentPush(): Promise<PushSubscription | null> {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) return null;
  const reg = await navigator.serviceWorker.getRegistration();
  return (await reg?.pushManager.getSubscription()) ?? null;
}

/** Have the server send to this subscription for as long as this sign-in lasts. */
export async function registerPush(sub: PushSubscription): Promise<void> {
  await post('/api/push', { kind: 'webpush', endpoint: sub.endpoint, p256dh: b64url(sub.getKey('p256dh')), auth: b64url(sub.getKey('auth')) });
}

/** After signing in again: a subscription left from an expired session belongs to the new one. */
export async function renewPush(): Promise<void> {
  try {
    const sub = await currentPush();
    if (sub) await registerPush(sub);
  } catch {
    // Settings tries again when it is opened.
  }
}

/** End the subscription, on the server and in the browser. */
export async function dropPush(): Promise<void> {
  try {
    const sub = await currentPush();
    if (!sub) return;
    await api('DELETE', '/api/push', { endpoint: sub.endpoint }).catch(() => {});
    await sub.unsubscribe();
  } catch {
    // Nothing more to do: the server stops sending once the session has ended.
  }
}
