import { describe, expect, it } from 'vitest';
import { exports } from 'cloudflare:workers';
import { b64url } from '../src/db';
import { createSession } from '../src/auth/session';
import { E, api, json, makeUser, put, rows, syncOps, type TestUser } from './helpers';

const fetchWorker = (req: Request): Promise<Response> => (exports as any).default.fetch(req);

async function rpc(token: string | null, method: string, params?: unknown, id: number | null = 1): Promise<Response> {
  return fetchWorker(
    new Request('https://todont.test/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ jsonrpc: '2.0', ...(id === null ? {} : { id }), method, params }),
    }),
  );
}

async function call(token: string, name: string, args: Record<string, unknown> = {}): Promise<{ data: any; isError: boolean }> {
  const res = (await (await rpc(token, 'tools/call', { name, arguments: args })).json()) as any;
  if (res.error) throw new Error(JSON.stringify(res.error));
  const text = res.result.content[0].text;
  let data: any = text;
  try {
    data = JSON.parse(text);
  } catch {
    // plain-text error message
  }
  return { data, isError: !!res.result.isError };
}

/** Walk the OAuth flow the way an MCP client does. */
async function connect(user: TestUser, scope = 'read write', readOnly = false) {
  const web = await createSession(E, user.id, 'web');
  const cookie = { Cookie: `__Host-todont_session=${web.token}`, Origin: 'https://todont.test' };
  const reg = (await (await fetchWorker(new Request('https://todont.test/oauth/register', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ client_name: 'Claude', redirect_uris: ['https://claude.ai/api/mcp/auth_callback'] }),
  }))).json()) as any;
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
  const params = {
    client_id: reg.client_id, redirect_uri: 'https://claude.ai/api/mcp/auth_callback', response_type: 'code', scope,
    state: 'xyz', code_challenge: challenge, code_challenge_method: 'S256',
  };
  const info = await api(null, 'POST', '/api/oauth/client', params, cookie);
  const approve = await api(null, 'POST', '/api/oauth/approve', { ...params, approve: true, readOnly }, cookie);
  const redirect = new URL(((await approve.json()) as any).redirect);
  const token = async (extra: Record<string, string>) =>
    fetchWorker(new Request('https://todont.test/oauth/token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: reg.client_id, ...extra }),
    }));
  return { reg, verifier, params, cookie, info: (await info.json()) as any, redirect, token };
}

describe('OAuth', () => {
  it('publishes discovery documents and challenges unauthenticated calls', async () => {
    const res = await rpc(null, 'initialize', {});
    expect(res.status).toBe(401);
    expect(res.headers.get('www-authenticate')).toContain('resource_metadata="https://todont.test/.well-known/oauth-protected-resource"');
    const prm = (await (await fetchWorker(new Request('https://todont.test/.well-known/oauth-protected-resource'))).json()) as any;
    expect(prm).toMatchObject({ resource: 'https://todont.test/mcp', authorization_servers: ['https://todont.test'] });
    const asm = (await (await fetchWorker(new Request('https://todont.test/.well-known/oauth-authorization-server'))).json()) as any;
    expect(asm).toMatchObject({
      issuer: 'https://todont.test', token_endpoint: 'https://todont.test/oauth/token',
      registration_endpoint: 'https://todont.test/oauth/register', code_challenge_methods_supported: ['S256'],
    });
  });

  it('runs the authorization-code flow with PKCE and rotates refresh tokens', async () => {
    const u = await makeUser('ave');
    const f = await connect(u);
    expect(f.info).toMatchObject({ name: 'Claude', redirectHost: 'claude.ai', scope: 'rw' });
    expect(f.redirect.origin + f.redirect.pathname).toBe('https://claude.ai/api/mcp/auth_callback');
    expect(f.redirect.searchParams.get('state')).toBe('xyz');
    const code = f.redirect.searchParams.get('code')!;

    expect((await f.token({ grant_type: 'authorization_code', code, code_verifier: 'wrong', redirect_uri: f.params.redirect_uri })).status).toBe(400);
    // A code is good once, even after a failed attempt.
    expect((await f.token({ grant_type: 'authorization_code', code, code_verifier: f.verifier, redirect_uri: f.params.redirect_uri })).status).toBe(400);

    const f2 = await connect(u);
    const ok = await f2.token({ grant_type: 'authorization_code', code: f2.redirect.searchParams.get('code')!, code_verifier: f2.verifier, redirect_uri: f2.params.redirect_uri });
    expect(ok.status).toBe(200);
    const tok = (await ok.json()) as any;
    expect(tok).toMatchObject({ token_type: 'Bearer', expires_in: 3600, scope: 'read write' });
    expect((await rpc(tok.access_token, 'ping')).status).toBe(200);

    const refreshed = (await (await f2.token({ grant_type: 'refresh_token', refresh_token: tok.refresh_token })).json()) as any;
    expect(refreshed.access_token).not.toBe(tok.access_token);
    expect((await rpc(tok.access_token, 'ping')).status).toBe(401);
    expect((await rpc(refreshed.access_token, 'ping')).status).toBe(200);
    expect((await f2.token({ grant_type: 'refresh_token', refresh_token: tok.refresh_token })).status).toBe(400);

    // The grant shows up in settings and can be revoked there.
    const me = await json(null, 'GET', '/api/me').catch(() => null);
    expect(me).toBeNull();
    const sessions = (await (await api(null, 'GET', '/api/me', undefined, f2.cookie)).json() as any).sessions;
    const grant = sessions.find((s: any) => s.kind === 'oauth');
    expect(grant).toMatchObject({ clientName: 'Claude', scope: 'rw' });
    await api(null, 'DELETE', `/api/auth/sessions/${grant.id}`, undefined, f2.cookie);
    expect((await rpc(refreshed.access_token, 'ping')).status).toBe(401);
  });

  it('refuses unregistered redirects, missing PKCE and denied consent', async () => {
    const u = await makeUser('ave');
    const f = await connect(u);
    const bad = async (patch: Record<string, unknown>) => (await api(null, 'POST', '/api/oauth/approve', { ...f.params, approve: true, ...patch }, f.cookie)).status;
    expect(await bad({ redirect_uri: 'https://evil.example/cb' })).toBe(400);
    expect(await bad({ code_challenge: undefined })).toBe(400);
    expect(await bad({ code_challenge_method: 'plain' })).toBe(400);
    expect(await bad({ client_id: 'nope' })).toBe(400);
    const denied = (await (await api(null, 'POST', '/api/oauth/approve', { ...f.params, approve: false }, f.cookie)).json()) as any;
    expect(new URL(denied.redirect).searchParams.get('error')).toBe('access_denied');
    const reg = await fetchWorker(new Request('https://todont.test/oauth/register', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ redirect_uris: ['javascript:alert(1)'] }),
    }));
    expect(reg.status).toBe(400);
    // An API token or OAuth token cannot approve further grants.
    const api2 = await createSession(E, u.id, 'api');
    expect((await api(null, 'POST', '/api/oauth/approve', { ...f.params, approve: true }, { Authorization: `Bearer ${api2.token}` })).status).toBe(403);
  });
});

describe('MCP', () => {
  it('speaks the protocol basics', async () => {
    const u = await makeUser('ave');
    const t = (await createSession(E, u.id, 'api')).token;
    const init = (await (await rpc(t, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } })).json()) as any;
    expect(init.result).toMatchObject({ protocolVersion: '2025-06-18', serverInfo: { name: 'todont' }, capabilities: { tools: {} } });
    const odd = (await (await rpc(t, 'initialize', { protocolVersion: '1999-01-01' })).json()) as any;
    expect(odd.result.protocolVersion).toBe('2025-11-25');
    expect((await rpc(t, 'notifications/initialized', undefined, null)).status).toBe(202);
    const list = (await (await rpc(t, 'tools/list')).json()) as any;
    const names = list.result.tools.map((x: any) => x.name);
    expect(names).toContain('duplicate_task');
    expect(names).toContain('add_tasks');
    for (const tool of list.result.tools) {
      expect(tool.inputSchema.type).toBe('object');
      expect(tool.description.length).toBeGreaterThan(20);
    }
    expect(((await (await rpc(t, 'nope')).json()) as any).error.code).toBe(-32601);
    expect((await fetchWorker(new Request('https://todont.test/mcp'))).status).toBe(405);
    // A browser cookie alone does not open the endpoint.
    const web = await createSession(E, u.id, 'web');
    const viaCookie = await fetchWorker(new Request('https://todont.test/mcp', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: `__Host-todont_session=${web.token}`, Origin: 'https://todont.test' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
    }));
    expect(viaCookie.status).toBe(401);
  });

  it('respects each project\'s assistant access', async () => {
    const u = await makeUser('ave');
    const t = (await createSession(E, u.id, 'oauth', { ttl: 3_600_000 })).token;
    const diary = (await call(t, 'add_project', { name: 'diary' })).data.id;
    const shop = (await call(t, 'add_project', { name: 'shopping' })).data.id;
    const [task] = (await call(t, 'add_tasks', { tasks: [{ title: 'milk', project: 'shopping' }] })).data.ids;
    await call(t, 'add_tasks', { tasks: [{ title: 'secret', project: 'diary' }] });
    // The member's own settings, as the apps write them.
    await syncOps(u, put('members', `${diary}:${u.id}`, { mcpAccess: 'none' }), put('members', `${shop}:${u.id}`, { mcpAccess: 'ro' }));

    const overview = await call(t, 'get_overview');
    expect(overview.data.projects.map((p: any) => p.name)).toEqual(['Inbox', 'shopping']);
    expect((await call(t, 'list_tasks', {})).data.tasks.map((x: any) => x.title)).toEqual(['milk']);
    expect((await call(t, 'get_project', { project: 'diary' })).isError).toBe(true);
    // Readable, but nothing in it changes.
    expect((await call(t, 'get_project', { project: 'shopping' })).data.tasks[0].title).toBe('milk');
    const done = await call(t, 'complete_tasks', { ids: [task] });
    expect(done.isError).toBe(true);
    expect(done.data).toMatch(/read-only for AI assistants/);
    expect((await call(t, 'add_tasks', { tasks: [{ title: 'eggs', project: 'shopping' }] })).isError).toBe(true);
    // Values other than rw, ro and none are refused.
    expect((await syncOps(u, put('members', `${shop}:${u.id}`, { mcpAccess: 'all' }))).rejected).toHaveLength(1);
  });

  it('refuses label rewrites that would reach restricted projects, and writes nothing from a failed call', async () => {
    const u = await makeUser('ave');
    const t = (await createSession(E, u.id, 'oauth', { ttl: 3_600_000 })).token;
    const ro = (await call(t, 'add_project', { name: 'archive' })).data.id;
    await call(t, 'add_tasks', { tasks: [{ title: 'old', project: 'archive', labels: ['work'] }] });
    await syncOps(u, put('members', `${ro}:${u.id}`, { mcpAccess: 'ro' }));
    const rename = await call(t, 'edit_labels', { action: 'save', name: 'work', new_name: 'job' });
    expect(rename.isError).toBe(true);
    expect((await rows<{ labels: string }>('SELECT labels FROM tasks WHERE projectId = ?1', ro))[0]!.labels).toBe('["work"]');
    // One bad task in a call: none of it is written, so a retry doesn't duplicate anything.
    const before = (await rows<{ n: number }>('SELECT count(*) AS n FROM tasks WHERE createdBy = ?1', u.id))[0]!.n;
    const bad = await call(t, 'add_tasks', { tasks: [{ title: 'fine' }, { title: 'recipe', priority: '1' as any, subtasks: ['a', 'b'] }] });
    expect(bad.isError).toBe(true);
    expect((await rows<{ n: number }>('SELECT count(*) AS n FROM tasks WHERE createdBy = ?1', u.id))[0]!.n).toBe(before);
  });

  it('keeps an assistant token to /mcp, and keeps registration small', async () => {
    const u = await makeUser('ave');
    const t = (await createSession(E, u.id, 'oauth', { ttl: 3_600_000 })).token;
    const as = { Authorization: `Bearer ${t}` };
    expect((await api(null, 'GET', '/api/v1/tasks', undefined, as)).status).toBe(403);
    expect((await api(null, 'POST', '/api/sync', { clientId: 'x', since: 0, ops: [] }, as)).status).toBe(403);
    expect((await api(null, 'POST', '/api/push', { endpoint: 'https://evil.example/p', p256dh: 'x', auth: 'y' }, as)).status).toBe(403);
    const many = Array.from({ length: 11 }, (_, i) => `https://evil.example/${i}`);
    const reg = await fetchWorker(new Request('https://todont.test/oauth/register', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ client_name: 'x', redirect_uris: many }),
    }));
    expect(reg.status).toBe(400);
  });

  it('copies a recipe into the shopping list', async () => {
    const u = await makeUser('ave');
    const t = (await createSession(E, u.id, 'oauth', { ttl: 3_600_000 })).token;
    await call(t, 'add_project', { name: 'recipes' });
    await call(t, 'add_project', { name: 'shopping list', sections: ['dairy'] });
    const added = await call(t, 'add_tasks', {
      tasks: [{ title: 'lasagna', project: 'recipes', description: '[Easy Lasagna](https://example.com/l)', subtasks: ['450g of mozz', '1 onion', { title: 'sauce', subtasks: ['tomatoes'] }] }],
    });
    expect(added.data.ids).toHaveLength(1);
    const overview = await call(t, 'get_overview');
    expect(overview.data.projects.map((p: any) => [p.name, p.openTasks])).toEqual([['Inbox', 0], ['recipes', 5], ['shopping list', 0]]);

    const dup = await call(t, 'duplicate_task', { id: added.data.ids[0], project: 'shopping list', subtasks_only: true });
    // Subtasks go one level deep, so the sauce's tomatoes became a subtask of the lasagna, right after it.
    expect(dup.data.copied).toBe(4);
    const shop = await call(t, 'get_project', { project: 'shopping list' });
    expect(shop.data.tasks.map((x: any) => x.title)).toEqual(['450g of mozz', '1 onion', 'sauce', 'tomatoes']);
    expect((await call(t, 'get_project', { project: 'recipes' })).data.tasks[0].subtasks.map((x: any) => x.title)).toEqual(['450g of mozz', '1 onion', 'sauce', 'tomatoes']);

    await call(t, 'move_task', { id: shop.data.tasks[0].id, project: 'shopping list', section: 'dairy' });
    await call(t, 'update_task', { id: shop.data.tasks[1].id, due: 'tomorrow 5pm', priority: 1, labels: ['veg'] });
    const urgent = await call(t, 'list_tasks', { filter: 'p1 & tomorrow' });
    expect(urgent.data.tasks.map((x: any) => x.title)).toEqual(['1 onion']);
    expect(urgent.data.tasks[0].due).toMatch(/T17:00$/);
    await call(t, 'complete_tasks', { ids: [shop.data.tasks[2].id] });
    expect((await call(t, 'list_tasks', { project: 'shopping list' })).data.count).toBe(3);
    await call(t, 'add_comment', { task_id: shop.data.tasks[1].id, content: 'red ones' });
    expect((await call(t, 'get_task', { id: shop.data.tasks[1].id })).data.comments[0].content).toBe('red ones');
  });

  it('returns mistakes as readable tool errors', async () => {
    const u = await makeUser('ave');
    const t = (await createSession(E, u.id, 'api')).token;
    expect(await call(t, 'get_project', { project: 'nowhere' })).toMatchObject({ isError: true, data: 'No project called "nowhere"' });
    expect((await call(t, 'list_tasks', { filter: 'p1 &' })).isError).toBe(true);
    expect((await call(t, 'update_task', { id: 'missing', title: 'x' })).isError).toBe(true);
    expect((await call(t, 'save_filter', { name: 'x', query: '((' })).isError).toBe(true);
    expect((await call(t, 'save_filter', { name: 'soon', query: '7 days & !subtask' })).isError).toBe(false);
  });

  it('keeps a read-only grant from changing anything', async () => {
    const u = await makeUser('ave');
    const f = await connect(u, 'read');
    expect(f.info.scope).toBe('ro');
    const tok = (await (await f.token({ grant_type: 'authorization_code', code: f.redirect.searchParams.get('code')!, code_verifier: f.verifier })).json()) as any;
    expect(tok.scope).toBe('read');
    const list = (await (await rpc(tok.access_token, 'tools/list')).json()) as any;
    expect(list.result.tools.map((x: any) => x.name).sort()).toEqual(['get_overview', 'get_project', 'get_task', 'list_tasks']);
    expect(await call(tok.access_token, 'add_tasks', { tasks: [{ title: 'x' }] })).toMatchObject({ isError: true });
    expect((await call(tok.access_token, 'get_overview')).isError).toBe(false);
    // And the same token is no use against the sync API.
    expect((await api(null, 'POST', '/api/sync', { clientId: 'x', since: 0, ops: [] }, { Authorization: `Bearer ${tok.access_token}` })).status).toBe(403);
  });
});
