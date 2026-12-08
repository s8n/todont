import { afterEach, describe, expect, it, vi } from 'vitest';
import { newId } from '@todont/shared';
import { E, json, makeUser, put, syncOps, api } from './helpers';
import { applyOps, pull } from '../src/sync/engine';
import { recomputeReminders } from '../src/reminders';
import { handleEmail } from '../src/email';
import { sha256 } from '../src/db';
import type { Env } from '../src/env';

afterEach(() => vi.unstubAllGlobals());

/** An Env whose database counts every statement it is asked to run. */
function counting(): { env: Env; count: () => number } {
  let n = 0;
  const wrap = (stmt: D1PreparedStatement): D1PreparedStatement =>
    new Proxy(stmt, {
      get(target, prop) {
        const v = (target as any)[prop];
        if (prop === 'bind') return (...a: unknown[]) => wrap(v.apply(target, a));
        if (prop === 'run' || prop === 'all' || prop === 'first' || prop === 'raw') {
          return (...a: unknown[]) => {
            n++;
            return v.apply(target, a);
          };
        }
        return typeof v === 'function' ? v.bind(target) : v;
      },
    });
  const raw = new WeakMap<object, D1PreparedStatement>();
  const db = new Proxy(E.DB, {
    get(target, prop) {
      const v = (target as any)[prop];
      if (prop === 'prepare') {
        return (sql: string) => {
          const real = target.prepare(sql);
          const w = wrap(real);
          raw.set(w, real);
          return w;
        };
      }
      if (prop === 'batch') {
        return (stmts: D1PreparedStatement[]) => {
          n += stmts.length;
          return target.batch(stmts);
        };
      }
      return typeof v === 'function' ? v.bind(target) : v;
    },
  });
  return { env: { ...E, DB: db } as Env, count: () => n };
}

describe('query budget (Workers free plan: 50 D1 queries per request)', () => {
  it('applies a push of 300 changes and pulls in well under 50 statements', async () => {
    const u = await makeUser('ave');
    const [p, s, parent] = [newId(), newId(), newId()];
    await syncOps(u, put('projects', p, { name: 'big' }), put('sections', s, { projectId: p, name: 's' }), put('tasks', parent, { projectId: p, sectionId: s, title: 'parent' }));

    const ops = [];
    const ids: string[] = [];
    for (let i = 0; i < 150; i++) {
      const id = newId();
      ids.push(id);
      ops.push(put('tasks', id, { projectId: p, parentId: i % 3 ? parent : null, title: `task ${i} https://example.com/${i}`, sortOrder: i }));
    }
    for (let i = 0; i < 100; i++) ops.push(put('tasks', ids[i]!, { priority: 1 + (i % 4), dueDate: '2027-01-01' }));
    for (let i = 0; i < 30; i++) ops.push({ op: 'complete' as const, table: 'tasks' as const, id: ids[i]!, at: 5, today: '2026-12-08' });
    for (let i = 30; i < 50; i++) ops.push({ op: 'del' as const, table: 'tasks' as const, id: ids[i]! });
    expect(ops.length).toBe(300);

    const c = counting();
    const result = await applyOps(c.env, u.id, ops.map((op, i) => ({ mid: i + 1, op })), { clientId: newId() });
    expect(result.rejected).toEqual([]);
    const afterApply = c.count();
    await recomputeReminders(c.env, [...result.remindTasks]);
    await pull(c.env, u.id, u.since);
    // Session lookup and the poke lookup add two more in the real request.
    const total = c.count() + 2;
    expect(afterApply).toBeLessThan(20);
    expect(total).toBeLessThan(40);
  });
});

describe('email to task', () => {
  it('turns a message into an inbox task for the address owner', async () => {
    const u = await makeUser('ave');
    const web = await (await import('../src/auth/session')).createSession(E, u.id, 'web');
    const res = await api(null, 'POST', '/api/email-address', {}, { Cookie: `__Host-todont_session=${web.token}`, Origin: 'https://todont.test' });
    const { localPart } = (await res.json()) as { localPart: string };
    expect(localPart).toMatch(/^add\+tdm_/);

    const mail = (to: string, subject: string) => {
      const raw = `From: Kiwi <kiwi@example.org>\r\nTo: ${to}\r\nSubject: ${subject}\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nremember the big bag\r\n`;
      let rejected: string | null = null;
      const msg = { from: 'kiwi@example.org', to, raw: new Response(raw).body!, rawSize: raw.length, headers: new Headers(), setReject: (r: string) => (rejected = r) };
      return { msg: msg as unknown as ForwardableEmailMessage, rejected: () => rejected };
    };
    const ctx = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;
    const good = mail(`${localPart}@todo.example`, 'buy bin bags tomorrow p2');
    await handleEmail(good.msg, E, ctx);
    expect(good.rejected()).toBeNull();
    const inbox = await json(u, 'GET', '/api/v1/projects/inbox');
    expect(inbox.tasks[0]).toMatchObject({ title: 'buy bin bags', priority: 2 });
    expect(inbox.tasks[0].description).toBe('remember the big bag\n\nFrom kiwi@example.org');
    expect(inbox.tasks[0].due).toBeTruthy();

    const bad = mail('add+tdm_aaaaaaaaaaaaaaaaaaaaaaaa@todo.example', 'spam');
    await handleEmail(bad.msg, E, ctx);
    expect(bad.rejected()).toBe('Unknown address');
    // The address token is no use as an API token.
    const token = localPart.slice(4);
    expect((await api(null, 'GET', '/api/me', undefined, { Authorization: `Bearer ${token}` })).status).toBe(401);
    void sha256;
  });
});

describe('webhooks', () => {
  it('posts signed events for projects the hook owner can see', async () => {
    const ave = await makeUser('ave');
    const kiwi = await makeUser('kiwi');
    const web = await (await import('../src/auth/session')).createSession(E, ave.id, 'web');
    const cookie = { Cookie: `__Host-todont_session=${web.token}`, Origin: 'https://todont.test' };
    expect((await api(null, 'POST', '/api/webhooks', { url: 'http://localhost/hook' }, cookie)).status).toBe(400);
    const made = (await (await api(null, 'POST', '/api/webhooks', { url: 'https://hooks.example.org/todont' }, cookie)).json()) as { secret: string };

    const calls: { url: string; body: string; sig: string }[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      calls.push({ url, body: String(init.body), sig: new Headers(init.headers).get('x-todont-signature') ?? '' });
      return new Response('ok');
    });
    const { deliverWebhooks } = await import('../src/api/webhooks');
    await deliverWebhooks(E, ave.id, [
      { kind: 'task.completed', projectId: ave.inboxId, taskId: 't1', title: 'green tea' },
      { kind: 'task.added', projectId: kiwi.inboxId, taskId: 't2', title: "someone else's" },
    ]);
    expect(calls).toHaveLength(1);
    const body = JSON.parse(calls[0]!.body);
    expect(body.events).toEqual([{ kind: 'task.completed', projectId: ave.inboxId, taskId: 't1', title: 'green tea' }]);
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(made.secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(calls[0]!.body)));
    expect(calls[0]!.sig).toBe([...mac].map((b) => b.toString(16).padStart(2, '0')).join(''));
  });
});
