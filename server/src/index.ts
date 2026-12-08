import { Hono } from 'hono';
import { HttpError, type Env } from './env';
import type { AppEnv } from './auth/session';
import { auth } from './auth/routes';
import { getInstance } from './auth/instance';
import { sync } from './api/sync';
import { webhooks } from './api/webhooks';
import { rest } from './api/rest';
import { share } from './api/share';
import { misc } from './api/misc';
import { transfer } from './api/transfer';
import { admin } from './api/admin';
import { oauthApi, oauthPublic } from './mcp/oauth';
import { mcp } from './mcp/server';
import { calendarFeed } from './ics';
import { handleEmail } from './email';
import { daily } from './housekeeping';
import { runReminders } from './reminders';
import { pokeUsers } from './notify';

export { Hub } from './sync/hub';

const app = new Hono<AppEnv>();

app.onError((err, c) => {
  if (err instanceof HttpError) {
    return c.json({ error: err.message, code: err.code }, err.status as 400);
  }
  if (err instanceof SyntaxError) return c.json({ error: 'The request body is not valid JSON' }, 400);
  console.error(err);
  return c.json({ error: 'Something went wrong on the server' }, 500);
});

app.route('/api', auth);
app.route('/api', sync);
app.route('/api', webhooks);
app.route('/api', share);
app.route('/api', misc);
app.route('/api', transfer);
app.route('/api', admin);
app.route('/api', oauthApi);
app.route('/api/v1', rest);
app.route('/', oauthPublic);
app.route('/', mcp);

app.get('/cal/:file', (c) => calendarFeed(c.env, c.req.param('file').replace(/\.ics$/, '')));

// Lets browsers use this instance's passkeys on its other domains.
app.get('/.well-known/webauthn', async (c) => {
  const inst = await getInstance(c.env);
  return c.json({ origins: inst.origins });
});

// Lets the Android app use this instance's passkeys.
app.get('/.well-known/assetlinks.json', async (c) => {
  const inst = await getInstance(c.env);
  if (!inst.androidCerts.length) return c.json([]);
  return c.json([
    {
      relation: ['delegate_permission/common.handle_all_urls', 'delegate_permission/common.get_login_creds'],
      target: { namespace: 'android_app', package_name: inst.androidPackage, sha256_cert_fingerprints: inst.androidCerts },
    },
  ]);
});

app.all('/api/*', (c) => c.json({ error: 'No such endpoint' }, 404));

export default {
  fetch: app.fetch,
  async scheduled(event: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    const r = await runReminders(env);
    if (r.users.length) ctx.waitUntil(pokeUsers(env, r.users));
    // The trigger fires every minute; the daily chores take one of them.
    const t = new Date(event.scheduledTime);
    if (t.getUTCHours() === 3 && t.getUTCMinutes() === 17) ctx.waitUntil(daily(env));
  },
  email: handleEmail,
} satisfies ExportedHandler<Env>;
