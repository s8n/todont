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
      showCompleted: 'bool',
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
      notifyAdded: 'bool',
      notifyCompleted: 'bool',
      mcpAccess: 'text',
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
      showCompleted: 'bool',
      hideChecks: 'bool',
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
    cols: { name: 'text', isAdmin: 'bool', createdAt: 'int', avatarAt: 'int' },
    serverOnly: ['isAdmin', 'createdAt', 'avatarAt'],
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
  /** Completed tasks are listed too. Like the layout, this is the same for every member. */
  showCompleted: boolean;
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
  /** Notify this member when a task is added to the project. */
  notifyAdded: boolean;
  /** Notify this member when any task in the project is completed. */
  notifyCompleted: boolean;
  /** What this member's AI assistants (MCP) may do here: read and write, read only, or nothing. */
  mcpAccess: 'rw' | 'ro' | 'none';
  joinedAt: number;
}

export interface Section extends Row {
  projectId: string;
  name: string;
  sortOrder: number;
  collapsed: boolean;
  /** Completed tasks in this section are listed too, even when the project hides them. Shared by every member. */
  showCompleted: boolean;
  /** Tasks in this section are listed without their checkbox in the project's list and board. Shared by every member. */
  hideChecks: boolean;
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
  /** When the account picture last changed; null if there is none. Fetch it from /api/users/<id>/avatar. */
  avatarAt: number | null;
}

export interface SettingsData {
  timezone?: string;
  /** 0 = Monday … 6 = Sunday. */
  weekStart?: number;
  /** Fetch page titles for pasted links. Default true. */
  unfurl?: boolean;
  /** Minutes before a timed task to remind automatically; null turns it off. Default 0. */
  autoReminder?: number | null;
  /** The web app's theme. */
  theme?: 'system' | 'dark' | 'light' | 'amoled';
  /** The Android app's theme, chosen separately from the web's. */
  themeAndroid?: 'system' | 'dark' | 'light' | 'amoled';
  /** Animate dialogs, menus and the completion strike-through. Default true. */
  animations?: boolean;
  /** Accent color name from ACCENTS. Default 'lamp'. */
  accent?: string;
  /** Which events to be notified about; a missing key means on. See NOTIFY_EVENTS. */
  notify?: Partial<Record<NotifyEvent, boolean>>;
  /** Where the app opens: 'today', 'inbox', 'upcoming' or a project id. */
  home?: string;
  /**
   * The bottom bar's tabs on phones, besides Browse, which is always there: 'inbox', 'today',
   * 'upcoming' or a project id, at most MAX_TABS. Missing means DEFAULT_TABS. See bottomTabs().
   */
  tabs?: string[];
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
/**
 * Bring back a deleted task (and the subtasks deleted with it), or a deleted
 * section (just the section; its tasks come back with their own restore ops,
 * sent after it, so they land in it again).
 */
export interface RestoreOp {
  op: 'restore';
  table: 'tasks' | 'sections';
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
  /**
   * The task's dueDate when the user completed it. If the task has moved on
   * since (another device already completed that occurrence of a recurring
   * task), the op does nothing. Leave out to complete whatever is current.
   */
  due?: string | null;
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

/** Account-level notification choices, in the order settings screens list them. */
export const NOTIFY_EVENTS = [
  ['comments', 'Comments for you', "On tasks you created, are assigned or have commented on, and on a project's own comments"],
  ['assigned', 'Tasks assigned to you', ''],
  ['completed', 'Tasks completed', 'Only tasks you created or are assigned'],
  ['uncompleted', 'Tasks reopened', 'Only tasks you created or are assigned'],
  ['projectArchived', 'Project archived', ''],
  ['memberAdded', 'Added to a project', 'You, or someone else joining a project you are in'],
  ['memberLeft', 'Someone left a project', ''],
  ['memberRemoved', 'Someone was removed from a project', ''],
] as const;
export type NotifyEvent = (typeof NOTIFY_EVENTS)[number][0];

/** Accent colors an account can choose: name and fill. */
export const ACCENTS: Record<string, string> = {
  lamp: '#f4c14f', orange: '#f0914a', red: '#f16b63', pink: '#ee7fb4', violet: '#c77dee', grape: '#a082f6',
  blue: '#6f9bf7', sky: '#5bb8e0', teal: '#4cc0b5', green: '#6cc070', olive: '#b3bb55', grey: '#b3b0be',
};

/**
 * The text color to use on a fill: the dark ink or white, whichever contrasts
 * more (WCAG 2 contrast ratio). Every accent in ACCENTS takes the dark ink at
 * 5:1 or better; white would be under 3.3:1 on all of them.
 */
export function onColor(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  const lin = (c: number) => { const v = c / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  const l = 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
  const INK = 0.0144; // luminance of #211e2b
  return (l + 0.05) / (INK + 0.05) >= 1.05 / (l + 0.05) ? '#211e2b' : '#ffffff';
}

export interface DarkPalette {
  bg: string;
  surface: string;
  raised: string;
  line: string;
  lineSoft: string;
  muted: string;
  p4: string;
}

/**
 * The dark (or black, for OLED) theme's surfaces, tinted with the accent's
 * hue: a vivid accent gives surfaces of about 20% saturation, a grey one
 * gives neutral grey. Lightness is fixed per role, so contrast is the same for
 * every accent (muted text on a raised surface is about 5:1). With grape
 * this is the original violet-slate palette.
 */
export function darkPalette(accentHex: string, black = false): DarkPalette {
  const n = parseInt(accentHex.slice(1), 16);
  const r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  let h = 0;
  if (d !== 0) h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h = (h * 60 + 360) % 360;
  const tint = Math.min(s, 1) * 0.2;
  const hsl = (sat: number, light: number) => {
    const c = (1 - Math.abs(2 * light - 1)) * sat, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = light - c / 2;
    const [r1, g1, b1] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
    return '#' + [r1, g1, b1].map((v) => Math.round((v + m) * 255).toString(16).padStart(2, '0')).join('');
  };
  const L = black
    ? { bg: 0, surface: 0.05, raised: 0.105, line: 0.17, lineSoft: 0.095 }
    : { bg: 0.12, surface: 0.158, raised: 0.198, line: 0.25, lineSoft: 0.19 };
  const t = black ? tint * 0.8 : tint;
  return {
    bg: hsl(t, L.bg), surface: hsl(t, L.surface), raised: hsl(t, L.raised), line: hsl(t, L.line), lineSoft: hsl(t, L.lineSoft),
    muted: hsl(tint * 0.7, 0.64), p4: hsl(tint * 0.6, 0.52),
  };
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
