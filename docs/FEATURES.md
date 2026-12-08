# todont feature list

todont is a self-hosted replacement for Todoist: a Cloudflare Workers backend
for storage and sync, a website, a native Android app, and an MCP server with
OAuth. This file is the agreed scope. Tiers say what order things are built in,
not whether they are wanted.

## Tier 1: core

### Tasks and structure

- Tasks: create, edit, complete, uncomplete, delete, reorder by drag, move
  between sections and projects.
- Projects: flat list with colours, open-task counts, a description, favourites
  pinned at the top, and archiving.
- Inbox: a per-user project that new tasks land in by default.
- Sections: collapsible, with counts and a per-section menu. Tasks can also sit
  above any section.
- Subtasks: nested, collapsible, with a progress count (for example 0/7) and
  their own descriptions.
- Task fields: title, markdown description, priority p1–p4, labels, due date
  with optional time.
- Completed tasks: shown inline and struck through, toggled per project.

### Duplicate and move

This is the feature that motivated the project, so it is a first-class action
on every client and in the MCP server.

- "Duplicate to…": pick a project and optionally a section; the task is
  deep-copied there with all nested subtasks, descriptions, labels and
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
- Admin-minted reset links for other users.
- Last resort: a CLI command that uses Cloudflare deploy access to mint an
  enrolment link.
- Several domains per instance (for example a workers.dev address and a
  personal domain) share passkeys through WebAuthn Related Origin Requests.
  Browsers without that support can enrol a passkey per domain.

### Self-hosting

- Deploys to the owner's own Cloudflare account.
- No third-party services required.
- Single-file export and import.
- Import from Todoist through its API: projects, sections, tasks, subtasks,
  labels, comments and completed history.

## Tier 2: soon after

- Recurring dates: `every monday`, `every 3 days`, `every! 2 weeks`
  (counted from the completion date).
- Reminders: at a set time or relative to the due time, delivered as push
  notifications. UnifiedPush on Android, Web Push in browsers. FCM is not
  implemented but may be added later.
- Filters: saved queries such as `p1 & today` or `@waiting & #work`.
- Comments and attachments on tasks and projects. Files live in R2.
- Assignees on shared projects, and an "assigned to me" filter.
- Activity log and completed archive; undo for complete and delete.
- Deadlines (separate from the "do" date) and durations.
- Automatic backups: scheduled snapshots to R2.
- Android: home-screen widget, quick-add tile, share-to-app, notification
  actions (complete, snooze).
- Web: keyboard shortcuts, command palette, installable PWA, multi-select
  bulk edits.

## Tier 3: later or optional

- Calendar layout with drag-to-reschedule.
- Calendar feed (ICS).
- Project templates and duplicate project.
- Email-to-task through Cloudflare Email Routing.
- Webhooks and a documented REST API with personal tokens.
- Reporting: completed per day and week.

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
