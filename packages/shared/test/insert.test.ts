import { describe, expect, it } from 'vitest';
import { dropAllowed, insertTarget, maxDropDepth, type InsertRow } from '../src/insert';

// The same cases as the Android app's InsertTest.kt.
const task = (id: string, depth = 0, sectionId: string | null = null): InsertRow => ({ kind: 'task', id, depth, sectionId });
const head = (id: string, collapsed = false): InsertRow => ({ kind: 'section', id, collapsed });
const add = (sectionId: string): InsertRow => ({ kind: 'add', sectionId });
const T = (sectionId: string | null, parentId: string | null, depth: number, afterId: string | null, beforeId: string | null, asSubtask: boolean) =>
  ({ kind: 'task', sectionId, parentId, depth, afterId, beforeId, asSubtask });
const S = (afterId: string | null, beforeId: string | null) => ({ kind: 'section', afterId, beforeId });

const rows = [
  task('lasagna'), task('mince', 1), task('bechamel', 1), task('butter', 2), task('curry'),
  head('dairy'), task('milk', 0, 'dairy'), add('dairy'),
  head('frozen', true),
  head('bakery'), add('bakery'),
];
const at = (b: number, shift = 0, pastEnd = false) => insertTarget(rows, b, shift, pastEnd);

describe('insertTarget', () => {
  it('starts the list with the first loose task', () => {
    expect(at(0)).toEqual(T(null, null, 0, null, 'lasagna', false));
    expect(at(0, 2)).toEqual(T(null, null, 0, null, 'lasagna', false));
  });
  it('makes the first subtask under a task that has some', () => {
    expect(at(1)).toEqual(T(null, 'lasagna', 1, null, 'mince', true));
    expect(at(1, -3)).toEqual(T(null, 'lasagna', 1, null, 'mince', true));
  });
  it('is a sibling between siblings, and a subtask further right', () => {
    expect(at(2)).toEqual(T(null, 'lasagna', 1, 'mince', 'bechamel', false));
    expect(at(2, 1)).toEqual(T(null, 'mince', 2, null, null, true));
    expect(at(2, 5)).toEqual(T(null, 'mince', 2, null, null, true));
  });
  it('moves out level by level after the last subtask', () => {
    expect(at(4)).toEqual(T(null, 'bechamel', 2, 'butter', null, false));
    expect(at(4, 1)).toEqual(T(null, 'butter', 3, null, null, true));
    expect(at(4, -1)).toEqual(T(null, 'lasagna', 1, 'bechamel', null, false));
    expect(at(4, -2)).toEqual(T(null, null, 0, 'lasagna', 'curry', false));
    expect(at(4, -9)).toEqual(T(null, null, 0, 'lasagna', 'curry', false));
  });
  it('keeps the end of the loose tasks outside the section below', () => {
    expect(at(5)).toEqual(T(null, null, 0, 'curry', null, false));
    expect(at(5, 1)).toEqual(T(null, 'curry', 1, null, null, true));
  });
  it('opens a section under its header', () => {
    expect(at(6)).toEqual(T('dairy', null, 0, null, 'milk', false));
    expect(at(7)).toEqual(T('dairy', null, 0, 'milk', null, false));
    expect(at(7, 1)).toEqual(T('dairy', 'milk', 1, null, null, true));
    expect(at(10)).toEqual(T('bakery', null, 0, null, null, false));
  });
  it('offers a new section between sections', () => {
    expect(at(8)).toEqual(S('dairy', 'frozen'));
    expect(at(9)).toEqual(S('frozen', 'bakery'));
    expect(at(11)).toEqual(S('bakery', null));
    expect(at(99, 0, true)).toEqual(S('bakery', null));
  });
  it('offers a section in a list without any only past its end', () => {
    const plain = [task('a'), task('b')];
    expect(insertTarget(plain, 2)).toEqual(T(null, null, 0, 'b', null, false));
    expect(insertTarget(plain, 2, 0, true)).toEqual(S(null, null));
    expect(insertTarget([], 0)).toEqual(T(null, null, 0, null, null, false));
  });
});

describe('one level of subtasks', () => {
  it('stops moving right at the deepest a task may go', () => {
    // Under the (older, deeper) butter, a task without subtasks goes no deeper than a subtask of lasagna.
    expect(insertTarget(rows, 4, 3, false, maxDropDepth(0, false))).toEqual(T(null, 'lasagna', 1, 'bechamel', null, false));
    // One with subtasks stays at the top level.
    expect(insertTarget(rows, 1, 1, false, maxDropDepth(0, true))).toEqual(T(null, 'lasagna', 1, null, 'mince', true));
    expect(insertTarget(rows, 4, 1, false, maxDropDepth(0, true))).toEqual(T(null, null, 0, 'lasagna', 'curry', false));
  });

  it('turns down places a task may not go', () => {
    const leaf = { parentId: null, hasSubtasks: false };
    const parent = { parentId: null, hasSubtasks: true };
    expect(dropAllowed({ parentId: null, depth: 0 }, parent)).toBe(true);
    expect(dropAllowed({ parentId: 'lasagna', depth: 1 }, leaf)).toBe(true);
    expect(dropAllowed({ parentId: 'lasagna', depth: 1 }, parent)).toBe(false);
    expect(dropAllowed({ parentId: 'bechamel', depth: 2 }, leaf)).toBe(false);
    // Nested deeper before the rule: it may stay under its parent.
    expect(dropAllowed({ parentId: 'bechamel', depth: 2 }, { parentId: 'bechamel', hasSubtasks: false })).toBe(true);
    expect(maxDropDepth(2, false)).toBe(2);
  });
});
