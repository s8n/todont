// A read-only view of the store for rendering: live rows only, sorted, with
// the indexes views need. One is built per store version and its lookups are
// computed on first use.

import {
  bottomTabs,
  bySortOrder,
  memberId,
  todayIn,
  type Comment,
  type Filter,
  type FilterContext,
  type Label,
  type Member,
  type Project,
  type Reminder,
  type Section,
  type SettingsData,
  type Task,
  type User,
} from '@todont/shared';
import type { Tables } from './store/apply';

function memo<T>(fn: () => T): () => T {
  let done = false;
  let v: T;
  return () => {
    if (!done) {
      v = fn();
      done = true;
    }
    return v;
  };
}

function group<T>(items: Iterable<T>, key: (t: T) => string | null | undefined): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const it of items) {
    const k = key(it);
    if (k == null) continue;
    let list = m.get(k);
    if (!list) m.set(k, (list = []));
    list.push(it);
  }
  return m;
}

export class Data {
  readonly settings: SettingsData;
  readonly today: string;
  constructor(
    private t: Tables,
    readonly me: string,
  ) {
    this.settings = t.settings.get(me)?.data ?? {};
    // Dates are the user's own, wherever the browser is.
    this.today = todayIn(undefined);
  }

  private liveTasks = memo(() => [...this.t.tasks.values()].filter((x) => !x.deletedAt));
  private myMembers = memo(() => new Map([...this.t.members.values()].filter((m) => m.userId === this.me && !m.deletedAt).map((m) => [m.projectId, m])));

  /** Projects in sidebar order, the inbox excluded. */
  projects = memo((): Project[] => {
    const mine = this.myMembers();
    return [...this.t.projects.values()]
      .filter((p) => !p.deletedAt && !p.isInbox && mine.has(p.id))
      .sort((a, b) => bySortOrder({ ...mine.get(a.id)!, id: a.id }, { ...mine.get(b.id)!, id: b.id }));
  });
  inbox = memo((): Project | undefined => [...this.t.projects.values()].find((p) => p.isInbox && p.ownerId === this.me && !p.deletedAt));

  project(id: string | null | undefined): Project | undefined {
    const p = id ? this.t.projects.get(id) : undefined;
    return p && !p.deletedAt ? p : undefined;
  }
  /** The phone bottom bar's tabs, Browse left out. */
  tabs = memo((): string[] => bottomTabs(this.settings.tabs, (id) => this.projects().some((p) => p.id === id && !p.archivedAt)));
  membership(projectId: string): Member | undefined {
    return this.myMembers().get(projectId);
  }
  members = memo(() => group([...this.t.members.values()].filter((m) => !m.deletedAt), (m) => m.projectId));
  isShared(projectId: string): boolean {
    return (this.members().get(projectId)?.length ?? 0) > 1;
  }
  user(id: string | null | undefined): User | undefined {
    return id ? this.t.users.get(id) : undefined;
  }
  users = memo(() => [...this.t.users.values()].filter((u) => !u.deletedAt).sort((a, b) => a.name.localeCompare(b.name)));

  private sectionsBy = memo(() => {
    const m = group([...this.t.sections.values()].filter((s) => !s.deletedAt), (s) => s.projectId);
    for (const list of m.values()) list.sort(bySortOrder);
    return m;
  });
  sections(projectId: string): Section[] {
    return this.sectionsBy().get(projectId) ?? [];
  }
  section(id: string | null | undefined): Section | undefined {
    const s = id ? this.t.sections.get(id) : undefined;
    return s && !s.deletedAt ? s : undefined;
  }
  allSections = memo(() => [...this.t.sections.values()].filter((s) => !s.deletedAt));

  task(id: string | null | undefined): Task | undefined {
    const x = id ? this.t.tasks.get(id) : undefined;
    return x && !x.deletedAt ? x : undefined;
  }
  /** Even if deleted, for undo. */
  rawTask(id: string): Task | undefined {
    return this.t.tasks.get(id);
  }
  tasks(): Task[] {
    return this.liveTasks();
  }
  /** Open tasks in projects that are not archived. */
  openTasks = memo(() => this.liveTasks().filter((x) => !x.completedAt && !this.t.projects.get(x.projectId)?.archivedAt));

  private byProject = memo(() => group(this.liveTasks(), (x) => x.projectId));
  projectTasks(projectId: string): Task[] {
    return this.byProject().get(projectId) ?? [];
  }
  private childrenBy = memo(() => {
    const m = group(this.liveTasks(), (x) => x.parentId);
    for (const list of m.values()) list.sort(bySortOrder);
    return m;
  });
  /** Index of every task's live subtasks, for copying and counting. */
  childrenIndex(): Map<string, Task[]> {
    return this.childrenBy();
  }
  children(taskId: string): Task[] {
    return this.childrenBy().get(taskId) ?? [];
  }
  /** Top-level tasks of a section (null: outside any section), sorted. */
  topLevel(projectId: string, sectionId: string | null): Task[] {
    return this.projectTasks(projectId)
      .filter((x) => !x.parentId && (x.sectionId ?? null) === sectionId)
      .sort(bySortOrder);
  }
  private openCounts = memo(() => {
    const m = new Map<string, number>();
    for (const x of this.liveTasks()) if (!x.completedAt) m.set(x.projectId, (m.get(x.projectId) ?? 0) + 1);
    return m;
  });
  openCount(projectId: string): number {
    return this.openCounts().get(projectId) ?? 0;
  }

  labels = memo((): Label[] => [...this.t.labels.values()].filter((l) => !l.deletedAt && l.userId === this.me).sort(bySortOrder));
  /** Every label name in use: the user's own plus ones that only appear on tasks. */
  labelNames = memo((): string[] => {
    const names = new Set(this.labels().map((l) => l.name));
    for (const x of this.openTasks()) for (const l of x.labels) names.add(l);
    return [...names];
  });
  labelColor(name: string): string {
    return this.labels().find((l) => l.name === name)?.color ?? 'charcoal';
  }
  filters = memo((): Filter[] => [...this.t.filters.values()].filter((f) => !f.deletedAt && f.userId === this.me).sort(bySortOrder));
  filter(id: string): Filter | undefined {
    const f = this.t.filters.get(id);
    return f && !f.deletedAt ? f : undefined;
  }

  private commentsBy = memo(() => {
    const live = [...this.t.comments.values()].filter((c) => !c.deletedAt).sort((a, b) => a.createdAt - b.createdAt);
    return { task: group(live, (c) => c.taskId), project: group(live.filter((c) => !c.taskId), (c) => c.projectId) };
  });
  taskComments(taskId: string): Comment[] {
    return this.commentsBy().task.get(taskId) ?? [];
  }
  projectComments(projectId: string): Comment[] {
    return this.commentsBy().project.get(projectId) ?? [];
  }
  private remindersBy = memo(() => group([...this.t.reminders.values()].filter((r) => !r.deletedAt && r.userId === this.me), (r) => r.taskId));
  reminders(taskId: string): Reminder[] {
    return this.remindersBy().get(taskId) ?? [];
  }

  filterContext = memo((): FilterContext => ({
    today: this.today,
    me: this.me,
    projectName: (id) => this.t.projects.get(id)?.name,
    sectionName: (id) => this.t.sections.get(id)?.name,
    userName: (id) => this.t.users.get(id)?.name,
    isShared: (id) => this.isShared(id),
    dateOf: (ms) => todayIn(undefined, ms),
  }));

  canAssign(projectId: string): User[] {
    return (this.members().get(projectId) ?? []).map((m) => this.t.users.get(m.userId)).filter((u): u is User => !!u);
  }
  memberRow(projectId: string, userId: string): Member | undefined {
    const m = this.t.members.get(memberId(projectId, userId));
    return m && !m.deletedAt ? m : undefined;
  }
}
