// The synced data model. Rows travel over the wire and sit in the database
// with exactly these field names; TABLES below is the single description of
// their columns that the server, the web client and the docs all work from.

export type ColType = 'text' | 'int' | 'real' | 'bool' | 'json';

export interface TableSpec {
  /** Columns besides the common ones (id, seq, updatedAt, deletedAt). */
  cols: Record<string, ColType>;
  /** Columns a client may never set through a put op. */
  serverOnly?: string[];
}

export const TABLES = {
  projects: {
    cols: {
      name: 'text',
      color: 'text',
      description: 'text',
      view: 'text',
      isInbox: 'bool',
      ownerId: 'text',
      archivedAt: 'int',
      createdAt: 'int',
    },
    serverOnly: ['isInbox', 'ownerId'],
  },
  members: {
    cols: {
      projectId: 'text',
      userId: 'text',
      role: 'text',
      sortOrder: 'real',
      favorite: 'bool',
      showCompleted: 'bool',
      joinedAt: 'int',
    },
    serverOnly: ['projectId', 'userId', 'role', 'joinedAt'],
  },
  sections: {
    cols: {
      projectId: 'text',
      name: 'text',
      sortOrder: 'real',
      collapsed: 'bool',
      createdAt: 'int',
    },
  },
  tasks: {
    cols: {
      projectId: 'text',
      sectionId: 'text',
      parentId: 'text',
      title: 'text',
      description: 'text',
      priority: 'int',
      labels: 'json',
      dueDate: 'text',
      dueTime: 'text',
      recurrence: 'json',
      deadline: 'text',
      durationMin: 'int',
      assigneeId: 'text',
      sortOrder: 'real',
      collapsed: 'bool',
      completedAt: 'int',
      completedBy: 'text',
      createdBy: 'text',
      createdAt: 'int',
    },
    serverOnly: ['createdBy'],
  },
  labels: {
    cols: { userId: 'text', name: 'text', color: 'text', sortOrder: 'real', favorite: 'bool' },
    serverOnly: ['userId'],
  },
  filters: {
    cols: {
      userId: 'text',
      name: 'text',
      query: 'text',
      color: 'text',
      sortOrder: 'real',
      favorite: 'bool',
    },
    serverOnly: ['userId'],
  },
  comments: {
    cols: {
      projectId: 'text',
      taskId: 'text',
      userId: 'text',
      content: 'text',
      attachment: 'json',
      createdAt: 'int',
    },
    serverOnly: ['userId'],
  },
  reminders: {
    cols: {
      taskId: 'text',
      userId: 'text',
      kind: 'text',
      at: 'text',
      minutesBefore: 'int',
      fireAt: 'int',
      firedAt: 'int',
    },
    serverOnly: ['userId', 'fireAt', 'firedAt'],
  },
  users: {
    cols: { name: 'text', isAdmin: 'bool', createdAt: 'int' },
    serverOnly: ['isAdmin', 'createdAt'],
  },
  settings: {
    cols: { userId: 'text', data: 'json' },
    serverOnly: ['userId'],
  },
} as const satisfies Record<string, TableSpec>;

export type TableName = keyof typeof TABLES;
export const TABLE_NAMES = Object.keys(TABLES) as TableName[];

export interface Row {
  id: string;
  /** Server change counter; rows with a higher seq are newer. */
  seq?: number;
  updatedAt?: number;
  deletedAt?: number | null;
}

export type ProjectView = 'list' | 'board' | 'calendar';

export interface Project extends Row {
  name: string;
  color: string;
  description: string;
  view: ProjectView;
  isInbox: boolean;
  ownerId: string;
  archivedAt: number | null;
  createdAt: number;
}

export interface Member extends Row {
  projectId: string;
  userId: string;
  role: 'owner' | 'member';
  sortOrder: number;
  favorite: boolean;
  showCompleted: boolean;
  joinedAt: number;
}

export interface Section extends Row {
  projectId: string;
  name: string;
  sortOrder: number;
  collapsed: boolean;
  createdAt: number;
}

export interface Recurrence {
  freq: 'day' | 'week' | 'month' | 'year';
  interval: number;
  /** 0 = Monday … 6 = Sunday. Only with freq 'week'. */
  weekdays?: number[];
  /** 1–31, or -1 for the last day of the month. With freq 'month' or 'year'. */
  monthDay?: number;
  /** 1–12. Only with freq 'year'. */
  month?: number;
  /** "every!": count from the completion date instead of the due date. */
  fromCompletion?: boolean;
  /** Last date the task may recur on (YYYY-MM-DD). */
  until?: string;
  /** What the user typed, shown back to them. */
  text: string;
}

export interface Task extends Row {
  projectId: string;
  sectionId: string | null;
  parentId: string | null;
  title: string;
  description: string;
  /** 1 is the highest priority (p1); 4 is the default. */
  priority: 1 | 2 | 3 | 4;
  labels: string[];
  /** Local calendar date, YYYY-MM-DD. */
  dueDate: string | null;
  /** Local wall-clock time, HH:MM. */
  dueTime: string | null;
  recurrence: Recurrence | null;
  deadline: string | null;
  durationMin: number | null;
  assigneeId: string | null;
  sortOrder: number;
  collapsed: boolean;
  completedAt: number | null;
  completedBy: string | null;
  createdBy: string;
  createdAt: number;
}

export interface Label extends Row {
  userId: string;
  name: string;
  color: string;
  sortOrder: number;
  favorite: boolean;
}

export interface Filter extends Row {
  userId: string;
  name: string;
  query: string;
  color: string;
  sortOrder: number;
  favorite: boolean;
}

export interface Attachment {
  key: string;
  name: string;
  size: number;
  mime: string;
}

export interface Comment extends Row {
  projectId: string;
  taskId: string | null;
  userId: string;
  content: string;
  attachment: Attachment | null;
  createdAt: number;
}

export interface Reminder extends Row {
  taskId: string;
  userId: string;
  /** 'at': fires at the local date-time in `at`. 'before': minutesBefore the due time. */
  kind: 'at' | 'before';
  /** YYYY-MM-DDTHH:MM, local wall-clock. */
  at: string | null;
  minutesBefore: number | null;
  fireAt: number | null;
  firedAt: number | null;
}

export interface User extends Row {
  name: string;
  isAdmin: boolean;
  createdAt: number;
}

export interface SettingsData {
  timezone?: string;
  /** 0 = Monday … 6 = Sunday. */
  weekStart?: number;
  /** Fetch page titles for pasted links. Default true. */
  unfurl?: boolean;
  /** Minutes before a timed task to remind automatically; null turns it off. Default 0. */
  autoReminder?: number | null;
  theme?: 'system' | 'dark' | 'light';
  /** Where the app opens: 'today', 'inbox', 'upcoming' or a project id. */
  home?: string;
}

export interface Settings extends Row {
  userId: string;
  data: SettingsData;
}

export interface RowTypes {
  projects: Project;
  members: Member;
  sections: Section;
  tasks: Task;
  labels: Label;
  filters: Filter;
  comments: Comment;
  reminders: Reminder;
  users: User;
  settings: Settings;
}

// ---- sync protocol -------------------------------------------------------

/** Create a row or change some of its fields. */
export interface PutOp {
  op: 'put';
  table: TableName;
  id: string;
  fields: Record<string, unknown>;
}
/** Delete a row. Deleting a task, section or project deletes what it contains. */
export interface DelOp {
  op: 'del';
  table: TableName;
  id: string;
}
/** Bring back a deleted task (and the subtasks deleted with it). */
export interface RestoreOp {
  op: 'restore';
  table: 'tasks';
  id: string;
}
/**
 * Complete a task. A recurring task moves to its next date instead and stays
 * open; `today` is the completing user's local date, which decides that date.
 */
export interface CompleteOp {
  op: 'complete';
  table: 'tasks';
  id: string;
  at: number;
  today: string;
}
export type Op = PutOp | DelOp | RestoreOp | CompleteOp;

export interface SyncRequest {
  /** Stable id of this client install; pairs with mutation ids for idempotency. */
  clientId: string;
  /** Highest seq this client has seen. 0 asks for everything. */
  since: number;
  /** Ops in order, each with a per-client increasing mutation id. */
  ops: { mid: number; op: Op }[];
}

export type Changes = { [T in TableName]?: RowTypes[T][] };

export interface SyncResponse {
  seq: number;
  /** True when the client must drop its local copy and take `changes` as the whole state. */
  reset: boolean;
  changes: Changes;
  /** Highest mutation id the server has applied for this client. */
  lastMid: number;
  /** Ops that were refused, with the reason. They are not retried. */
  rejected: { mid: number; error: string }[];
}

export const PROJECT_COLORS = [
  'berry', 'red', 'orange', 'yellow', 'olive', 'green', 'teal', 'sky',
  'blue', 'grape', 'violet', 'pink', 'salmon', 'charcoal', 'grey', 'taupe',
] as const;

export function newId(): string {
  // 16 random bytes as base32-ish text; sortable ids are not needed because
  // order comes from sortOrder and createdAt.
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  let s = '';
  for (const x of b) s += x.toString(16).padStart(2, '0');
  return s;
}

export function memberId(projectId: string, userId: string): string {
  return `${projectId}:${userId}`;
}
