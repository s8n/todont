# Self-hosting

todont runs as one Cloudflare Worker with a D1 database. The free plan is
enough for a household. An R2 bucket is optional; it adds attachments and
automatic backups.

## First deployment

```sh
pnpm install
npx wrangler login
pnpm todont setup
```

`setup` does the following in your Cloudflare account:

1. Creates a D1 database called `todont` (or reuses one with that name).
2. Writes `server/wrangler.deploy.jsonc`, your deployment's configuration.
   Git ignores it, so pulling updates never conflicts with it.
3. Builds the web app, applies the database migrations and deploys the Worker.
4. Sets a random `SETUP_TOKEN` secret and prints it.

Open the address wrangler prints (`https://todont.<you>.workers.dev`), enter
your name and the setup token, and create a passkey. That account is the
admin. The setup token stops working once an account exists.

Options:

| Option | Effect |
| --- | --- |
| `--domain todo.example.org` | Serve the instance on a domain in your Cloudflare account, and make it the passkey address |
| `--files` | Create an R2 bucket for attachments and automatic backups |
| `--name "Our tasks"` | The instance name shown on the sign-in screen |
| `--location weur` | Where D1 should place the database |

## Addresses and passkeys

A passkey belongs to one domain. The instance's passkey domain is fixed at
first setup: the `--domain` you passed, otherwise the address the first
account was created on. Changing it later invalidates every passkey, and
everyone has to enroll again through reset links. If you plan to use your own
domain, set it up before creating the first account.

Other addresses of the same instance can use the same passkeys. Add them under
Settings, Instance, Addresses (or set the `ORIGINS` variable). The server then
lists them at `/.well-known/webauthn`, which Chrome, Edge and Safari read. In
a browser without that support, sign in on the secondary address once with a
recovery code or reset link and add a passkey there; it is bound to that
address.

## Updating

```sh
git pull
pnpm install
pnpm todont deploy
```

`deploy` rebuilds the web app, applies new migrations and deploys.

## Deploying from Cloudflare on every push

Cloudflare can build and deploy the Worker itself whenever you push to a
GitHub or GitLab repository (Workers Builds). Its builder only has what is in
the repository, so your `wrangler.deploy.jsonc` is not there; `ci-deploy`
rebuilds it on each run from build variables.

Do the first deployment from your machine with `pnpm todont setup`. It creates
the database and prints the build variables for your instance. Then, in the
Cloudflare dashboard, open the `todont` Worker, go to Settings, Builds, connect
the repository and set:

| Setting | Value |
| --- | --- |
| Root directory | `server` |
| Build command | `pnpm install --frozen-lockfile && pnpm --filter @todont/web build` |
| Deploy command | `node ../scripts/todont.mjs ci-deploy` |
| API token | the one Cloudflare offers to create (see below) |

Build variables:

| Variable | Meaning |
| --- | --- |
| `TODONT_D1_DATABASE_ID` | Required. The id of the instance's database |
| `TODONT_DOMAIN` | Your custom domain, if `setup` was run with `--domain` |
| `TODONT_FILES_BUCKET` | The R2 bucket name, if you use one |
| `TODONT_INSTANCE_NAME` | The instance name |
| `TODONT_ORIGINS`, `TODONT_ANDROID_CERT_SHA256`, `TODONT_ANDROID_PACKAGE`, `TODONT_BACKUP_EVERY_DAYS`, `TODONT_BACKUP_KEEP` | Become the settings of the same name without the prefix (see Settings below) |

`ci-deploy` writes the config, applies new database migrations and deploys.
Set every value you had in your local `wrangler.deploy.jsonc`: a deploy
replaces the Worker's variables with the ones in the generated config.
Leaving out `TODONT_DOMAIN` on an instance set up with a domain would change
its passkey address.

The API token Cloudflare offers to create for builds has what a deploy needs:
Workers Scripts (edit) for the Worker, its Durable Object and cron trigger,
D1 Storage (edit) for the migrations, Workers R2 Storage (edit) for the bucket
if you use one, and Workers Routes (edit) for a custom domain. It also grants
products todont doesn't use; a token of your own with just those four plus
Account Settings (read) works as well.

Secrets such as `SETUP_TOKEN` are not build variables. They stay on the
Worker from the first deployment.

Builds for other branches use Cloudflare's preview command, which does not
know about the generated config. Turn off builds for non-production branches,
or set the preview command to
`node ../scripts/todont.mjs ci-deploy --config-only && npx wrangler versions upload -c wrangler.deploy.jsonc`.

## Inviting people

Settings, People, "Invite someone" makes a link that creates one account and
works once. From the command line: `pnpm todont invite sam`. There is no open
sign-up.

## Losing access

In order of convenience:

1. Sign in with another passkey. Add one per device under Settings, Account.
2. Use a recovery code on the sign-in screen. Each account gets eight at
   creation; each works once.
3. An admin makes a reset link: Settings, People, "Reset link".
4. With access to the Cloudflare account, from this checkout:

   ```sh
   pnpm todont reset-link ave
   ```

   This writes a one-time enrollment token straight into the database and
   prints the link. It works even if every admin is locked out. Anyone
   with access to the Cloudflare account can therefore get into any todont
   account, so protect that access.

## Attachments and backups

Both need an R2 bucket (`pnpm todont setup --files`, or add an `r2_buckets`
entry with binding `FILES` to `server/wrangler.deploy.jsonc` and deploy). R2
has to be enabled on the Cloudflare account, which asks for a payment method;
its free allowance is 10 GB.

With the bucket in place the Worker writes a gzipped JSON copy of every table
to `backups/` once a day and keeps the newest 14. Settings, Instance lists them
and can make one on demand. `BACKUP_EVERY_DAYS` and `BACKUP_KEEP` change the
schedule.

To restore one:

```sh
pnpm todont restore todont-2026-12-08T03-17-00-000Z.json.gz --yes
```

This replaces the whole database, accounts and passkeys included. Clients
notice and fetch everything again.

Without R2 you still have D1 Time Travel, which restores the database to any
minute of the last 30 days (7 on the free plan):
`npx wrangler d1 time-travel restore todont --timestamp=<when> -c server/wrangler.deploy.jsonc`.

Each user can also download their own data as one file under Settings,
Import & export.

## Settings

Variables go in `vars` in `server/wrangler.deploy.jsonc`; secrets are set with
`npx wrangler secret put NAME -c server/wrangler.deploy.jsonc`.

| Name | Meaning |
| --- | --- |
| `SETUP_TOKEN` (secret) | Lets the first account be created |
| `INSTANCE_NAME` | Shown on the sign-in screen and in passkey prompts |
| `RP_ID` | The passkey domain. Set by `setup --domain`; do not change it afterwards |
| `ORIGINS` | Comma-separated extra addresses. When set, the list in Settings is read-only |
| `ANDROID_CERT_SHA256` | SHA-256 fingerprint(s) of the certificate your Android build is signed with, so the app can use the instance's passkeys. If unset, the server trusts the certificate the project owner's builds are signed with; set it if you build the app yourself |
| `ANDROID_PACKAGE` | The Android application id, if you changed it |
| `BACKUP_EVERY_DAYS` | Days between automatic backups (default 1, 0 to turn off) |
| `BACKUP_KEEP` | How many automatic backups to keep (default 14) |

## Email to task

1. Enable Email Routing for a domain in the Cloudflare dashboard.
2. Add a catch-all (or custom address) rule with the action "Send to a
   Worker" and choose the todont Worker.
3. Each user creates their private address under Settings, Connections.

Mail to `add+<token>@your-domain` becomes a task in that user's Inbox.

## Reminders and push

Reminders are sent as standard Web Push messages. Browsers receive them after
"Turn on notifications in this browser" in Settings, Notifications. The Android app registers
through UnifiedPush if a distributor such as ntfy is installed, and otherwise
schedules reminders on the phone itself. Each message goes to the push service of the browser
or distributor you chose, and to no other third party. The server's push keys are generated on first use and stored in the
database.

## Limits

- The free plan allows 100,000 requests a day and 50 database queries per
  request. In the test suite a sync push of 300 changes takes fewer than 40
  queries, so sync stays under the per-request limit.
- Deleted rows are kept for 90 days so that devices can learn of the deletion.
  A device that has been offline longer fetches everything again.
- Link titles are fetched from Cloudflare's network. Sites that block it, or
  need a login, keep their plain URL.
- Uploaded files can be up to 25 MB.
