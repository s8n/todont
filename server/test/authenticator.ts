// A software passkey for the tests: does what a browser plus authenticator
// would do with the options the server hands out.

import { b64url, fromB64url } from '../src/db';

const enc = new TextEncoder();

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

function head(major: number, n: number): Uint8Array {
  const m = major << 5;
  if (n < 24) return new Uint8Array([m | n]);
  if (n < 256) return new Uint8Array([m | 24, n]);
  return new Uint8Array([m | 25, n >> 8, n & 255]);
}

/** Just enough CBOR for an attestation object and a COSE key. */
function cbor(v: unknown): Uint8Array {
  if (typeof v === 'number') return v >= 0 ? head(0, v) : head(1, -1 - v);
  if (typeof v === 'string') return concat(head(3, enc.encode(v).length), enc.encode(v));
  if (v instanceof Uint8Array) return concat(head(2, v.length), v);
  if (v instanceof Map) return concat(head(5, v.size), ...[...v].flatMap(([k, x]) => [cbor(k), cbor(x)]));
  throw new Error('unsupported');
}

function der(raw: Uint8Array): Uint8Array {
  const int = (b: Uint8Array) => {
    let i = 0;
    while (i < b.length - 1 && b[i] === 0) i++;
    let x: Uint8Array = b.slice(i);
    if (x[0]! & 0x80) x = concat(new Uint8Array([0]), x);
    return concat(new Uint8Array([2, x.length]), x);
  };
  const body = concat(int(raw.slice(0, 32)), int(raw.slice(32)));
  return concat(new Uint8Array([0x30, body.length]), body);
}

async function sha(data: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', data));
}

export class Passkey {
  id = b64url(crypto.getRandomValues(new Uint8Array(16)));
  private keys!: CryptoKeyPair;
  private userHandle = '';
  counter = 0;

  async create(options: any, origin: string): Promise<any> {
    this.keys = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
    const jwk = (await crypto.subtle.exportKey('jwk', this.keys.publicKey)) as JsonWebKey;
    this.userHandle = options.user.id;
    const cose = cbor(new Map<number, unknown>([[1, 2], [3, -7], [-1, 1], [-2, fromB64url(jwk.x!)], [-3, fromB64url(jwk.y!)]]));
    const credId = fromB64url(this.id);
    const authData = concat(
      await sha(enc.encode(options.rp.id)),
      new Uint8Array([0x45, 0, 0, 0, 0]),
      new Uint8Array(16),
      new Uint8Array([credId.length >> 8, credId.length & 255]),
      credId,
      cose,
    );
    const clientData = enc.encode(JSON.stringify({ type: 'webauthn.create', challenge: options.challenge, origin, crossOrigin: false }));
    const att = cbor(new Map<string, unknown>([['fmt', 'none'], ['attStmt', new Map()], ['authData', authData]]));
    return {
      id: this.id,
      rawId: this.id,
      type: 'public-key',
      authenticatorAttachment: 'platform',
      clientExtensionResults: {},
      response: { clientDataJSON: b64url(clientData), attestationObject: b64url(att), transports: ['internal'] },
    };
  }

  async get(options: any, origin: string): Promise<any> {
    const authData = concat(await sha(enc.encode(options.rpId)), new Uint8Array([0x05, 0, 0, 0, ++this.counter]));
    const clientData = enc.encode(JSON.stringify({ type: 'webauthn.get', challenge: options.challenge, origin, crossOrigin: false }));
    const sig = new Uint8Array(
      await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, this.keys.privateKey, concat(authData, await sha(clientData))),
    );
    return {
      id: this.id,
      rawId: this.id,
      type: 'public-key',
      clientExtensionResults: {},
      response: {
        clientDataJSON: b64url(clientData),
        authenticatorData: b64url(authData),
        signature: b64url(der(sig)),
        userHandle: this.userHandle,
      },
    };
  }
}
