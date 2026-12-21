// The MCP server: JSON-RPC over streamable HTTP at /mcp, stateless.
// Every request carries a bearer token (OAuth or a personal API token) and
// gets a plain JSON answer; there is no server-initiated stream.

import { Hono } from 'hono';
import { newId, filterError } from '@todont/shared';
import { HttpError, type Env } from '../env';
import { authenticate, type AppEnv, type Auth } from '../auth/session';
import * as svc from '../service';

const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

type Args = Record<string, any>;

interface Tool {
  name: string;
  title: string;
  description: string;
  write?: boolean;
  /** Deletes something: flagged to the client so it can ask first. */
  destructive?: boolean;
  input: Record<string, unknown>;
  required?: string[];
  run(a: Args, cx: { env: Env; ctx: svc.Waiter; w: svc.World }): Promise<unknown>;
}

const str = (description: string) => ({ type: 'string', description });
const bool = (description: string) => ({ type: 'boolean', description });
const strs = (description: string) => ({ type: 'array', items: { type: 'string' }, description });

const DUE = 'A date phrase: "today", "tomorrow 5pm", "fri", "12 dec", "2026-12-24", or recurring like "every monday 9am", "every 3 days", "every! 2 weeks" (counted from completion). Empty string clears it.';
const PROJECT = 'Project name or id. Leave out for the Inbox.';

const taskProps: Record<string, unknown> = {
  title: str('The task text. Markdown links are fine.'),
  description: str('Longer notes, markdown.'),
  project: str(PROJECT),
  section: str('Section name or id within the project.'),
  parent_id: str('Id of the task this should be a subtask of.'),
  labels: strs('Label names, without the @.'),
  priority: { type: 'integer', minimum: 1, maximum: 4, description: '1 is the highest priority (p1), 4 the default.' },
  due: str(DUE),
  deadline: str('A hard deadline date, separate from the day the task is planned for.'),
  duration_min: { type: 'integer', description: 'Estimated minutes.' },
  assignee: str('Name of a project member, or "me". Shared projects only.'),
};

function toInput(a: Args): svc.TaskInput {
  return {
    title: a.title,
    quick: a.quick,
    description: a.description,
    project: a.project,
    section: a.section,
    parentId: a.parent_id,
    labels: a.labels,
    priority: a.priority,
    due: a.due,
    deadline: a.deadline,
    durationMin: a.duration_min,
    assignee: a.assignee,
    subtasks: Array.isArray(a.subtasks) ? a.subtasks.map((s: any) => (typeof s === 'string' ? s : toInput(s))) : undefined,
  };
}

const TOOLS: Tool[] = [
  {
    name: 'get_overview',
    title: 'Overview',
    description:
      'Start here. Lists the projects (with their sections and open-task counts), labels and saved filters, plus today\'s date in the user\'s time zone.',
    input: {},
    async run(_a, { w }) {
      return {
        today: w.today,
        timezone: w.settings.timezone ?? null,
        user: w.users.get(w.userId)?.name,
        projects: svc.listProjects(w),
        labels: svc.allLabels(w),
        filters: w.filters.map((f) => ({ name: f.name, query: f.query })),
        dueToday: svc.listTasks(w, { filter: 'today | overdue' }).length,
      };
    },
  },
  {
    name: 'list_tasks',
    title: 'List tasks',
    description:
      'Find tasks. Combine any of: project, section, label, a text search, or a filter query such as "today | overdue", "p1 & 7 days", "@waiting & #work", "no date", "assigned to: me". Returns open tasks unless include_completed is set. Subtasks are returned as their own entries with parentId.',
    input: {
      project: str('Project name or id.'),
      section: str('Section name or id; needs project.'),
      label: str('Label name.'),
      search: str('Text to look for in titles and descriptions.'),
      filter: str('Filter query.'),
      include_completed: bool('Also return completed tasks.'),
      limit: { type: 'integer', description: 'Most tasks to return. Default 200.' },
    },
    async run(a, { w }) {
      const tasks = svc.listTasks(w, {
        project: a.project, section: a.section, label: a.label, search: a.search, filter: a.filter,
        includeCompleted: a.include_completed, limit: a.limit ?? 200,
      });
      return { count: tasks.length, tasks: tasks.map((t) => svc.viewTask(w, t)) };
    },
  },
  {
    name: 'get_project',
    title: 'Get a project',
    description: 'A whole project as a tree: its sections, their tasks, and each task\'s subtasks nested inside it.',
    input: { project: str('Project name or id, or "inbox".'), include_completed: bool('Also include completed tasks.') },
    required: ['project'],
    async run(a, { w }) {
      return svc.projectTree(w, a.project, a.include_completed);
    },
  },
  {
    name: 'get_task',
    title: 'Get a task',
    description: 'One task with its subtasks (nested) and comments.',
    input: { id: str('Task id.') },
    required: ['id'],
    async run(a, { w }) {
      const t = svc.findTask(w, a.id);
      return {
        ...svc.viewTask(w, t, true),
        comments: w.comments
          .filter((c) => c.taskId === t.id)
          .map((c) => ({ by: w.users.get(c.userId)?.name, at: new Date(c.createdAt).toISOString(), content: c.content, attachment: c.attachment?.name })),
      };
    },
  },
  {
    name: 'add_tasks',
    title: 'Add tasks',
    write: true,
    description:
      'Add one or more tasks. Each task may carry subtasks (strings or full task objects, nested as deep as needed), so a recipe with its ingredients or a trip with its packing list is one call. Returns the new top-level task ids.',
    input: {
      tasks: {
        type: 'array',
        description: 'The tasks to add.',
        items: {
          type: 'object',
          properties: {
            ...taskProps,
            subtasks: { type: 'array', description: 'Subtasks: strings, or objects with the same fields as a task. Subtasks go one level deep: subtasks given inside a subtask are added after it, as its siblings.', items: {} },
            quick: bool('Read Quick Add markers in the title: #project, /section, @label, p1–p4, and dates. Off by default.'),
          },
          required: ['title'],
        },
      },
    },
    required: ['tasks'],
    async run(a, { env, ctx, w }) {
      if (!Array.isArray(a.tasks) || !a.tasks.length) throw new HttpError(422, 'tasks must be a non-empty list');
      const ids = await svc.addTasks(env, ctx, w, a.tasks.map(toInput));
      return { added: ids.length, ids };
    },
  },
  {
    name: 'update_task',
    title: 'Update a task',
    write: true,
    description: 'Change a task\'s title, description, labels (replaces the whole list), priority, due date, deadline, duration or assignee. Only the fields given are changed. To move it, use move_task.',
    input: {
      id: str('Task id.'),
      title: taskProps.title, description: taskProps.description, labels: taskProps.labels, priority: taskProps.priority,
      due: taskProps.due, deadline: taskProps.deadline, duration_min: taskProps.duration_min,
      assignee: str('Name of a project member, "me", or empty string to unassign.'),
    },
    required: ['id'],
    async run(a, { env, ctx, w }) {
      await svc.updateTask(env, ctx, w, a.id, {
        title: a.title, description: a.description, labels: a.labels, priority: a.priority, due: a.due,
        deadline: a.deadline, durationMin: a.duration_min, assignee: a.assignee,
      });
      return { ok: true };
    },
  },
  {
    name: 'complete_tasks',
    title: 'Complete tasks',
    write: true,
    description: 'Mark tasks done. Completing a task completes its subtasks. A recurring task moves to its next date instead.',
    input: { ids: strs('Task ids.') },
    required: ['ids'],
    async run(a, { env, ctx, w }) {
      await svc.completeTasks(env, ctx, w, a.ids);
      return { completed: a.ids.length };
    },
  },
  {
    name: 'reopen_task',
    title: 'Reopen a task',
    write: true,
    description: 'Mark a completed task as not done again.',
    input: { id: str('Task id.') },
    required: ['id'],
    async run(a, { env, ctx, w }) {
      await svc.uncompleteTask(env, ctx, w, a.id);
      return { ok: true };
    },
  },
  {
    name: 'move_task',
    title: 'Move a task',
    write: true,
    description: 'Move a task, with all its subtasks, to another project, section, or under another task. Give parent_id as an empty string to make a subtask top-level. Subtasks go one level deep: the new parent must be a top-level task, and a task that has subtasks cannot be put under another task.',
    input: {
      id: str('Task id.'),
      project: str('Destination project name or id.'),
      section: str('Destination section name or id.'),
      parent_id: str('Make it a subtask of this task.'),
    },
    required: ['id'],
    async run(a, { env, ctx, w }) {
      await svc.moveTask(env, ctx, w, a.id, { project: a.project, section: a.section, parentId: a.parent_id });
      return { ok: true };
    },
  },
  {
    name: 'duplicate_task',
    title: 'Duplicate a task',
    write: true,
    description:
      'Copy a task and all its subtasks, leaving the original where it is. Give a project (and optionally a section) to put the copy somewhere else: for example, copy a recipe from "recipes" into "shopping list". With subtasks_only, only the subtasks are copied and they arrive as top-level tasks, without the parent. Copies start uncompleted.',
    input: {
      id: str('Task id.'),
      project: str('Destination project name or id. Leave out to copy in place.'),
      section: str('Destination section name or id.'),
      parent_id: str('Put the copy under this task.'),
      subtasks_only: bool('Copy the subtasks as top-level tasks and leave the parent out.'),
    },
    required: ['id'],
    async run(a, { env, ctx, w }) {
      const ids = await svc.duplicateTask(env, ctx, w, a.id, { project: a.project, section: a.section, parentId: a.parent_id, subtasksOnly: a.subtasks_only });
      return { copied: ids.length, ids };
    },
  },
  {
    name: 'delete_tasks',
    title: 'Delete tasks',
    write: true,
    destructive: true,
    description: 'Delete tasks and their subtasks. Prefer complete_tasks for things that got done.',
    input: { ids: strs('Task ids.') },
    required: ['ids'],
    async run(a, { env, ctx, w }) {
      await svc.deleteTasks(env, ctx, w, a.ids);
      return { deleted: a.ids.length };
    },
  },
  {
    name: 'add_comment',
    title: 'Add a comment',
    write: true,
    description: 'Comment on a task, or on a project if no task is given.',
    input: { task_id: str('Task id.'), project: str('Project name or id, when commenting on a project.'), content: str('The comment, markdown.') },
    required: ['content'],
    async run(a, { env, ctx, w }) {
      return { id: await svc.addComment(env, ctx, w, { taskId: a.task_id, project: a.project }, a.content) };
    },
  },
  {
    name: 'add_project',
    title: 'Add a project',
    write: true,
    description: 'Create a project, optionally with sections.',
    input: {
      name: str('Project name.'),
      color: str('One of: berry, red, orange, yellow, olive, green, teal, sky, blue, grape, violet, pink, salmon, charcoal, grey, taupe.'),
      view: { type: 'string', enum: ['list', 'board', 'calendar'], description: 'Layout. Default list.' },
      description: str('Project description.'),
      sections: strs('Section names to create, in order.'),
    },
    required: ['name'],
    async run(a, { env, ctx, w }) {
      return { id: await svc.addProject(env, ctx, w, a as any) };
    },
  },
  {
    name: 'update_project',
    title: 'Update a project',
    write: true,
    description: 'Rename a project, change its color, layout or description, archive or unarchive it, or mark it as a favorite.',
    input: {
      project: str('Project name or id.'),
      name: str('New name.'), color: str('New color.'),
      view: { type: 'string', enum: ['list', 'board', 'calendar'] },
      description: str('New description.'), archived: bool('Archive or unarchive.'), favorite: bool('Pin to favorites.'),
    },
    required: ['project'],
    async run(a, { env, ctx, w }) {
      await svc.updateProject(env, ctx, w, a.project, a);
      return { ok: true };
    },
  },
  {
    name: 'delete_project',
    title: 'Delete a project',
    write: true,
    destructive: true,
    description: 'Delete a project and everything in it. Only its owner can. Consider archiving instead (update_project with archived: true).',
    input: { project: str('Project name or id.') },
    required: ['project'],
    async run(a, { env, ctx, w }) {
      await svc.deleteProject(env, ctx, w, a.project);
      return { ok: true };
    },
  },
  {
    name: 'edit_sections',
    title: 'Add, rename or delete a section',
    write: true,
    destructive: true,
    description: 'Manage a project\'s sections. action "add" needs name; "rename" needs section and name; "delete" needs section and deletes the tasks in it too.',
    input: {
      project: str('Project name or id.'),
      action: { type: 'string', enum: ['add', 'rename', 'delete'] },
      section: str('Existing section name or id (rename, delete).'),
      name: str('Name for the new or renamed section.'),
    },
    required: ['project', 'action'],
    async run(a, { env, ctx, w }) {
      if (a.action === 'add') return { id: await svc.addSection(env, ctx, w, a.project, a.name) };
      if (a.action === 'rename') await svc.updateSection(env, ctx, w, a.project, a.section, a.name);
      else if (a.action === 'delete') await svc.deleteSection(env, ctx, w, a.project, a.section);
      else throw new HttpError(422, 'action must be add, rename or delete');
      return { ok: true };
    },
  },
  {
    name: 'edit_labels',
    title: 'Create, change or delete a label',
    write: true,
    destructive: true,
    description: 'action "save" creates the label if it does not exist, and can rename it (new_name) or recolor it; renaming updates every task that has it. "delete" removes it from every task. To put labels on a task, use update_task.',
    input: {
      action: { type: 'string', enum: ['save', 'delete'] },
      name: str('Label name.'), new_name: str('Rename to this.'), color: str('Color name.'),
    },
    required: ['action', 'name'],
    async run(a, { env, ctx, w }) {
      if (a.action === 'delete') await svc.deleteLabel(env, ctx, w, a.name);
      else await svc.saveLabel(env, ctx, w, { name: a.name, newName: a.new_name, color: a.color });
      return { ok: true };
    },
  },
  {
    name: 'save_filter',
    title: 'Save a filter',
    write: true,
    description: 'Create a saved filter, or change the query of the one with that name. Run saved filters with list_tasks by passing their query.',
    input: { name: str('Filter name.'), query: str('Filter query, e.g. "(p1 | p2) & 7 days".') },
    required: ['name', 'query'],
    async run(a, { env, ctx, w }) {
      const err = filterError(a.query);
      if (err) throw new HttpError(422, `That filter query does not parse: ${err}`);
      const existing = w.filters.find((f) => f.name.toLowerCase() === String(a.name).toLowerCase());
      await svc.run(env, ctx, w.userId, [
        { op: 'put', table: 'filters', id: existing?.id ?? newId(), fields: { name: a.name, query: a.query, ...(existing ? {} : { sortOrder: w.filters.length + 1 }) } },
      ]);
      return { ok: true };
    },
  },
];

function describe(t: Tool) {
  return {
    name: t.name,
    title: t.title,
    description: t.description,
    inputSchema: { type: 'object', properties: t.input, ...(t.required ? { required: t.required } : {}) },
    annotations: { title: t.title, readOnlyHint: !t.write, destructiveHint: !!t.destructive, openWorldHint: false },
  };
}

const INSTRUCTIONS =
  'todont is the user\'s task manager: projects contain sections and tasks, tasks can have nested subtasks. ' +
  'Call get_overview first to learn the project names and today\'s date. Projects, sections and labels are addressed by name; tasks by id. ' +
  'Priority 1 is the highest. Dates are written the way a person would ("tomorrow 5pm", "every monday").';

interface Rpc {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: any;
}

async function handle(msg: Rpc, auth: Auth, env: Env, ctx: svc.Waiter): Promise<object | null> {
  const reply = (result: unknown) => ({ jsonrpc: '2.0', id: msg.id ?? null, result });
  const fail = (code: number, message: string) => ({ jsonrpc: '2.0', id: msg.id ?? null, error: { code, message } });
  if (msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return fail(-32600, 'Invalid request');
  // Notifications get no answer.
  if (msg.id === undefined) return null;

  switch (msg.method) {
    case 'initialize': {
      const asked = msg.params?.protocolVersion;
      return reply({
        protocolVersion: VERSIONS.includes(asked) ? asked : VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'todont', title: env.INSTANCE_NAME || 'todont', version: '0.1.0' },
        instructions: INSTRUCTIONS,
      });
    }
    case 'ping':
      return reply({});
    case 'tools/list':
      // A read-only grant is not shown tools it cannot use.
      return reply({ tools: TOOLS.filter((t) => auth.scope === 'rw' || !t.write).map(describe) });
    case 'tools/call': {
      const tool = TOOLS.find((t) => t.name === msg.params?.name);
      if (!tool) return fail(-32602, `Unknown tool: ${msg.params?.name}`);
      const text = (value: unknown, isError = false) =>
        reply({ content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }], isError });
      if (tool.write && auth.scope !== 'rw') return text('This connection is read-only, so nothing was changed.', true);
      try {
        const w = await svc.loadWorld(env, auth.userId, { mcp: true });
        return text(await tool.run(msg.params?.arguments ?? {}, { env, ctx, w }));
      } catch (e) {
        // Tool failures go back as results the model can read and correct.
        if (e instanceof HttpError || (e as Error)?.name === 'FilterError') return text((e as Error).message, true);
        console.error('tool failed', tool.name, e);
        return text('The server hit an unexpected error running this tool.', true);
      }
    }
    case 'resources/list':
      return reply({ resources: [] });
    case 'prompts/list':
      return reply({ prompts: [] });
    default:
      return fail(-32601, `Method not found: ${msg.method}`);
  }
}

export const mcp = new Hono<AppEnv>();

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, MCP-Protocol-Version, Mcp-Session-Id',
};

mcp.options('/mcp', () => new Response(null, { status: 204, headers: CORS }));

mcp.post('/mcp', async (c) => {
  const auth = await authenticate(c.env, c.req.raw).catch(() => null);
  // Cookie logins are for the web app; a browser page must not be able to drive this endpoint.
  if (!auth || !c.req.header('authorization')) {
    const meta = `${new URL(c.req.url).origin}/.well-known/oauth-protected-resource`;
    return c.json({ error: 'unauthorized' }, 401, { ...CORS, 'WWW-Authenticate': `Bearer resource_metadata="${meta}", scope="read write"` });
  }
  let body: Rpc | Rpc[];
  try {
    body = await c.req.json();
  } catch {
    return c.json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, 400, CORS);
  }
  if (Array.isArray(body)) {
    if (body.length > 20) return c.json({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'At most 20 messages in a batch' } }, 400, CORS);
    const out = (await Promise.all(body.map((m) => handle(m, auth, c.env, c.executionCtx)))).filter(Boolean);
    return out.length ? c.json(out, 200, CORS) : new Response(null, { status: 202, headers: CORS });
  }
  const res = await handle(body, auth, c.env, c.executionCtx);
  return res ? c.json(res, 200, CORS) : new Response(null, { status: 202, headers: CORS });
});

// No server-to-client stream and no sessions.
mcp.on(['GET', 'DELETE'], '/mcp', () => new Response(null, { status: 405, headers: { ...CORS, Allow: 'POST' } }));

export { TOOLS };
