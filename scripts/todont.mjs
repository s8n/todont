#!/usr/bin/env node
// Command-line helper for running your own todont instance.
//
//   pnpm todont setup [--domain todo.example.org] [--files] [--name todont]
//   pnpm todont deploy
//   pnpm todont reset-link <account name>
//   pnpm todont invite <name> [--admin]
//   pnpm todont restore <backup.json.gz>
//   pnpm todont ci-deploy        (for Cloudflare Workers Builds; see docs/SELF_HOSTING.md)
//
// Add --local to the last three to act on the local development database.
// Everything here goes through wrangler, so it works with whatever Cloudflare
// account wrangler is logged in to. That login is the root of trust: whoever
// can deploy the Worker can always get back into the instance.

import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const server = join(root, 'server');
const BASE_CONFIG = join(server, 'wrangler.jsonc');
const DEPLOY_CONFIG = join(server, 'wrangler.deploy.jsonc');
const DB_NAME = 'todont';

const argv = process.argv.slice(2);
const command = argv[0];
const flags = new Set(argv.filter((a) => a.startsWith('--') && !a.includes('=')));
const args = [];
const options = {};
for (let i = 1; i < argv.length; i++) {
  const a = argv[i];
  if (['--domain', '--name', '--bucket', '--location'].includes(a)) options[a.slice(2)] = argv[++i];
  else if (!a.startsWith('--')) args.push(a);
}
const local = flags.has('--local');

function fail(message) {
  console.error(`\n${message}\n`);
  process.exit(1);
}

function wrangler(wranglerArgs, { capture = false, allowFail = false, input } = {}) {
  const res = spawnSync('npx', ['wrangler', ...wranglerArgs], {
    cwd: server,
    encoding: 'utf8',
    input,
    stdio: capture ? ['pipe', 'pipe', 'pipe'] : ['inherit', 'inherit', 'inherit'],
  });
  if (res.status !== 0 && !allowFail) {
    if (capture) console.error(res.stdout, res.stderr);
    fail(`wrangler ${wranglerArgs.slice(0, 3).join(' ')} failed.`);
  }
  return res;
}

/** Strip // and block comments from JSONC, leaving strings alone. */
function parseJsonc(text) {
  let out = '';
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      out += c;
      if (c === '\\') out += text[++i];
      else if (c === '"') inString = false;
    } else if (c === '"') {
      inString = true;
      out += c;
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++;
      out += '\n';
    } else if (c === '/' && text[i + 1] === '*') {
      i = text.indexOf('*/', i) + 1;
    } else out += c;
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, '$1'));
}

function configArgs() {
  if (local) return ['-c', BASE_CONFIG];
  if (!existsSync(DEPLOY_CONFIG)) fail('This checkout has not been set up for deployment yet. Run: pnpm todont setup');
  return ['-c', DEPLOY_CONFIG];
}

function sql(statement) {
  const res = wrangler(['d1', 'execute', DB_NAME, local ? '--local' : '--remote', '--json', '--command', statement, ...configArgs()], { capture: true });
  try {
    const parsed = JSON.parse(res.stdout.slice(res.stdout.indexOf('[')));
    return parsed[0]?.results ?? [];
  } catch {
    return [];
  }
}

const quote = (s) => `'${String(s).replace(/'/g, "''")}'`;
const hashToken = (t) => createHash('sha256').update(t).digest('base64url');

function instanceOrigin() {
  const row = sql("SELECT value FROM meta WHERE key = 'instance'")[0];
  try {
    const v = JSON.parse(row.value);
    return v.origins?.[0] ?? (v.rpId ? `https://${v.rpId}` : null);
  } catch {
    return null;
  }
}

function printLink(token, what) {
  const origin = instanceOrigin() ?? (local ? 'http://localhost:8787' : 'https://YOUR-INSTANCE');
  console.log(`\n${what}\n\n  ${origin}/enroll#${token}\n\nIt works once.`);
}

/**
 * The deployment's Wrangler config: the repo's generic one plus what is
 * particular to one instance. `o` holds databaseId and, optionally, name,
 * domain, bucket and extra runtime vars.
 */
function deployConfig(o) {
  const config = parseJsonc(readFileSync(BASE_CONFIG, 'utf8'));
  delete config.$schema;
  config.d1_databases[0].database_id = o.databaseId;
  if (o.name) config.vars.INSTANCE_NAME = o.name;
  if (o.bucket) config.r2_buckets = [{ binding: 'FILES', bucket_name: o.bucket }];
  if (o.domain) {
    config.routes = [{ pattern: o.domain, custom_domain: true }];
    // The custom domain is the instance's identity; workers.dev stays as a second address.
    config.vars.RP_ID = o.domain;
  }
  for (const [k, v] of Object.entries(o.vars ?? {})) if (v) config.vars[k] = v;
  return config;
}

function writeDeployConfig(config, note) {
  writeFileSync(DEPLOY_CONFIG, `// ${note}\n${JSON.stringify(config, null, 2)}\n`);
  console.log(`Wrote ${DEPLOY_CONFIG}`);
}

// ---- commands ---------------------------------------------------------------

function setup() {
  if (existsSync(DEPLOY_CONFIG) && !flags.has('--force')) {
    fail(`${DEPLOY_CONFIG} already exists. To deploy a new version run: pnpm todont deploy\n(Use --force to set up again; the existing database is reused.)`);
  }
  const who = wrangler(['whoami'], { capture: true, allowFail: true });
  if (who.status !== 0 || /not authenticated/i.test(who.stdout + who.stderr)) fail('wrangler is not logged in. Run: npx wrangler login');

  // The database: reuse one called "todont" if the account already has it.
  let dbId = null;
  const list = wrangler(['d1', 'list', '--json'], { capture: true });
  try {
    dbId = JSON.parse(list.stdout.slice(list.stdout.indexOf('['))).find((d) => d.name === DB_NAME)?.uuid ?? null;
  } catch {
    dbId = null;
  }
  if (!dbId) {
    console.log('Creating the D1 database…');
    const made = wrangler(['d1', 'create', DB_NAME, ...(options.location ? ['--location', options.location] : [])], { capture: true });
    dbId = /"database_id":\s*"([0-9a-f-]{36})"/.exec(made.stdout)?.[1] ?? /([0-9a-f]{8}-[0-9a-f-]{27})/.exec(made.stdout)?.[1] ?? null;
    if (!dbId) fail(`Could not read the new database's id from wrangler's output:\n${made.stdout}`);
  }

  let bucket = null;
  if (flags.has('--files')) {
    bucket = options.bucket ?? 'todont-files';
    console.log(`Creating the R2 bucket ${bucket}…`);
    const made = wrangler(['r2', 'bucket', 'create', bucket], { capture: true, allowFail: true });
    if (made.status !== 0 && !/already exists|already own/i.test(made.stdout + made.stderr)) {
      console.error(made.stdout, made.stderr);
      fail('Could not create the R2 bucket. R2 has to be enabled on the Cloudflare account first (it asks for a payment method; the free allowance is 10 GB).');
    }
  }
  writeDeployConfig(
    deployConfig({ databaseId: dbId, name: options.name, domain: options.domain, bucket }),
    'Written by "pnpm todont setup". Git ignores this file, so edit it freely.',
  );
  console.log(`\nTo deploy from Cloudflare's own builds later, these are the build variables for this instance:\n  TODONT_D1_DATABASE_ID=${dbId}${options.domain ? `\n  TODONT_DOMAIN=${options.domain}` : ''}${bucket ? `\n  TODONT_FILES_BUCKET=${bucket}` : ''}${options.name ? `\n  TODONT_INSTANCE_NAME=${options.name}` : ''}\n`);

  const token = randomBytes(18).toString('base64url');
  const secrets = join(server, '.secrets.deploy.json');
  writeFileSync(secrets, JSON.stringify({ SETUP_TOKEN: token }), { mode: 0o600 });
  deploy(['--secrets-file', secrets]);
  console.log(`\nDeployed. Open the address wrangler printed above${options.domain ? ` (or https://${options.domain})` : ''} and create the first account.\n\n  Setup token: ${token}\n\nThe token only works while the instance has no accounts.`);
}

/**
 * Deploy from a CI checkout, where the deployment's config cannot come from
 * a file: it is rebuilt on every run from TODONT_* environment variables
 * (build variables in Cloudflare Workers Builds). The web app is expected to
 * be built already, by the build command.
 */
function ciDeploy() {
  const env = process.env;
  if (!env.TODONT_D1_DATABASE_ID) {
    fail('Set the TODONT_D1_DATABASE_ID build variable to the id of the instance\'s D1 database ("pnpm todont setup" prints it; so does "npx wrangler d1 list").');
  }
  if (!existsSync(join(root, 'web', 'dist', 'index.html'))) {
    fail('The web app has not been built. The build command should be: pnpm install --frozen-lockfile && pnpm --filter @todont/web build');
  }
  writeDeployConfig(
    deployConfig({
      databaseId: env.TODONT_D1_DATABASE_ID,
      name: env.TODONT_INSTANCE_NAME,
      domain: env.TODONT_DOMAIN,
      bucket: env.TODONT_FILES_BUCKET,
      vars: {
        ORIGINS: env.TODONT_ORIGINS,
        ANDROID_CERT_SHA256: env.TODONT_ANDROID_CERT_SHA256,
        ANDROID_PACKAGE: env.TODONT_ANDROID_PACKAGE,
        BACKUP_EVERY_DAYS: env.TODONT_BACKUP_EVERY_DAYS,
        BACKUP_KEEP: env.TODONT_BACKUP_KEEP,
      },
    }),
    'Generated by "todont ci-deploy" from TODONT_* build variables.',
  );
  if (flags.has('--config-only')) return;
  deploy([], { build: false });
}

function deploy(extra = [], { build: buildWeb = true } = {}) {
  if (!existsSync(DEPLOY_CONFIG)) fail('This checkout has not been set up for deployment yet. Run: pnpm todont setup');
  if (buildWeb) {
    console.log('Building the web app…');
    const build = spawnSync('pnpm', ['--filter', '@todont/web', 'build'], { cwd: root, stdio: 'inherit' });
    if (build.status !== 0) fail('The web app did not build.');
  }
  console.log('Applying database migrations…');
  wrangler(['d1', 'migrations', 'apply', DB_NAME, '--remote', '-c', DEPLOY_CONFIG], { input: 'y\n' });
  console.log('Deploying the Worker…');
  wrangler(['deploy', '-c', DEPLOY_CONFIG, ...extra]);
}

function mintToken(kind, { userId = null, name = null, isAdmin = false, days }) {
  const token = `tde_${randomBytes(24).toString('base64url')}`;
  const now = Date.now();
  sql(
    `INSERT INTO enroll_tokens (hash, kind, userId, name, isAdmin, createdBy, createdAt, expiresAt) VALUES (` +
      `${quote(hashToken(token))}, ${quote(kind)}, ${userId ? quote(userId) : 'NULL'}, ${name ? quote(name) : 'NULL'}, ${isAdmin ? 1 : 0}, NULL, ${now}, ${now + days * 86_400_000})`,
  );
  return token;
}

function resetLink() {
  const name = args[0];
  if (!name) fail('Usage: pnpm todont reset-link <account name>');
  const user = sql(`SELECT id, name FROM users WHERE lower(name) = lower(${quote(name)}) AND deletedAt IS NULL`)[0];
  if (!user) {
    const names = sql('SELECT name FROM users WHERE deletedAt IS NULL').map((u) => u.name);
    fail(`No account is called "${name}".${names.length ? ` Accounts: ${names.join(', ')}` : ' The instance has no accounts yet.'}`);
  }
  printLink(mintToken('reset', { userId: user.id, days: 1 }), `A link to add a new passkey for ${user.name}, valid for one day:`);
}

function invite() {
  const name = args[0];
  if (!name) fail('Usage: pnpm todont invite <name> [--admin]');
  if (sql(`SELECT id FROM users WHERE lower(name) = lower(${quote(name)}) AND deletedAt IS NULL`).length) fail(`"${name}" is already taken.`);
  printLink(mintToken('invite', { name, isAdmin: flags.has('--admin'), days: 7 }), `An invite for ${name}${flags.has('--admin') ? ' (admin)' : ''}, valid for a week:`);
}

function restore() {
  const file = args[0];
  if (!file) fail('Usage: pnpm todont restore <backup.json.gz>');
  const raw = readFileSync(resolve(process.cwd(), file));
  const dump = JSON.parse((file.endsWith('.gz') ? gunzipSync(raw) : raw).toString('utf8'));
  if (dump.format !== 'todont-backup') fail('That file is not a todont backup.');
  if (!flags.has('--yes')) {
    fail(`This replaces everything in the ${local ? 'local' : 'deployed'} database with the backup from ${new Date(dump.at).toISOString()}.\nRun again with --yes to go ahead.`);
  }
  const lines = [];
  const value = (v) => (v === null || v === undefined ? 'NULL' : typeof v === 'number' ? String(v) : quote(v));
  for (const [table, rows] of Object.entries(dump.tables)) {
    if (!/^[a-z_]+$/.test(table)) continue;
    lines.push(`DELETE FROM ${table};`);
    for (const row of rows) {
      const cols = Object.keys(row);
      lines.push(`INSERT INTO ${table} (${cols.map((c) => `"${c}"`).join(', ')}) VALUES (${cols.map((c) => value(row[c])).join(', ')});`);
    }
  }
  const out = join(server, '.restore.sql');
  writeFileSync(out, lines.join('\n') + '\n');
  wrangler(['d1', 'execute', DB_NAME, local ? '--local' : '--remote', '--file', out, '--yes', ...configArgs()]);
  console.log('\nRestored. Clients will notice and fetch everything again on their next sync.');
}

const commands = { setup, deploy: () => deploy(), 'ci-deploy': ciDeploy, 'reset-link': resetLink, invite, restore };
if (!commands[command]) {
  console.log(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1, 15).map((l) => l.replace(/^\/\/ ?/, '')).join('\n'));
  process.exit(command ? 1 : 0);
}
commands[command]();
