# todont feature list

todont is a self-hosted to-do app: a Cloudflare Workers backend
for storage and sync, a website, a native Android app, and an MCP server with
OAuth. This file lists what it does and what it leaves out. Everything listed is
implemented unless marked otherwise; the tiers are priorities.

## Tier 1: core

### Tasks and structure

- Tasks: create, edit, complete, uncomplete, delete, reorder by drag, move
  between sections and projects. On the board, cards are dragged within and
  between columns, always as top-level tasks.
- Projects: flat list with colors, open-task counts, a description, favorites
  pinned at the top, and archiving. Nothing can be added to an archived project,
  but search still finds its tasks.
- Inbox: a per-user project that new tasks land in by default.
- Sections: collapsible, with counts and a per-section menu. Tasks can also sit
  above any section.
- Subtasks: one level deep, collapsible, with a progress count (for example 0/7) and
  their own descriptions.
- Task fields: title, markdown description, priority p1–p4, labels, due date
  with optional time. A task also shows when it was added.
- Completed tasks: shown inline and struck through, toggled per project for
  all its members, together with the layout.

### Duplicate and move

The project was started for this. It is available on every client and in the
MCP server.

- "Duplicate to…": pick a project and optionally a section; the task is
  deep-copied there with all its subtasks, descriptions, labels and
  priorities.
- "Duplicate" in place and "Move to…" are separate actions.
- Works offline: the client creates the copies locally with their own IDs and
  syncs them later.
- Copies start uncompleted even if the original had completed subtasks.
  Comments are not copied.
- "Copy subtasks only": copies the subtasks as top-level tasks without the
  parent, for dropping a recipe's ingredients into a shopping list.

### Quick Add

Natural-language entry in one line:

- dates and times: `tomorrow 5pm`, `fri`, `12 dec`, `in 3 days`
- `#project`, `/section`, `@label`, `p1`–`p4`

### Views

- Today (including overdue) and Upcoming.
- List and board layout per project; sections become board columns.
- Full-text search across tasks, descriptions, projects and labels.

### Link titles

- Pasting a URL into a title, description or comment makes the server fetch
  the page title and replace the bare URL with a titled markdown link.
- The client saves the bare URL at once; the title arrives through sync.
- Links whose page cannot be fetched stay as plain URLs.
- Can be switched off per user.

### Sync

- Offline-first clients with an outbox of changes.
- Incremental sync and live updates between devices and collaborators.

### Sharing

- Invite another account on the same instance to a project.

### Accounts

- Local accounts, passkeys only, invite links, no open sign-up.
- Several passkeys per account, listed and revocable in settings.
- One-time recovery codes generated at sign-up.
- Reset links made by an admin for other users.
- Last resort: with access to the Cloudflare account, a CLI command makes an
  enrollment link.
- Several domains per instance (for example a workers.dev address and a
  personal domain) share passkeys through WebAuthn Related Origin Requests.
  Browsers without that support can enroll a passkey per domain.

### Self-hosting

- Deploys to the owner's own Cloudflare account.
- No third-party services required.
- Single-file export and import.
- Import of a Todoist export file (the zip of CSVs, or one project's CSV):
  projects, sections, tasks, subtasks, descriptions, labels, dates and
  comments. The conversion happens in the browser.
- Export in Todoist's CSV layout: every project as a zip, or one project from
  its menu.
- Import into an existing project from its menu (a todont JSON export or a
  Todoist CSV): sections are matched by name and tasks the project already has
  are skipped, so importing the same file twice adds nothing. Web only.

## Tier 2

- Recurring dates: `every monday`, `every 3 days`, `every! 2 weeks`
  (counted from the completion date).
- Reminders: at a set time or relative to the due time, delivered as
  notifications. Web Push in browsers; on Android, UnifiedPush when a
  distributor is installed and alarms set on the phone otherwise. FCM is not
  implemented but may be added later.
- Filters: saved queries such as `p1 & today` or `@waiting & #work`.
- Comments and attachments on tasks and projects. Files live in R2. Pictures
  show in the comment and open in full on a tap.
- Assignees on shared projects, and an "assigned to me" filter.
- Notifications about what other members do: comments, assignments,
  completions, reopenings, archiving and membership changes, each switchable
  per account; and per project, opt-in notices for every task added or
  completed.
- Per account: an accent color, an account picture, a black theme for
  OLED screens, and the phone bottom bar's tabs (any of Inbox, Today and
  Upcoming, and projects; Browse always stays).
- Activity log for everything, a project or one task. Completing, moving,
  deleting and changing several tasks can be undone right afterwards. Deleting
  asks first, and a deleted task can also be restored from the activity log.
- Deadlines (separate from the "do" date) and durations.
- Automatic backups: scheduled snapshots to R2.
- Android: home-screen widget, quick-add tile, share-to-app, notification
  actions (complete, snooze).
- Selecting several tasks to complete, date, prioritize, move, duplicate or
  delete them together.
- Labels and filters can be put in any order.
- Web: keyboard shortcuts, command palette, installable PWA.

## Tier 3

- Calendar layout: a month view on both; dragging a task to another day is web
  only.
- Calendar feed (ICS).
- Duplicate project.
- Email-to-task through Cloudflare Email Routing.
- Webhooks and a documented REST API with personal tokens.
- Reporting: completed per day and week (web only).
- Also web only, being rare on a phone: exporting a project, making someone else
  a project's owner, and generating new recovery codes.

## MCP server

- Remote MCP on the same Worker over streamable HTTP.
- OAuth 2.1 with PKCE, dynamic client registration and a consent screen.
- Scopes: read-only and read-write. Grants are listed and revocable in
  settings.
- Tools: search and list tasks, get a project tree, add, update, complete,
  move and duplicate tasks, manage projects, sections and labels, add
  comments, run a saved filter.
- Bulk add: one call that creates a task with its subtasks.

## Out of scope

- Karma, team workspaces, roles and billing.
- The integrations directory, Automations and Comms.
- Built-in AI capture features. The MCP server covers that use.
- Password logins.
