// Task operations by name rather than by op: "add a task to shopping list",
// "duplicate lasagna into shopping list". The REST API, the MCP server, the
// importers and email-to-task all go through here, and everything here ends
// in the same applyOps the sync clients use.

import {
  bySortOrder,
  childrenIndex,
  descendants,
  duplicateOps,
  formatDue,
  memberId,
  newId,
  orderAfter,
  parseDate,
  parseFilter,
  parseQuickAdd,
  plainText,
  todayIn,
  type Comment,
  type Filter,
  type FilterContext,
  type Label,
  type Member,
  type Op,
  type Project,
  type Recurrence,
  type Section,
  type SettingsData,
  type Task,
  type User,
} from '@todont/shared';
import { bad, type Env } from './env';
import { applyOps, pull } from './sync/engine';
import { afterWrite } from './notify';

export interface Waiter {
  waitUntil(p: Promise<unknown>): void;
}

export interface World {
  userId: string;
  settings: SettingsData;
  today: string;
  projects: Map<string, Project>;
  sections: Map<string, Section>;
  tasks: Map<string, Task>;
  labels: Label[];
  filters: Filter[];
  comments: Comment[];
  members: Member[];
  users: Map<string, User>;
  children: Map<string, Task[]>;
  inboxId: string;
  /** For an AI assistant: projects it may read but not change. Empty otherwise. */
  readOnly: Set<string>;
  /** For an AI assistant: some projects are hidden from it or read only. */
  restricted: boolean;
}

/** Everything the user can see, loaded in one go. Fine at the size of a personal instance. */
export async function loadWorld(env: Env, userId: string, opts: { mcp?: boolean } = {}): Promise<World> {
  const { changes } = await pull(env, userId, 0);
  // An AI assistant sees each project as its member set it: hidden, read only, or in full.
  const readOnly = new Set<string>();
  let hiddenCount = 0;
  if (opts.mcp) {
    const hidden = new Set<string>();
    for (const m of changes.members ?? []) {
      if (m.userId !== userId || m.deletedAt) continue;
      if (m.mcpAccess === 'none') hidden.add(m.projectId);
      else if (m.mcpAccess === 'ro') readOnly.add(m.projectId);
    }
    hiddenCount = hidden.size;
    if (hidden.size) {
      const keep = <T extends { projectId?: string | null }>(rows: T[] | undefined) => rows?.filter((r) => !r.projectId || !hidden.has(r.projectId));
      changes.projects = changes.projects?.filter((p) => !hidden.has(p.id));
      changes.sections = keep(changes.sections);
      changes.tasks = keep(changes.tasks);
      changes.comments = keep(changes.comments);
      changes.members = keep(changes.members);
    }
  }
  const settings = changes.settings?.[0]?.data ?? {};
  const projects = new Map((changes.projects ?? []).map((p) => [p.id, p]));
  const tasks = new Map((changes.tasks ?? []).map((t) => [t.id, t]));
  const inbox = [...projects.values()].find((p) => p.isInbox && p.ownerId === userId);
  return {
    userId,
    settings,
    today: todayIn(settings.timezone),
    projects,
    sections: new Map((changes.sections ?? []).map((s) => [s.id, s])),
    tasks,
    labels: changes.labels ?? [],
    filters: changes.filters ?? [],
    comments: changes.comments ?? [],
    members: changes.members ?? [],
    users: new Map((changes.users ?? []).map((u) => [u.id, u])),
    children: childrenIndex(tasks.values()),
    inboxId: inbox?.id ?? '',
    readOnly,
    restricted: readOnly.size > 0 || hiddenCount > 0,
  };
}

/** The projects an op touches, as far as the loaded world can tell. */
function opProjects(w: World, op: Op): (string | null | undefined)[] {
  const f = ((op as { fields?: Record<string, unknown> }).fields ?? {}) as Record<string, string | null | undefined>;
  const taskProject = (id: string | null | undefined) => (id ? w.tasks.get(id)?.projectId : undefined);
  switch (op.table) {
    case 'projects': return [op.id];
    case 'sections': return [f.projectId, w.sections.get(op.id)?.projectId];
    case 'tasks': return [f.projectId, taskProject(op.id), taskProject(f.parentId)];
    case 'comments': {
      const c = w.comments.find((x) => x.id === op.id);
      return [f.projectId, taskProject(f.taskId), c?.projectId, taskProject(c?.taskId)];
    }
    case 'reminders': return [taskProject(f.taskId)];
    case 'members': return [op.id.split(':')[0]];
    default: return [];
  }
}

/** Apply ops for whoever loaded `w`, refusing changes to projects that are read only for them. */
async function runIn(env: Env, ctx: Waiter, w: World, ops: Op[], opts: { bulk?: boolean } = {}): Promise<void> {
  for (const op of ops) {
    for (const id of opProjects(w, op)) {
      if (id && w.readOnly.has(id)) {
        bad(`"${w.projects.get(id)?.name ?? 'That project'}" is read-only for AI assistants; its owner can change that in the project's settings`, 403);
      }
    }
  }
  await run(env, ctx, w.userId, ops, opts);
}

/** Apply ops on the user's behalf; a refused op is an error for the caller. */
export async function run(env: Env, ctx: Waiter, userId: string, ops: Op[], opts: { bulk?: boolean } = {}): Promise<void> {
  if (!ops.length) return;
  for (let i = 0; i < ops.length; i += 500) {
    // All or nothing per call, so a refused op doesn't leave half of a request (or orphaned subtasks) behind.
    const result = await applyOps(env, userId, ops.slice(i, i + 500).map((op, n) => ({ mid: n + 1, op })), { atomic: true });
    if (result.rejected.length) bad(result.rejected[0]!.error, 422);
    if (opts.bulk) {
      // An import is not the user typing: no link-title fetches, no webhooks.
      result.textChanged = [];
      result.activity = [];
    }
    await afterWrite(env, ctx, userId, result);
  }
}

// ---- looking things up -----------------------------------------------------

function byNameOrId<T extends { id: string; name: string }>(items: Iterable<T>, ref: string, what: string): T {
  const list = [...items];
  const exact = list.find((x) => x.id === ref);
  if (exact) return exact;
  const want = ref.trim().replace(/^[#/@]/, '').toLowerCase();
  const named = list.filter((x) => x.name.trim().toLowerCase() === want);
  if (named.length === 1) return named[0]!;
  if (named.length > 1) bad(`More than one ${what} is called "${ref}"; use its id`, 409);
  const partial = list.filter((x) => x.name.toLowerCase().includes(want));
  if (partial.length === 1) return partial[0]!;
  bad(`No ${what} called "${ref}"`, 404);
}

export function findProject(w: World, ref: string | null | undefined): Project {
  if (!ref || ref.toLowerCase() === 'inbox') {
    const inbox = w.projects.get(w.inboxId);
    if (!inbox) bad('The inbox is missing', 500);
    return inbox;
  }
  return byNameOrId(w.projects.values(), ref, 'project');
}

export function findSection(w: World, projectId: string, ref: string): Section {
  return byNameOrId([...w.sections.values()].filter((s) => s.projectId === projectId), ref, 'section');
}

export function findTask(w: World, id: string): Task {
  const t = w.tasks.get(id);
  if (!t) bad(`No task with id "${id}"`, 404);
  return t;
}

function findUser(w: World, projectId: string, ref: string): string {
  if (ref === 'me') return w.userId;
  const ids = new Set(w.members.filter((m) => m.projectId === projectId).map((m) => m.userId));
  const users = [...w.users.values()].filter((u) => ids.has(u.id));
  return byNameOrId(users, ref, 'project member').id;
}

function siblings(w: World, projectId: string, sectionId: string | null, parentId: string | null): Task[] {
  return [...w.tasks.values()].filter(
    (t) => t.projectId === projectId && (t.sectionId ?? null) === sectionId && (t.parentId ?? null) === parentId,
  );
}

export function filterContext(w: World): FilterContext {
  const memberCount = new Map<string, number>();
  for (const m of w.members) memberCount.set(m.projectId, (memberCount.get(m.projectId) ?? 0) + 1);
  return {
    today: w.today,
    me: w.userId,
    projectName: (id) => w.projects.get(id)?.name,
    sectionName: (id) => w.sections.get(id)?.name,
    userName: (id) => w.users.get(id)?.name,
    isShared: (id) => (memberCount.get(id) ?? 0) > 1,
    dateOf: (ms) => todayIn(w.settings.timezone, ms),
  };
}

// ---- reading ---------------------------------------------------------------

export interface TaskView {
  id: string;
  title: string;
  description?: string;
  project: string;
  projectId: string;
  section?: string;
  parentId?: string;
  priority: number;
  labels?: string[];
  due?: string;
  dueLabel?: string;
  recurring?: string;
  deadline?: string;
  durationMin?: number;
  assignee?: string;
  completed?: boolean;
  subtasks?: TaskView[];
  subtaskCount?: number;
  comments?: number;
}

export function viewTask(w: World, t: Task, nested = false): TaskView {
  const kids = w.children.get(t.id) ?? [];
  const v: TaskView = {
    id: t.id,
    title: t.title,
    project: w.projects.get(t.projectId)?.name ?? '',
    projectId: t.projectId,
    priority: t.priority,
  };
  if (t.description) v.description = t.description;
  if (t.sectionId) v.section = w.sections.get(t.sectionId)?.name;
  if (t.parentId) v.parentId = t.parentId;
  if (t.labels.length) v.labels = t.labels;
  if (t.dueDate) {
    v.due = t.dueTime ? `${t.dueDate}T${t.dueTime}` : t.dueDate;
    v.dueLabel = formatDue(t.dueDate, w.today, t.dueTime);
  }
  if (t.recurrence) v.recurring = t.recurrence.text;
  if (t.deadline) v.deadline = t.deadline;
  if (t.durationMin) v.durationMin = t.durationMin;
  if (t.assigneeId) v.assignee = w.users.get(t.assigneeId)?.name;
  if (t.completedAt) v.completed = true;
  const comments = w.comments.filter((c) => c.taskId === t.id).length;
  if (comments) v.comments = comments;
  if (nested) {
    if (kids.length) v.subtasks = kids.map((k) => viewTask(w, k, true));
  } else if (kids.length) {
    v.subtaskCount = kids.length;
  }
  return v;
}

export interface ListOptions {
  project?: string;
  section?: string;
  label?: string;
  /** A filter query, e.g. "today | overdue". */
  filter?: string;
  search?: string;
  parentId?: string;
  includeCompleted?: boolean;
  limit?: number;
}

export function listTasks(w: World, o: ListOptions): Task[] {
  let out = [...w.tasks.values()];
  if (!o.includeCompleted) out = out.filter((t) => !t.completedAt);
  if (o.project) {
    const p = findProject(w, o.project);
    out = out.filter((t) => t.projectId === p.id);
    if (o.section) {
      const s = findSection(w, p.id, o.section);
      out = out.filter((t) => t.sectionId === s.id);
    }
  } else {
    // Archived projects stay out of cross-project listings.
    out = out.filter((t) => !w.projects.get(t.projectId)?.archivedAt);
  }
  if (o.parentId) out = out.filter((t) => t.parentId === o.parentId);
  if (o.label) {
    const want = o.label.replace(/^@/, '').toLowerCase();
    out = out.filter((t) => t.labels.some((l) => l.toLowerCase() === want));
  }
  if (o.search) {
    const q = o.search.toLowerCase();
    out = out.filter((t) => plainText(t.title).toLowerCase().includes(q) || t.description.toLowerCase().includes(q));
  }
  if (o.filter) {
    const groups = parseFilter(o.filter);
    const ctx = filterContext(w);
    out = out.filter((t) => groups.some((g) => g.test(t, ctx)));
    out.sort((a, b) => (a.dueDate ?? '9') < (b.dueDate ?? '9') ? -1 : (a.dueDate ?? '9') > (b.dueDate ?? '9') ? 1 : a.priority - b.priority);
  } else {
    out.sort(bySortOrder);
  }
  return out.slice(0, o.limit ?? 500);
}

export interface ProjectTree {
  id: string;
  name: string;
  description?: string;
  view: string;
  shared: boolean;
  tasks: TaskView[];
  sections: { id: string; name: string; tasks: TaskView[] }[];
}

export function projectTree(w: World, ref: string, includeCompleted = false): ProjectTree {
  const p = findProject(w, ref);
  const top = [...w.tasks.values()]
    .filter((t) => t.projectId === p.id && !t.parentId && (includeCompleted || !t.completedAt))
    .sort(bySortOrder);
  // The children index holds completed subtasks too; leave them out unless asked.
  const view = (t: Task): TaskView => {
    const v = viewTask(w, t, true);
    const strip = (x: TaskView) => {
      if (x.subtasks && !includeCompleted) x.subtasks = x.subtasks.filter((s) => !s.completed);
      x.subtasks?.forEach(strip);
      if (x.subtasks && !x.subtasks.length) delete x.subtasks;
    };
    strip(v);
    return v;
  };
  const tree: ProjectTree = {
    id: p.id,
    name: p.name,
    view: p.view,
    shared: w.members.filter((m) => m.projectId === p.id).length > 1,
    tasks: top.filter((t) => !t.sectionId).map(view),
    sections: [...w.sections.values()]
      .filter((s) => s.projectId === p.id)
      .sort(bySortOrder)
      .map((s) => ({ id: s.id, name: s.name, tasks: top.filter((t) => t.sectionId === s.id).map(view) })),
  };
  if (p.description) tree.description = p.description;
  return tree;
}

export function listProjects(w: World): Record<string, unknown>[] {
  const order = new Map(w.members.filter((m) => m.userId === w.userId).map((m) => [m.projectId, m]));
  return [...w.projects.values()]
    .sort((a, b) => (order.get(a.id)?.sortOrder ?? 0) - (order.get(b.id)?.sortOrder ?? 0))
    .map((p) => ({
      id: p.id,
      name: p.name,
      ...(p.isInbox ? { inbox: true } : {}),
      ...(p.archivedAt ? { archived: true } : {}),
      ...(order.get(p.id)?.favorite ? { favorite: true } : {}),
      view: p.view,
      openTasks: [...w.tasks.values()].filter((t) => t.projectId === p.id && !t.completedAt).length,
      sections: [...w.sections.values()].filter((s) => s.projectId === p.id).sort(bySortOrder).map((s) => s.name),
      members: w.members.filter((m) => m.projectId === p.id).map((m) => w.users.get(m.userId)?.name ?? m.userId),
    }));
}

// ---- writing ---------------------------------------------------------------

export interface TaskInput {
  /** The task text. With `quick` it may carry Quick Add markers (#project, @label, p1, dates). */
  title: string;
  quick?: boolean;
  description?: string;
  project?: string;
  section?: string;
  parentId?: string;
  labels?: string[];
  priority?: number;
  /** A date phrase ("tomorrow 5pm", "every monday", "2026-12-24"); empty string or null clears it. */
  due?: string | null;
  deadline?: string | null;
  durationMin?: number | null;
  assignee?: string | null;
  subtasks?: (TaskInput | string)[];
}

interface DueFields {
  dueDate: string | null;
  dueTime: string | null;
  recurrence: Recurrence | null;
}

function parseDue(w: World, due: string | null | undefined): DueFields | undefined {
  if (due === undefined) return undefined;
  if (due === null || !due.trim()) return { dueDate: null, dueTime: null, recurrence: null };
  const iso = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}))?/.exec(due.trim());
  if (iso && iso[0].length === due.trim().length) return { dueDate: iso[1]!, dueTime: iso[2] ?? null, recurrence: null };
  const m = parseDate(due, w.today);
  if (!m || !m.date) bad(`"${due}" does not read as a date`, 422);
  return { dueDate: m.date, dueTime: m.time, recurrence: m.recurrence };
}

function parseDay(w: World, text: string | null | undefined): string | null | undefined {
  if (text === undefined) return undefined;
  if (text === null || !text.trim()) return null;
  const m = parseDate(text, w.today);
  if (!m?.date) bad(`"${text}" does not read as a date`, 422);
  return m.date;
}

function buildTaskOps(
  w: World,
  input: TaskInput | string,
  place: { projectId: string; sectionId: string | null; parentId: string | null; sortOrder: number },
  out: Op[],
  created: string[],
): void {
  const inp: TaskInput = typeof input === 'string' ? { title: input } : input;
  if (typeof inp.title !== 'string' || !inp.title.trim()) bad('A task needs a title', 422);
  const id = newId();
  const fields: Record<string, unknown> = { ...place, title: inp.title.trim() };
  const reminders: Op[] = [];

  if (inp.quick) {
    const q = parseQuickAdd(inp.title, {
      today: w.today,
      projects: [...w.projects.values()].filter((p) => !p.archivedAt),
      sections: [...w.sections.values()],
      users: [...w.users.values()],
      defaultProjectId: place.projectId,
    });
    fields.title = q.title || inp.title.trim();
    if (q.projectId && !place.parentId) {
      fields.projectId = q.projectId;
      fields.sectionId = null;
    }
    if (q.sectionId && !place.parentId) fields.sectionId = q.sectionId;
    if (q.labels.length) fields.labels = q.labels;
    if (q.priority) fields.priority = q.priority;
    if (q.dueDate) Object.assign(fields, { dueDate: q.dueDate, dueTime: q.dueTime, recurrence: q.recurrence });
    if (q.deadline) fields.deadline = q.deadline;
    if (q.durationMin) fields.durationMin = q.durationMin;
    if (q.assigneeId) fields.assigneeId = q.assigneeId;
    if (fields.projectId !== place.projectId || fields.sectionId !== place.sectionId) {
      fields.sortOrder = orderAfter(siblings(w, fields.projectId as string, fields.sectionId as string | null, null));
    }
    for (const r of q.reminders) {
      reminders.push({ op: 'put', table: 'reminders', id: newId(), fields: { taskId: id, ...r } });
    }
  }
  if (inp.description !== undefined) fields.description = inp.description;
  if (inp.labels) fields.labels = inp.labels.map((l) => l.replace(/^@/, ''));
  if (inp.priority !== undefined) fields.priority = inp.priority;
  const due = parseDue(w, inp.due);
  if (due) Object.assign(fields, due);
  const deadline = parseDay(w, inp.deadline);
  if (deadline !== undefined) fields.deadline = deadline;
  if (inp.durationMin !== undefined) fields.durationMin = inp.durationMin;
  if (inp.assignee) fields.assigneeId = findUser(w, fields.projectId as string, inp.assignee);

  // Reminder ops reference the task, so the task has to come first.
  out.push({ op: 'put', table: 'tasks', id, fields }, ...reminders);
  created.push(id);
  // Subtasks go one level deep: a subtask's own subtasks follow it as its siblings.
  const subs: (TaskInput | string)[] = [];
  const flatten = (list: (TaskInput | string)[]) => {
    for (const sub of list) {
      if (typeof sub === 'string') subs.push(sub);
      else {
        subs.push({ ...sub, subtasks: undefined });
        flatten(sub.subtasks ?? []);
      }
    }
  };
  flatten(inp.subtasks ?? []);
  subs.forEach((sub, i) =>
    buildTaskOps(
      w,
      sub,
      { projectId: fields.projectId as string, sectionId: fields.sectionId as string | null, parentId: id, sortOrder: i + 1 },
      out,
      created,
    ),
  );
}

/** Add one or more tasks (each with optional subtasks). Returns the ids of the top-level tasks. */
export async function addTasks(env: Env, ctx: Waiter, w: World, inputs: (TaskInput | string)[]): Promise<string[]> {
  const ops: Op[] = [];
  const top: string[] = [];
  const next = new Map<string, number>();
  for (const raw of inputs) {
    const inp: TaskInput = typeof raw === 'string' ? { title: raw } : raw;
    let projectId: string;
    let sectionId: string | null = null;
    let parentId: string | null = null;
    if (inp.parentId) {
      const parent = findTask(w, inp.parentId);
      projectId = parent.projectId;
      sectionId = parent.sectionId;
      parentId = parent.id;
    } else {
      const p = findProject(w, inp.project);
      projectId = p.id;
      if (inp.section) sectionId = findSection(w, p.id, inp.section).id;
    }
    const key = `${projectId}|${sectionId}|${parentId}`;
    const order = next.get(key) ?? orderAfter(siblings(w, projectId, sectionId, parentId));
    next.set(key, order + 1);
    const created: string[] = [];
    buildTaskOps(w, inp, { projectId, sectionId, parentId, sortOrder: order }, ops, created);
    top.push(created[0]!);
  }
  await runIn(env, ctx, w, ops);
  return top;
}

export interface TaskPatch {
  title?: string;
  description?: string;
  labels?: string[];
  priority?: number;
  due?: string | null;
  deadline?: string | null;
  durationMin?: number | null;
  assignee?: string | null;
}

export async function updateTask(env: Env, ctx: Waiter, w: World, id: string, patch: TaskPatch): Promise<void> {
  const t = findTask(w, id);
  const fields: Record<string, unknown> = {};
  if (patch.title !== undefined) fields.title = patch.title;
  if (patch.description !== undefined) fields.description = patch.description;
  if (patch.labels !== undefined) fields.labels = patch.labels.map((l) => l.replace(/^@/, ''));
  if (patch.priority !== undefined) fields.priority = patch.priority;
  const due = parseDue(w, patch.due);
  if (due) Object.assign(fields, due);
  const deadline = parseDay(w, patch.deadline);
  if (deadline !== undefined) fields.deadline = deadline;
  if (patch.durationMin !== undefined) fields.durationMin = patch.durationMin;
  if (patch.assignee !== undefined) fields.assigneeId = patch.assignee ? findUser(w, t.projectId, patch.assignee) : null;
  if (!Object.keys(fields).length) return;
  await runIn(env, ctx, w, [{ op: 'put', table: 'tasks', id, fields }]);
}

export async function completeTasks(env: Env, ctx: Waiter, w: World, ids: string[]): Promise<void> {
  const now = Date.now();
  await runIn(env, ctx, w, ids.map((id) => ({ op: 'complete', table: 'tasks', id: findTask(w, id).id, at: now, today: w.today })));
}

export async function uncompleteTask(env: Env, ctx: Waiter, w: World, id: string): Promise<void> {
  await runIn(env, ctx, w, [{ op: 'put', table: 'tasks', id: findTask(w, id).id, fields: { completedAt: null } }]);
}

export async function deleteTasks(env: Env, ctx: Waiter, w: World, ids: string[]): Promise<void> {
  await runIn(env, ctx, w, ids.map((id) => ({ op: 'del', table: 'tasks', id: findTask(w, id).id })));
}

export interface Destination {
  project?: string;
  section?: string | null;
  /** Make the task a subtask of this task. Empty string or null makes it top-level. */
  parentId?: string | null;
}

function resolveDestination(w: World, t: Task, d: Destination): { projectId: string; sectionId: string | null; parentId: string | null } {
  if (d.parentId) {
    const parent = findTask(w, d.parentId);
    return { projectId: parent.projectId, sectionId: parent.sectionId, parentId: parent.id };
  }
  const project = d.project ? findProject(w, d.project) : w.projects.get(t.projectId)!;
  let sectionId: string | null = project.id === t.projectId && d.section === undefined ? t.sectionId : null;
  if (d.section) sectionId = findSection(w, project.id, d.section).id;
  return { projectId: project.id, sectionId, parentId: null };
}

export async function moveTask(env: Env, ctx: Waiter, w: World, id: string, d: Destination): Promise<void> {
  const t = findTask(w, id);
  const dest = resolveDestination(w, t, d);
  const sortOrder = orderAfter(siblings(w, dest.projectId, dest.sectionId, dest.parentId));
  await runIn(env, ctx, w, [{ op: 'put', table: 'tasks', id, fields: { ...dest, sortOrder } }]);
}

/**
 * Deep-copy a task and its subtasks, by default next to the original, or to
 * another project/section. With subtasksOnly the subtasks land at the
 * destination as top-level tasks and the parent is left out.
 */
export async function duplicateTask(
  env: Env,
  ctx: Waiter,
  w: World,
  id: string,
  d: Destination & { subtasksOnly?: boolean },
): Promise<string[]> {
  const t = findTask(w, id);
  const same = !d.project && !d.section && !d.parentId;
  const dest = same
    ? { projectId: t.projectId, sectionId: t.sectionId, parentId: d.subtasksOnly ? null : t.parentId }
    : resolveDestination(w, t, d);
  const sortOrder = orderAfter(siblings(w, dest.projectId, dest.sectionId, dest.parentId));
  // Include completed subtasks in the copy; they come out uncompleted.
  const ops = duplicateOps(t, w.children, { ...dest, sortOrder }, { subtasksOnly: d.subtasksOnly, now: Date.now(), userId: w.userId });
  if (!ops.length) bad('That task has no subtasks to copy', 422);
  await runIn(env, ctx, w, ops);
  return ops.filter((o) => o.fields.parentId === dest.parentId).map((o) => o.id);
}

export async function addProject(
  env: Env,
  ctx: Waiter,
  w: World,
  input: { name: string; color?: string; view?: string; description?: string; sections?: string[] },
): Promise<string> {
  const id = newId();
  const ops: Op[] = [
    { op: 'put', table: 'projects', id, fields: { name: input.name, color: input.color, view: input.view, description: input.description } },
  ];
  (input.sections ?? []).forEach((name, i) =>
    ops.push({ op: 'put', table: 'sections', id: newId(), fields: { projectId: id, name, sortOrder: i + 1 } }),
  );
  await runIn(env, ctx, w, ops);
  return id;
}

export async function updateProject(
  env: Env,
  ctx: Waiter,
  w: World,
  ref: string,
  patch: { name?: string; color?: string; view?: string; description?: string; archived?: boolean; favorite?: boolean },
): Promise<void> {
  const p = findProject(w, ref);
  const fields: Record<string, unknown> = {};
  for (const k of ['name', 'color', 'view', 'description'] as const) if (patch[k] !== undefined) fields[k] = patch[k];
  if (patch.archived !== undefined) fields.archivedAt = patch.archived ? Date.now() : null;
  const ops: Op[] = [];
  if (Object.keys(fields).length) ops.push({ op: 'put', table: 'projects', id: p.id, fields });
  if (patch.favorite !== undefined) {
    ops.push({ op: 'put', table: 'members', id: memberId(p.id, w.userId), fields: { favorite: patch.favorite } });
  }
  await runIn(env, ctx, w, ops);
}

export async function deleteProject(env: Env, ctx: Waiter, w: World, ref: string): Promise<void> {
  await runIn(env, ctx, w, [{ op: 'del', table: 'projects', id: findProject(w, ref).id }]);
}

export async function addSection(env: Env, ctx: Waiter, w: World, project: string, name: string): Promise<string> {
  const p = findProject(w, project);
  const id = newId();
  const sortOrder = orderAfter([...w.sections.values()].filter((s) => s.projectId === p.id));
  await runIn(env, ctx, w, [{ op: 'put', table: 'sections', id, fields: { projectId: p.id, name, sortOrder } }]);
  return id;
}

export async function updateSection(env: Env, ctx: Waiter, w: World, project: string, ref: string, name: string): Promise<void> {
  const s = findSection(w, findProject(w, project).id, ref);
  await runIn(env, ctx, w, [{ op: 'put', table: 'sections', id: s.id, fields: { name } }]);
}

export async function deleteSection(env: Env, ctx: Waiter, w: World, project: string, ref: string): Promise<void> {
  const s = findSection(w, findProject(w, project).id, ref);
  await runIn(env, ctx, w, [{ op: 'del', table: 'sections', id: s.id }]);
}

export async function addComment(env: Env, ctx: Waiter, w: World, target: { taskId?: string; project?: string }, content: string): Promise<string> {
  const id = newId();
  const fields: Record<string, unknown> = { content };
  if (target.taskId) fields.taskId = findTask(w, target.taskId).id;
  else fields.projectId = findProject(w, target.project).id;
  await runIn(env, ctx, w, [{ op: 'put', table: 'comments', id, fields }]);
  return id;
}

export async function saveLabel(env: Env, ctx: Waiter, w: World, input: { name: string; newName?: string; color?: string; favorite?: boolean }): Promise<string> {
  const want = input.name.replace(/^@/, '').toLowerCase();
  const existing = w.labels.find((l) => l.name.toLowerCase() === want);
  const id = existing?.id ?? newId();
  const fields: Record<string, unknown> = {};
  if (!existing) fields.name = input.name.replace(/^@/, '');
  if (input.newName) {
    labelRewriteAllowed(w);
    fields.name = input.newName.replace(/^@/, '');
  }
  if (input.color !== undefined) fields.color = input.color;
  if (input.favorite !== undefined) fields.favorite = input.favorite;
  if (!existing) fields.sortOrder = orderAfter(w.labels);
  await runIn(env, ctx, w, [{ op: 'put', table: 'labels', id, fields }]);
  return id;
}

/**
 * Renaming or deleting a label rewrites it on tasks in every project, including
 * ones an assistant may only read or may not see; so then it is not allowed.
 */
function labelRewriteAllowed(w: World): void {
  if (w.restricted) bad('Renaming or deleting a label changes tasks in every project, and some projects are read-only or hidden for AI assistants', 403);
}

export async function deleteLabel(env: Env, ctx: Waiter, w: World, name: string): Promise<void> {
  const want = name.replace(/^@/, '').toLowerCase();
  const l = w.labels.find((x) => x.name.toLowerCase() === want);
  if (!l) bad(`No label called "${name}"`, 404);
  labelRewriteAllowed(w);
  await runIn(env, ctx, w, [{ op: 'del', table: 'labels', id: l.id }]);
}

/** Label names in use: the user's own label rows plus any that only appear on tasks. */
export function allLabels(w: World): { name: string; color?: string; tasks: number }[] {
  const counts = new Map<string, number>();
  for (const t of w.tasks.values()) {
    if (!t.completedAt) for (const l of t.labels) counts.set(l, (counts.get(l) ?? 0) + 1);
  }
  const out = w.labels.map((l) => ({ name: l.name, color: l.color, tasks: counts.get(l.name) ?? 0 }));
  for (const [name, tasks] of counts) if (!w.labels.some((l) => l.name === name)) out.push({ name, color: undefined as any, tasks });
  return out;
}

export { descendants };
