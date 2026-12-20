// Files in and out: reading an export (ours or Todoist's) and writing
// Todoist-style CSV from the data on this device.

import { changesToTodoistCsv, makeZip, readZipText, todoistExportToChanges, type Changes, type NamedText } from '@todont/shared';
import type { Data } from './data';

export function download(name: string, content: BlobPart, type: string): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([content], { type }));
  a.download = name;
  // Safari wants the link in the page. The file's address is never revoked: a
  // browser may only fetch it once the user answers a download prompt, however
  // late, and these files are small. It goes when the tab closes.
  document.body.append(a);
  a.click();
  a.remove();
}

export interface ReadFile {
  data: Changes;
  /** Todoist dates that could not be read; each is kept in its task's description. */
  unreadDates: number;
}

/** Read a todont JSON export, a Todoist backup zip, or one Todoist project CSV. */
export async function readImportFile(file: File, today: string): Promise<ReadFile> {
  if (/\.json$/i.test(file.name) || file.type.includes('json')) {
    let parsed: { format?: string; data?: Changes };
    try {
      parsed = JSON.parse(await file.text());
    } catch {
      throw new Error('That file is not a todont export.');
    }
    if (parsed?.format !== 'todont-export' || typeof parsed.data !== 'object') throw new Error('That file is not a todont export.');
    return { data: parsed.data, unreadDates: 0 };
  }
  const isZip = /\.zip$/i.test(file.name) || file.type.includes('zip');
  const files: NamedText[] = isZip
    ? await readZipText(await file.arrayBuffer(), (n) => /\.csv$/i.test(n))
    : [{ name: file.name, text: await file.text() }];
  const out = todoistExportToChanges(files, today);
  if (!out.data.projects?.length) throw new Error("That file doesn't contain a Todoist project export.");
  return out;
}

function projectChanges(d: Data, projectIds: string[]): Changes {
  const ids = new Set(projectIds);
  const tasks = projectIds.flatMap((id) => d.projectTasks(id));
  return {
    projects: projectIds.map((id) => d.project(id)!).filter(Boolean),
    sections: projectIds.flatMap((id) => d.sections(id)),
    tasks,
    comments: [...projectIds.flatMap((id) => d.projectComments(id)), ...tasks.flatMap((t) => d.taskComments(t.id))].filter((c) => !c.projectId || ids.has(c.projectId)),
  } as Changes;
}

/** One project as a CSV in Todoist's export layout. */
export function downloadTodoistCsv(d: Data, projectId: string): void {
  const [file] = changesToTodoistCsv(projectChanges(d, [projectId]));
  if (file) download(file.name, file.text, 'text/csv');
}

/** Every project (the Inbox included) as a zip of CSVs, like Todoist's own backup. */
export function downloadTodoistZip(d: Data): void {
  const inbox = d.inbox();
  const ids = [...(inbox ? [inbox.id] : []), ...d.projects().filter((p) => !p.archivedAt).map((p) => p.id)];
  const files = changesToTodoistCsv(projectChanges(d, ids));
  download(`todont-todoist-${new Date().toISOString().slice(0, 10)}.zip`, makeZip(files) as BlobPart, 'application/zip');
}
