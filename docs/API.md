# REST API

For scripts. Create a token under Settings, Connections, API tokens, and send
it with every request:

```sh
curl -H "Authorization: Bearer tdp_…" https://your-instance/api/v1/projects
```

A read-only token can only make `GET` requests. Tokens act on tasks and
projects; they cannot manage the account, passkeys or other tokens.

Projects and sections are addressed by id or by name (case-insensitive; a
unique partial match also works). Tasks are addressed by id. Errors are
`{ "error": "message" }` with a 4xx status.

## Tasks

| Call | Purpose |
| --- | --- |
| `GET /api/v1/tasks` | List open tasks. Query: `project`, `section`, `label`, `filter`, `search`, `completed=1`, `limit` |
| `POST /api/v1/tasks` | Add one task, or several with `{ "tasks": [...] }`. Returns `{ "ids": [...] }` |
| `GET /api/v1/tasks/:id` | One task with nested subtasks and comments |
| `PATCH /api/v1/tasks/:id` | Change fields |
| `DELETE /api/v1/tasks/:id` | Delete it and its subtasks |
| `POST /api/v1/tasks/:id/complete` | Complete it (a recurring task moves to its next date) |
| `POST /api/v1/tasks/:id/uncomplete` | Reopen it |
| `POST /api/v1/tasks/:id/move` | Move it, with its subtasks |
| `POST /api/v1/tasks/:id/duplicate` | Copy it, with its subtasks |
| `POST /api/v1/tasks/:id/comments` | Add a comment: `{ "content": "…" }` |

A task to add:

```json
{
  "title": "lasagna",
  "description": "notes, markdown",
  "project": "recipes",
  "section": "mains",
  "parentId": null,
  "labels": ["food"],
  "priority": 4,
  "due": "tomorrow 5pm",
  "deadline": "fri",
  "durationMin": 45,
  "assignee": "sam",
  "subtasks": ["450g of mozz", { "title": "sauce", "subtasks": ["tomatoes"] }]
}
```

Only `title` is required. `due` takes the same phrases as Quick Add,
including recurring ones, or `YYYY-MM-DD` with an optional `HH:MM`; an empty
string clears it. `priority` 1 is the highest. With `"quick": true` the title
itself is read for Quick Add markers (see [SYNTAX.md](SYNTAX.md)).

`PATCH` accepts `title`, `description`, `labels`, `priority`, `due`,
`deadline`, `durationMin` and `assignee`.

`move` and `duplicate` take a destination:

```json
{ "project": "shopping list", "section": "dairy" }
```

or `{ "parentId": "<task id>" }` to put it under another task. Subtasks go
one level deep: the new parent has to be a top-level task, and a task that has
subtasks can't be put under another task. Subtasks given inside a subtask (as
with the sauce above) are added after it, as its siblings. `duplicate`
with no body copies in place. With `"subtasksOnly": true` it copies the
subtasks as top-level tasks at the destination and leaves the parent out.

```sh
# Put the ingredients of a recipe on the shopping list.
curl -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"project":"shopping list","subtasksOnly":true}' \
  https://your-instance/api/v1/tasks/$RECIPE_ID/duplicate
```

## Projects

| Call | Purpose |
| --- | --- |
| `GET /api/v1/projects` | All projects with their sections, members and open-task counts |
| `POST /api/v1/projects` | `{ "name", "color", "view", "description", "sections": ["a", "b"] }` |
| `GET /api/v1/projects/:ref` | The project as a tree: sections, tasks, nested subtasks. `?completed=1` includes completed tasks |
| `PATCH /api/v1/projects/:ref` | `name`, `color`, `view`, `description`, `archived`, `favorite` |
| `DELETE /api/v1/projects/:ref` | Delete it and everything in it (owner only) |
| `POST /api/v1/projects/:ref/sections` | `{ "name" }` |

`view` is `list`, `board` or `calendar`. `inbox` as a reference means your
Inbox.

## Labels and filters

`GET /api/v1/labels` lists label names with the number of open tasks each is
on. `GET /api/v1/filters` lists saved filters. To run one, pass its query to
`GET /api/v1/tasks?filter=…`.

## Webhooks

Add an address under Settings, Connections. todont then POSTs there whenever
something happens in a project you can see:

```json
{ "at": 1765152000000, "userId": "…",
  "events": [ { "kind": "task.completed", "projectId": "…", "taskId": "…", "title": "green tea" } ] }
```

`kind` is one of `task.added`, `task.completed`, `task.uncompleted`,
`task.updated`, `task.moved`, `task.assigned`, `task.deleted`,
`task.restored`, `comment.added`, `section.added`, `section.deleted`,
`project.added`, `project.archived`, `project.unarchived`, `project.deleted`,
`member.left`.

Each request has an `X-Todont-Signature` header: the HMAC-SHA256 of the raw
body with the webhook's secret, in hex. A webhook that fails 50 times in a row
is removed.

## Other endpoints

The web and Android apps use the sync endpoint and a few others described in
[PROTOCOL.md](PROTOCOL.md). They accept API tokens too.
