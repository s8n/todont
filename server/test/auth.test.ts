import { describe, expect, it } from 'vitest';
import { exports } from 'cloudflare:workers';
import { Passkey } from './authenticator';
import { E, rows } from './helpers';

// This file drives the real HTTP routes with cookies, as the web app does.
class Browser {
  cookie = '';
  constructor(public origin = 'https://todont.test') {}
  async call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<{ status: number; body: any }> {
    const res: Response = await (exports as any).default.fetch(
      new Request(this.origin + path, {
        method,
        headers: { 'Content-Type': 'application/json', Origin: this.origin, ...(this.cookie ? { Cookie: this.cookie } : {}), ...headers },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
    );
    const set = res.headers.get('set-cookie');
    if (set) this.cookie = set.split(';')[0]!.endsWith('=') ? '' : set.split(';')[0]!;
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  }
  async register(key: Passkey, body: Record<string, unknown>) {
    const o = await this.call('POST', '/api/auth/register/options', body);
    if (o.status !== 200) return o;
    return this.call('POST', '/api/auth/register/verify', {
      challengeId: o.body.challengeId,
      response: await key.create(o.body.options, this.origin),
      passkeyName: 'test key',
    });
  }
  async login(key: Passkey, related?: boolean) {
    const o = await this.call('POST', '/api/auth/login/options', { related });
    if (o.status !== 200) return o;
    return this.call('POST', '/api/auth/login/verify', { challengeId: o.body.challengeId, response: await key.get(o.body.options, this.origin) });
  }
}

describe('accounts', () => {
  let ave = new Browser();
  let aveKey = new Passkey();
  let recoveryCodes: string[] = [];

  it('needs the setup token for the first account', async () => {
    expect((await ave.call('GET', '/api/instance')).body).toMatchObject({ needsSetup: true, rpId: null });
    expect((await ave.register(new Passkey(), { name: 'mallory', token: 'wrong' })).status).toBe(403);
    expect((await ave.register(new Passkey(), { name: 'mallory' })).status).toBe(403);
    expect((await ave.call('POST', '/api/auth/login/options', {})).body.code).toBe('needs_setup');
  });

  it('sets up the first account as admin, with recovery codes and an inbox', async () => {
    const r = await ave.register(aveKey, { name: 'ave', token: 'setup-secret' });
    expect(r.status).toBe(200);
    expect(r.body.recoveryCodes).toHaveLength(8);
    recoveryCodes = r.body.recoveryCodes;
    expect(ave.cookie).toMatch(/^__Host-todont_session=tds_/);
    const me = await ave.call('GET', '/api/me');
    expect(me.body.user).toMatchObject({ name: 'ave', isAdmin: true });
    expect(me.body.passkeys).toHaveLength(1);
    expect(me.body.passkeys[0]).toMatchObject({ name: 'test key', rpId: 'todont.test' });
    expect(me.body.recoveryCodesLeft).toBe(8);
    const inst = (await ave.call('GET', '/api/instance')).body;
    expect(inst).toMatchObject({ needsSetup: false, rpId: 'todont.test', origins: ['https://todont.test'] });
    const sync = await ave.call('POST', '/api/sync', { clientId: 'c1', since: 0, ops: [] });
    expect(sync.body.changes.projects[0]).toMatchObject({ name: 'Inbox', isInbox: true });
    // The setup token is now useless.
    expect((await new Browser().register(new Passkey(), { name: 'second', token: 'setup-secret' })).status).toBe(403);
  });

  it('signs in with the passkey and signs out', async () => {
    const b = new Browser();
    expect((await b.call('GET', '/api/me')).status).toBe(401);
    expect((await b.login(aveKey)).status).toBe(200);
    expect((await b.call('GET', '/api/me')).body.user.name).toBe('ave');
    await b.call('POST', '/api/auth/logout');
    expect((await b.call('GET', '/api/me')).status).toBe(401);
    // An unknown passkey is refused.
    const stranger = new Passkey();
    const o = await b.call('POST', '/api/auth/login/options', {});
    await stranger.create({ rp: { id: 'todont.test' }, user: { id: 'x' }, challenge: 'x' }, b.origin);
    const r = await b.call('POST', '/api/auth/login/verify', { challengeId: o.body.challengeId, response: await stranger.get(o.body.options, b.origin) });
    expect(r.status).toBe(401);
  });

  it('refuses a replayed or forged login', async () => {
    const b = new Browser();
    const o = await b.call('POST', '/api/auth/login/options', {});
    const response = await aveKey.get(o.body.options, b.origin);
    expect((await b.call('POST', '/api/auth/login/verify', { challengeId: o.body.challengeId, response })).status).toBe(200);
    // Same challenge again: it was consumed.
    expect((await b.call('POST', '/api/auth/login/verify', { challengeId: o.body.challengeId, response })).body.code).toBe('challenge_expired');
    // A response made for another site's origin.
    const o2 = await b.call('POST', '/api/auth/login/options', {});
    const evil = await aveKey.get(o2.body.options, 'https://evil.example');
    expect((await b.call('POST', '/api/auth/login/verify', { challengeId: o2.body.challengeId, response: evil })).status).toBe(401);
  });

  it('refuses cross-site writes that ride on the cookie', async () => {
    const r = await ave.call('POST', '/api/sync', { clientId: 'c1', since: 0, ops: [] }, { Origin: 'https://evil.example' });
    expect(r.status).toBe(403);
  });

  it('adds a second passkey and will not remove the last one', async () => {
    const second = new Passkey();
    expect((await ave.register(second, {})).status).toBe(200);
    let me = (await ave.call('GET', '/api/me')).body;
    expect(me.passkeys).toHaveLength(2);
    expect((await ave.call('DELETE', `/api/auth/passkeys/${second.id}`)).status).toBe(200);
    expect((await ave.call('DELETE', `/api/auth/passkeys/${aveKey.id}`)).status).toBe(409);
    me = (await ave.call('GET', '/api/me')).body;
    expect(me.passkeys).toHaveLength(1);
  });

  it('invites a second user through a single-use link', async () => {
    const inv = await ave.call('POST', '/api/admin/invites', { name: 'sam' });
    expect(inv.body.path).toMatch(/^\/enroll#tde_/);
    const sam = new Browser();
    expect((await sam.call('POST', '/api/auth/enroll/check', { token: inv.body.token })).body).toEqual({ kind: 'invite', name: 'sam' });
    const samKey = new Passkey();
    const r = await sam.register(samKey, { token: inv.body.token });
    expect(r.status).toBe(200);
    expect(r.body.recoveryCodes).toHaveLength(8);
    expect((await sam.call('GET', '/api/me')).body.user).toMatchObject({ name: 'sam', isAdmin: false });
    // The link is spent, and sam is not an admin.
    expect((await new Browser().register(new Passkey(), { token: inv.body.token })).status).toBe(403);
    expect((await sam.call('GET', '/api/admin/users')).status).toBe(403);
    expect((await ave.call('GET', '/api/admin/users')).body.users.map((u: any) => u.name)).toEqual(['ave', 'sam']);
    // Names are unique whatever the case.
    expect((await ave.call('POST', '/api/admin/invites', { name: 'Sam' })).status).toBe(409);
  });

  it('recovers an account with a recovery code, once', async () => {
    const b = new Browser();
    expect((await b.call('POST', '/api/auth/recover', { name: 'ave', code: 'aaaa-bbbb-cccc' })).status).toBe(403);
    const r = await b.call('POST', '/api/auth/recover', { name: 'AVE', code: recoveryCodes[0]!.toUpperCase() });
    expect(r.status).toBe(200);
    const fresh = new Passkey();
    const reg = await b.register(fresh, { token: r.body.token });
    expect(reg.status).toBe(200);
    // A reset replaces the recovery codes and removes the other passkeys, in case someone else got in.
    expect(reg.body.recoveryCodes).toHaveLength(8);
    expect((await b.call('GET', '/api/me')).body.user.name).toBe('ave');
    expect((await b.call('GET', '/api/me')).body.recoveryCodesLeft).toBe(8);
    expect((await b.call('GET', '/api/me')).body.passkeys).toHaveLength(1);
    expect((await new Browser().login(aveKey)).status).not.toBe(200);
    recoveryCodes = reg.body.recoveryCodes;
    aveKey = fresh;
    expect((await new Browser().login(fresh)).status).toBe(200);
    // Getting back in this way ends every other sign-in of the account.
    expect(reg.body.signedOutElsewhere).toBe(true);
    expect((await ave.call('GET', '/api/me')).status).toBe(401);
    ave = b;
  });

  it('lists waiting invites and revokes one', async () => {
    const made = await ave.call('POST', '/api/admin/invites', { name: 'robin' });
    const list = (await ave.call('GET', '/api/admin/users')).body.invites;
    const inv = list.find((i: any) => i.name === 'robin');
    expect(inv).toMatchObject({ name: 'robin', createdBy: 'ave' });
    expect(typeof inv.createdAt).toBe('number');
    expect((await ave.call('DELETE', `/api/admin/invites/${encodeURIComponent(inv.id)}`)).status).toBe(200);
    expect((await ave.call('GET', '/api/admin/users')).body.invites.some((i: any) => i.name === 'robin')).toBe(false);
    expect((await new Browser().call('POST', '/api/auth/enroll/check', { token: made.body.token })).status).not.toBe(200);
  });

  it('lets an admin mint a reset link for someone else', async () => {
    const users = (await ave.call('GET', '/api/admin/users')).body.users;
    const sam = users.find((u: any) => u.name === 'sam');
    const link = await ave.call('POST', `/api/admin/users/${sam.id}/reset`);
    const b = new Browser();
    expect((await b.call('POST', '/api/auth/enroll/check', { token: link.body.token })).body).toEqual({ kind: 'reset', name: 'sam' });
    expect((await b.register(new Passkey(), { token: link.body.token })).status).toBe(200);
    expect((await b.call('GET', '/api/me')).body.passkeys).toHaveLength(1);
  });

  it('shares passkeys with a second domain, or binds one to it', async () => {
    expect((await ave.call('PUT', '/api/admin/origins', { origins: ['https://todont.example.workers.dev', 'not a url'] })).body.origins).toEqual([
      'https://todont.test',
      'https://todont.example.workers.dev',
    ]);
    const wk: Response = await (exports as any).default.fetch(new Request('https://todont.test/.well-known/webauthn'));
    expect(await wk.json()).toEqual({ origins: ['https://todont.test', 'https://todont.example.workers.dev'] });

    // A browser with related-origin support signs in on the second domain with the same passkey.
    const second = new Browser('https://todont.example.workers.dev');
    const o = await second.call('POST', '/api/auth/login/options', { related: true });
    expect(o.body.options.rpId).toBe('todont.test');
    expect((await second.login(aveKey, true)).status).toBe(200);

    // One without it enrolls a passkey for that domain instead.
    const o2 = await second.call('POST', '/api/auth/register/options', { related: false });
    expect(o2.body.options.rp.id).toBe('todont.example.workers.dev');
    const local = new Passkey();
    const v = await second.call('POST', '/api/auth/register/verify', { challengeId: o2.body.challengeId, response: await local.create(o2.body.options, second.origin) });
    expect(v.status).toBe(200);
    expect((await new Browser('https://todont.example.workers.dev').login(local, false)).status).toBe(200);

    // A page on some other site cannot start a ceremony here.
    expect((await new Browser().call('POST', '/api/auth/login/options', {}, { Origin: 'https://elsewhere.example' })).status).toBe(403);
  });

  it('lists the Android app for passkeys, with a default certificate', async () => {
    const res: Response = await (exports as any).default.fetch(new Request('https://todont.test/.well-known/assetlinks.json'));
    const links = (await res.json()) as any[];
    expect(links[0].relation).toContain('delegate_permission/common.get_login_creds');
    expect(links[0].target).toMatchObject({ namespace: 'android_app', package_name: 'zone.ave.todont' });
    expect(links[0].target.sha256_cert_fingerprints).toEqual(['0E:2F:BB:68:CE:89:44:63:98:72:AF:E2:D1:9B:B0:EC:6E:F4:41:99:7E:8E:9B:7E:30:7C:57:19:AB:79:CD:23']);
  });

  it('issues API tokens that cannot manage the account', async () => {
    const t = await ave.call('POST', '/api/auth/tokens', { name: 'script', scope: 'ro' });
    expect(t.body.token).toMatch(/^tdp_/);
    const hdr = { Authorization: `Bearer ${t.body.token}`, Cookie: '' };
    const anon = new Browser();
    expect((await anon.call('GET', '/api/v1/projects', undefined, hdr)).status).toBe(200);
    expect((await anon.call('POST', '/api/v1/tasks', { title: 'x' }, hdr)).status).toBe(403);
    expect((await anon.call('POST', '/api/auth/tokens', { name: 'more' }, hdr)).status).toBe(403);
    expect((await anon.call('GET', '/api/admin/users', undefined, hdr)).status).toBe(403);
    const sessions = (await ave.call('GET', '/api/me')).body.sessions;
    const row = sessions.find((s: any) => s.kind === 'api');
    await ave.call('DELETE', `/api/auth/sessions/${row.id}`);
    expect((await anon.call('GET', '/api/v1/projects', undefined, hdr)).status).toBe(401);
  });

  it('removes a user and what they owned', async () => {
    const users = (await ave.call('GET', '/api/admin/users')).body.users;
    const sam = users.find((u: any) => u.name === 'sam');
    expect((await ave.call('DELETE', `/api/admin/users/${users[0].id}`)).status).toBe(409);
    expect((await ave.call('DELETE', `/api/admin/users/${sam.id}`)).status).toBe(200);
    expect(await rows('SELECT count(*) AS n FROM credentials WHERE userId = ?1', sam.id)).toEqual([{ n: 0 }]);
    expect(await rows('SELECT count(*) AS n FROM projects WHERE ownerId = ?1 AND deletedAt IS NULL', sam.id)).toEqual([{ n: 0 }]);
    // The name is free again.
    expect((await ave.call('POST', '/api/admin/invites', { name: 'sam' })).status).toBe(200);
    void E;
  });
});
