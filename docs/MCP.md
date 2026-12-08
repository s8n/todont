# Connecting an AI assistant

todont has an MCP server at `https://your-instance/mcp`. It lets an assistant
such as Claude read and change your tasks on your behalf.

## Connect

In Claude: Settings, Connectors, "Add custom connector", and paste the
address. Other MCP clients have an equivalent. The client sends you to your
instance, where you sign in if needed and see what is being asked for:

- which app is connecting and where you will be sent back to,
- whether it will be able to change things or only read.

Tick "Restrict to read-only access" for a connection that cannot change anything. A
connection can be removed at any time under Settings, Connections.

For a client that takes a fixed token instead of OAuth, create an API token
(Settings, Connections) and configure it as a bearer token for the same
address.

## Tools

| Tool | Does |
| --- | --- |
| `get_overview` | Projects with sections and counts, labels, filters, today's date |
| `list_tasks` | Find tasks by project, section, label, text, or a filter query |
| `get_project` | A project as a tree of sections, tasks and subtasks |
| `get_task` | One task with subtasks and comments |
| `add_tasks` | Add tasks, each with nested subtasks, in one call |
| `update_task` | Change title, description, labels, priority, dates, assignee |
| `complete_tasks`, `reopen_task` | Mark done or not done |
| `move_task` | Move a task and its subtasks |
| `duplicate_task` | Copy a task and its subtasks, optionally into another project, optionally the subtasks only |
| `delete_tasks` | Delete tasks |
| `add_comment` | Comment on a task or project |
| `add_project`, `update_project`, `delete_project` | Manage projects |
| `edit_sections`, `edit_labels`, `save_filter` | Manage sections, labels and filters |

A read-only connection is offered the first four only.

Things you might ask:

- "Add the lasagna ingredients to my shopping list."
- "What's overdue? Move anything that isn't urgent to the weekend."
- "Make a packing list project for the camp, with sections for the tent, my
  bag and food."

## Protocol

The server speaks MCP over streamable HTTP, statelessly: each request carries
its token and gets a JSON answer. Authorization is OAuth 2.1 with PKCE.
Clients register themselves (dynamic client registration) or identify
themselves with a client metadata document. Access tokens last an hour and are
renewed with a refresh token that changes on every use. The account routes
(passkeys, sessions, tokens, approving other connections) refuse OAuth and API
tokens, so an assistant's connection cannot manage your account.

## Per-project access

Each project's settings (Edit project, or Settings in the Inbox's menu) have
an "AI assistants" choice: read and write (the default), read only, or no
access. It is your own setting and only affects assistants connected to your
account. With no access the project and everything in it is invisible to the
assistant; with read only, the assistant can read it but every change to it is
refused with an explanation.

