import { getLocation } from '../router';
import { data } from '../session';
import { openDialog } from './overlay';
import { TaskEditor } from './TaskEditor';
import type { Place } from '../actions';

/** Where a task added from "anywhere" should go: the project on screen, else the inbox. */
function currentPlace(): { place: Place; dueDate?: string; labels?: string[] } {
  const d = data();
  const r = getLocation().route;
  const inbox = d.inbox()?.id ?? '';
  if (r.name === 'project' && d.project(r.id) && !d.project(r.id)!.archivedAt) return { place: { projectId: r.id, sectionId: null, parentId: null } };
  const place = { projectId: inbox, sectionId: null, parentId: null };
  if (r.name === 'today') return { place, dueDate: d.today };
  if (r.name === 'label') return { place, labels: [r.label] };
  return { place };
}

export function openQuickAdd(initialText = ''): void {
  const { place, dueDate, labels } = currentPlace();
  openDialog(
    (close) => (
      <div className="quickadd">
        <TaskEditor place={place} defaults={{ dueDate: dueDate ?? null, labels: labels ?? [] }} initialText={initialText} keepOpen onDone={close} />
        <p className="quickadd-hint">
          You can also use shortcuts: <code>tomorrow 5pm</code>, <code>every monday</code>, <code>#project</code>, <code>/section</code>, <code>@label</code>, <code>p1</code>.
        </p>
      </div>
    ),
    { label: 'Add task', wide: true },
  );
}
