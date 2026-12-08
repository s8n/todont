# todont

A self-hosted to-do app. One Cloudflare Worker stores your tasks and syncs
them between a web app, a native Android app and an MCP server for AI
assistants. It is built to fit within Cloudflare's free plan.

A task can be copied, with its subtasks, into another project in one action on
every client ("Duplicate to…" or "Copy subtasks to…"), which is how a recipe's
ingredients get onto a shopping list.

## What it does

- Projects, sections, nested subtasks, priorities, labels, due dates with
  optional times, recurring dates, deadlines, durations, reminders.
- List, board and calendar layouts per project; Today, Upcoming, saved filters.
- Quick Add in plain language: `milk tomorrow 5pm #shopping list p2 @errand`.
- Duplicate or move a task, with everything under it, to any project.
- Pasted links are replaced by the page's title.
- Works offline. Changes sync when the connection is back, and appear live on
  other devices and for other members of a shared project.
- Sharing between accounts on the same instance, with assignees, comments and
  notifications you choose per account and per project.
- Passkey sign-in only: no passwords. Recovery codes and reset links for when
  a device is lost.
- Single-file export and import, import of a CSV export from another task
  app, and scheduled backups.
- MCP server with OAuth, a REST API with personal tokens, webhooks, a calendar
  feed and email-to-task.

The full list, and what was left out on purpose, is in
[docs/FEATURES.md](docs/FEATURES.md).

## Run your own

You need Node 20 or newer (it is developed on 24), pnpm and a Cloudflare account.

```sh
pnpm install
npx wrangler login
pnpm todont setup
```

`setup` creates the database, deploys the Worker and prints a setup token.
Open the address it prints, enter the token and create the first account.
[docs/SELF_HOSTING.md](docs/SELF_HOSTING.md) covers custom domains, file
storage, backups, updates, recovery, and deploying from Cloudflare on every
push.

## Develop

```sh
pnpm install
cp server/.dev.vars.example server/.dev.vars
(cd server && npx wrangler d1 migrations apply todont --local)
pnpm dev          # builds the web app and serves everything on http://localhost:8787
pnpm dev:web      # optional: Vite on :5173 with hot reload, proxying the API to :8787
pnpm test
pnpm typecheck
```

The local setup token is in `server/.dev.vars`.

## Layout

| Path | What is there |
| --- | --- |
| `packages/shared` | Data model and the logic every client needs: dates, recurrence, Quick Add, filters, links, duplicating |
| `server` | The Worker: sync, accounts, REST API, MCP server, reminders, imports |
| `web` | The web app (React), installable as a PWA |
| `android` | The Android app (Kotlin, Jetpack Compose) |
| `fixtures` | Inputs and expected outputs for the shared logic, used to test the Kotlin port |
| `scripts/todont.mjs` | Setup, deploy, recovery links, restoring a backup |
| `docs` | Features, self-hosting, client protocol, REST API, filter syntax |

## Documentation

- [Self-hosting](docs/SELF_HOSTING.md)
- [Quick Add and filter syntax](docs/SYNTAX.md)
- [REST API](docs/API.md)
- [Connecting an AI assistant (MCP)](docs/MCP.md)
- [Client protocol](docs/PROTOCOL.md), for writing another client
