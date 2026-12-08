// The REST API for scripts (docs/API.md). Authenticate with a personal token:
//   Authorization: Bearer tdp_…

import { Hono } from 'hono';
import { bad } from '../env';
import { requireAuth, type AppEnv } from '../auth/session';
import * as svc from '../service';

export const rest = new Hono<AppEnv>();
rest.use('*', requireAuth());

const world = (c: any) => svc.loadWorld(c.env, c.get('auth').userId);
const flag = (v: string | undefined) => v === '1' || v === 'true';

rest.get('/projects', async (c) => c.json({ projects: svc.listProjects(await world(c)) }));

rest.post('/projects', async (c) => {
  const w = await world(c);
  const body = await c.req.json();
  if (typeof body.name !== 'string') bad('name is missing', 422);
  const id = await svc.addProject(c.env, c.executionCtx, w, body);
  return c.json({ id }, 201);
});

rest.get('/projects/:ref', async (c) => c.json(svc.projectTree(await world(c), c.req.param('ref'), flag(c.req.query('completed')))));

rest.patch('/projects/:ref', async (c) => {
  await svc.updateProject(c.env, c.executionCtx, await world(c), c.req.param('ref'), await c.req.json());
  return c.json({ ok: true });
});

rest.delete('/projects/:ref', async (c) => {
  await svc.deleteProject(c.env, c.executionCtx, await world(c), c.req.param('ref'));
  return c.json({ ok: true });
});

rest.post('/projects/:ref/sections', async (c) => {
  const { name } = await c.req.json<{ name?: string }>();
  if (typeof name !== 'string') bad('name is missing', 422);
  const id = await svc.addSection(c.env, c.executionCtx, await world(c), c.req.param('ref'), name);
  return c.json({ id }, 201);
});

rest.get('/tasks', async (c) => {
  const w = await world(c);
  const q = c.req.query();
  const tasks = svc.listTasks(w, {
    project: q.project,
    section: q.section,
    label: q.label,
    filter: q.filter,
    search: q.search,
    includeCompleted: flag(q.completed),
    limit: q.limit ? Number(q.limit) : undefined,
  });
  return c.json({ tasks: tasks.map((t) => svc.viewTask(w, t)) });
});

/** Body: one task, or { tasks: [...] }. Each may carry `subtasks`. */
rest.post('/tasks', async (c) => {
  const w = await world(c);
  const body = await c.req.json();
  const inputs = Array.isArray(body.tasks) ? body.tasks : [body];
  const ids = await svc.addTasks(c.env, c.executionCtx, w, inputs);
  return c.json({ ids }, 201);
});

rest.get('/tasks/:id', async (c) => {
  const w = await world(c);
  const t = svc.findTask(w, c.req.param('id'));
  return c.json({
    ...svc.viewTask(w, t, true),
    comments: w.comments.filter((x) => x.taskId === t.id).map((x) => ({ id: x.id, by: w.users.get(x.userId)?.name, at: x.createdAt, content: x.content })),
  });
});

rest.patch('/tasks/:id', async (c) => {
  await svc.updateTask(c.env, c.executionCtx, await world(c), c.req.param('id'), await c.req.json());
  return c.json({ ok: true });
});

rest.delete('/tasks/:id', async (c) => {
  await svc.deleteTasks(c.env, c.executionCtx, await world(c), [c.req.param('id')]);
  return c.json({ ok: true });
});

rest.post('/tasks/:id/complete', async (c) => {
  await svc.completeTasks(c.env, c.executionCtx, await world(c), [c.req.param('id')]);
  return c.json({ ok: true });
});

rest.post('/tasks/:id/uncomplete', async (c) => {
  await svc.uncompleteTask(c.env, c.executionCtx, await world(c), c.req.param('id'));
  return c.json({ ok: true });
});

rest.post('/tasks/:id/move', async (c) => {
  await svc.moveTask(c.env, c.executionCtx, await world(c), c.req.param('id'), await c.req.json());
  return c.json({ ok: true });
});

rest.post('/tasks/:id/duplicate', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const ids = await svc.duplicateTask(c.env, c.executionCtx, await world(c), c.req.param('id'), body);
  return c.json({ ids }, 201);
});

rest.post('/tasks/:id/comments', async (c) => {
  const { content } = await c.req.json<{ content?: string }>();
  if (typeof content !== 'string') bad('content is missing', 422);
  const id = await svc.addComment(c.env, c.executionCtx, await world(c), { taskId: c.req.param('id') }, content);
  return c.json({ id }, 201);
});

rest.get('/labels', async (c) => c.json({ labels: svc.allLabels(await world(c)) }));

rest.get('/filters', async (c) => {
  const w = await world(c);
  return c.json({ filters: w.filters.map((f) => ({ id: f.id, name: f.name, query: f.query })) });
});
