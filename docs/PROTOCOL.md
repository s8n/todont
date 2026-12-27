# Client protocol

How a client (the web app, the Android app, or one you write) talks to a
todont server. The server code is in `server/src`; the data model is in
`packages/shared/src/model.ts`, which is the authority on field names.

All request and response bodies are JSON. Errors have the shape
`{ "error": "human-readable message", "code": "optional_code" }` with a 4xx or
5xx status.

## Signing in

Accounts use passkeys only. A session is a bearer token.

- Browsers get a `todont_session` cookie (HttpOnly). Cookie-authenticated
  writes must come from one of the instance's own origins.
- Apps pass `"kind": "app"` when verifying and get `{ "token": "tda_…" }`
  back, then send `Authorization: Bearer tda_…` on every request.

### Instance info

`GET /api/instance` (no auth):

```json
{ "name": "todont", "needsSetup": false, "rpId": "todo.example.org",
  "origins": ["https://todo.example.org", "https://todont.me.workers.dev"],
  "attachments": true }
```

`rpId` is the passkey identity domain. Other origins use the same passkeys
through `/.well-known/webauthn` (related origins). The Android app is linked
through `/.well-known/assetlinks.json`, which the server builds from the
`ANDROID_CERT_SHA256` variable (or a built-in default when it is unset).

### Login

1. `POST /api/auth/login/options` with `{ "related": true }`. A browser
   sends `true` if it supports WebAuthn related origins
   (`PublicKeyCredential.getClientCapabilities()` reports `relatedOrigins`) and
   `false` otherwise; with `false` on a page outside the `rpId` domain, the
   server uses that page's own domain as the RP ID. Native apps always send
   `true`. Returns `{ "challengeId", "options" }`, where
   `options` is a WebAuthn `PublicKeyCredentialRequestOptionsJSON`.
2. Run the WebAuthn ceremony with `options`.
3. `POST /api/auth/login/verify` with
   `{ "challengeId", "response": <AuthenticationResponseJSON>, "kind": "app", "deviceName": "Pixel 9" }`.
   Returns `{ "ok": true, "userId", "token" }` (`token` only for `kind: "app"`).

### Registering a passkey

`POST /api/auth/register/options` with one of:

- `{ "token": "<setup token>", "name": "ave" }` when `needsSetup` is true.
  The setup token is the server's `SETUP_TOKEN` secret.
- `{ "token": "tde_…", "name": "sam" }` with an invite link's token (`name`
  is optional if the invite fixed one) or a reset link's token.
- `{}` while signed in, to add another passkey to one's own account.

Each form also takes `"related"`, as for login.
Returns `{ "challengeId", "options" }` (`PublicKeyCredentialCreationOptionsJSON`).
Then `POST /api/auth/register/verify` with
`{ "challengeId", "response": <RegistrationResponseJSON>, "passkeyName": "Phone", "kind": "app", "deviceName": "…" }`.
For a new account the answer includes `"recoveryCodes": ["abcd-efgh-jkmn", …]`,
shown once. If the caller was not already signed in as that user it also gets
a session (cookie, or `token` for `kind: "app"`).

`POST /api/auth/enroll/check` with `{ "token" }` describes an invite or reset
link without using it: `{ "kind": "invite" | "reset", "name": "sam" | null }`.
Links look like `https://host/enroll#tde_…`.

### Recovery

`POST /api/auth/recover` with `{ "name", "code" }` trades one recovery code for
`{ "token": "tde_…" }`, a 30-minute reset token to register a new passkey with.

### Other account calls

| Call | Purpose |
| --- | --- |
| `GET /api/me` | user, current session, passkeys, sessions (including API tokens and OAuth grants), recovery codes left |
| `PATCH /api/me` `{ name }` | rename the account |
| `POST /api/auth/logout` | end this session |
| `PATCH`, `DELETE /api/auth/passkeys/:id` | rename or remove a passkey (the last one cannot be removed) |
| `POST /api/auth/recovery-codes` | replace the recovery codes |
| `DELETE /api/auth/sessions/:id` | revoke a session, token or grant |
| `POST /api/auth/tokens` `{ name, scope: "rw" \| "ro" }` | create a personal API token |

## Data model

Ten tables are synced: `projects`, `members`, `sections`, `tasks`, `labels`,
`filters`, `comments`, `reminders`, `users`, `settings`. Every row has:

| Field | Meaning |
| --- | --- |
| `id` | string, chosen by whoever creates the row (32 hex characters by convention) |
| `seq` | the server's change counter when the row was last written |
| `updatedAt` | ms since epoch |
| `deletedAt` | ms since epoch if deleted, else null |

Conventions:

- Timestamps are ms since epoch. Due dates are local calendar dates
  (`YYYY-MM-DD`) with an optional local time (`HH:MM`); they have no zone.
- `priority` 1 is the highest (p1); 4 is the default.
- `tasks.labels` is a list of label names. The `labels` table only holds each
  user's colors and ordering for those names. Label names have no spaces: the
  server replaces whitespace in a label row's name with `_`.
- `users` holds every account on the instance (id and name only), so that a
  project can be shared with any of them.
- `sortOrder` is a number; rows sort ascending, ties by `createdAt` then `id`.
  To insert between two rows use the midpoint.
- A `members` row has id `<projectId>:<userId>` and carries that user's own
  view of the project: `sortOrder` in their sidebar, `favorite`, the two
  per-project notification switches `notifyAdded` and `notifyCompleted`, and
  `mcpAccess` (`rw`, `ro` or `none`): what that member's AI assistants may do
  in the project.
- A project's `view` (`list`, `board`, `calendar`) and `showCompleted` belong
  to the project, so every member sees the same layout. A section's
  `showCompleted` lists that section's completed tasks even when the project
  hides them; its `hideChecks` has the project's list and board show its tasks
  without a checkbox (they can still be completed). Both are shared the same way.
- `users.avatarAt` is null, or the time the account picture last changed. The
  picture itself is at `GET /api/users/<id>/avatar`.
- A subtask is a task with `parentId`. It always has its parent's `projectId`
  and `sectionId`; the server enforces this.
- Subtasks go one level deep: a parent is a top-level task. A task created
  (or restored) under a subtask goes under that subtask's top-level task
  instead. Changing a task's `parentId` is refused if the new parent is a
  subtask, or if the task has subtasks (completed ones count, deleted ones
  don't). Trees deeper than that, from before this rule, are left as they
  are: their tasks can keep their `parentId` or go to the top level.
- Each user has one project with `isInbox: true`.
- `settings` has one row per user, with id equal to the user id and a `data`
  object (see `SettingsData`). A put merges `data` key by key. Besides the
  time zone and display choices it holds `theme` (`system`, `dark`, `light`,
  `amoled`; the web app's) and `themeAndroid` (the same values; the Android
  app's, so the two can differ), `accent` (a name from `ACCENTS` in the shared model), `animations`
  (false switches non-essential animation off), `tabs` (the phone bottom bar
  besides Browse, in order: `inbox`, `today`, `upcoming` or a project id, at
  most four; missing means those three, and clients pass over projects they
  cannot show) and `notify`,
  a map from event name (`NOTIFY_EVENTS`) to false for the kinds of
  notification the user has switched off. The merge is one level deep, except
  that `notify` is merged event by event, so send only the switches that changed.
- Titles, descriptions and comments are markdown. Only inline markup matters
  in titles (links, bold, italic, code).

`tasks.recurrence` is null or:

```json
{ "freq": "day" | "week" | "month" | "year", "interval": 1,
  "weekdays": [0, 4], "monthDay": 15, "month": 12,
  "fromCompletion": false, "until": "2027-01-01", "text": "every mon, fri" }
```

Weekdays count from Monday = 0. `monthDay` -1 is the last day of the month.
`text` is what the user typed and is shown back to them.

## Sync

One endpoint pushes local changes and pulls remote ones:

`POST /api/sync`

```json
{ "clientId": "9f3c…", "since": 1204,
  "ops": [ { "mid": 17, "op": { "op": "put", "table": "tasks", "id": "ab12…", "fields": { "title": "green tea" } } } ] }
```

- `clientId` identifies this install. Generate it once and keep it.
- `since` is the `seq` from the last response (0 the first time).
- Each op has a mutation id `mid` that increases by one per op, per client.
  The server remembers the highest `mid` it has applied for the client and
  skips anything at or below it, so a request can be retried safely.
- At most 1000 ops per request.

Response:

```json
{ "seq": 1210, "reset": false, "lastMid": 17,
  "rejected": [ { "mid": 16, "error": "No such project" } ],
  "changes": { "tasks": [ { "id": "ab12…", "seq": 1210, "title": "green tea", … } ] } }
```

- `changes` holds whole rows, per table, for everything the user can see that
  changed after `since`, including deleted rows (`deletedAt` set).
- `reset: true` means the client's copy is too old (or from a different
  database). Drop all local rows and take `changes` as the complete state.
- `rejected` ops were refused and will not succeed on retry; drop them and
  tell the user.
- After a response, ops with `mid <= lastMid` can leave the outbox.

### Client algorithm

1. Apply a change locally at once and append its ops to a durable outbox.
2. Sync: send the outbox with `since`. On success, store the returned rows,
   set `since = seq`, drop acknowledged ops, then re-apply the ops still in
   the outbox on top (they are newer than what the server sent).
3. Sync again whenever the outbox is non-empty, when the live socket says so,
   when the app comes to the foreground or regains its connection.

Losing a project: the client receives its own `members` row with `deletedAt`
set (the project was deleted, or the user was removed). It must then delete
the project row locally, together with that project's section, task, comment
and member rows and the user's own reminders on those tasks. The server does
not send tombstones for rows the user can no longer see.

Gaining a project: all of its rows arrive in the next pull.

### Ops

`put` creates the row if the id is new, otherwise changes the given fields:

```json
{ "op": "put", "table": "tasks", "id": "…", "fields": { "projectId": "…", "title": "…" } }
```

`del` deletes: `{ "op": "del", "table": "tasks", "id": "…" }`.

`complete` (tasks only) completes a task:
`{ "op": "complete", "table": "tasks", "id": "…", "at": 1765152000000, "today": "2026-12-08" }`.
`today` is the user's local date. If the task recurs and has a next date, it
stays open and its `dueDate` moves there, and its subtasks are reopened; `at`
is not stored, and the completion shows only in the activity log.
Otherwise it and its open subtasks get `completedAt = at`.
To reopen, `put` with `{ "completedAt": null }`.

`restore` undoes a delete. On a task it brings back the subtasks that were
deleted in the same step. On a section it brings back only the section; to
undo a section delete, restore the section and then each of its tasks, in that
order, so the tasks land in it again rather than at the top of the project.

Some ops do more than store the fields. A client must mirror these effects
when it applies an op locally:

| Op | Effect |
| --- | --- |
| create a project | also creates the creator's `members` row (role `owner`) |
| `del` a project | owner only, never the inbox; everything in it is deleted |
| `del` a section | its tasks are deleted |
| `del` a task | its subtasks, at any depth, are deleted |
| `put` a task with a new `projectId` | subtasks follow; `sectionId` and `parentId` reset to null unless given |
| `put` a task with a new `sectionId` | subtasks follow |
| `put` a task with `parentId` | takes the parent's section; refused if it would make a loop, or break the one-level rule above (a new task goes under the top-level task instead) |
| `put` a task with `completedAt` set | open subtasks are completed too; `completedBy` is set |
| rename a label | the name changes on every task the user can see |
| `del` a label | the name is removed from every task the user can see |
| `del` own `members` row | leaves the project (not allowed for the owner) |

Fields a client cannot set are ignored: `projects.isInbox`, `projects.ownerId`,
`tasks.createdBy`, any `userId`, `reminders.fireAt`, `reminders.firedAt`.
`users` rows are read-only through sync.

Duplicating a task is not a server operation: the client sends one `put` per
copied task with fresh ids (see `duplicateOps` in `packages/shared/src/tree.ts`).

Link titles: when a put contains a bare URL in a task title, description or
comment, the server fetches the page title afterwards and rewrites the URL as
`[title](url)`. The changed row arrives through a later pull.

### Live updates

`GET /api/live` upgrades to a WebSocket (auth by cookie, `Authorization`
header, or `?token=`). The server sends `{"t":"sync","seq":0}` when something
the user can see has changed; the client then calls `/api/sync`. The client
may send the text `ping` and gets `pong`. Reconnect with backoff.

## Other endpoints

| Call | Purpose |
| --- | --- |
| `POST /api/projects/:id/members` `{ name }` or `{ userId }` | share a project with another account |
| `DELETE /api/projects/:id/members/:userId` | remove a member (owner), or leave |
| `POST /api/projects/:id/owner` `{ userId }` | hand the project to another member |
| `GET /api/activity?projectId=&taskId=&before=&limit=` | activity log, newest first |
| `GET /api/stats?days=28` | tasks completed per day |
| `POST /api/files?name=` (raw body) | upload an attachment; put the returned object in a comment's `attachment` |
| `GET /api/files/<key>` | download an attachment |
| `GET /api/push/key` | VAPID public key for Web Push |
| `POST /api/push` `{ kind, endpoint, p256dh, auth }` | register a push subscription; `kind` is `webpush` or `unifiedpush` |
| `DELETE /api/push` `{ endpoint }` | remove one |
| `POST /api/push/test` | send a test notification |
| `PUT /api/me/avatar` (raw JPEG, PNG or WebP, at most 256 kB) | set the account picture; shrink it on the client first. Returns `{ ok, avatarAt }` |
| `DELETE /api/me/avatar` | remove it |
| `GET /api/users/:id/avatar?v=<avatarAt>` | anyone's picture (needs a session; cacheable forever per `v`) |
| `GET /api/export`, `POST /api/import` | single-file export and import |
| `POST /api/calendar-feed` | create (or replace) the secret calendar feed URL |

### Push messages

Reminders are sent as Web Push messages (RFC 8291, `aes128gcm`), which
UnifiedPush distributors deliver as-is. The decrypted payload is JSON:

```json
{ "type": "reminder", "title": "dentist", "body": "Due today 15:00",
  "taskId": "…", "projectId": "…" }
```

`type` is `reminder`, `test` or `event`. An `event` is something another
member did (a comment, an assignment, a completion, a membership change); it
carries `event` (the activity kind, such as `task.completed`), a ready-made
`title` such as `sam completed "green tea"`, the project name in `body`, and
`projectId` and `taskId` where they apply. The server decides who is told from
each user's `settings.notify` and membership switches.

The server sends automatic reminders (for timed tasks without a reminder of
their own, per `settings.autoReminder`) only to users with a registered push
subscription. A client that does not use push has to schedule those itself
from its local data.

## Shared logic

Quick Add, natural-language dates, recurrence, the filter language and link
handling live in `packages/shared/src`. A client in another language has to
port them; `fixtures/*.json` holds inputs and expected outputs generated from
the TypeScript, for a port to test itself against. Regenerate them with
`UPDATE_FIXTURES=1 pnpm --filter @todont/shared test`.
