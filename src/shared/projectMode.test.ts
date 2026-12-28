import test from 'node:test';
import assert from 'node:assert/strict';
import { switched, takesNote, withSubProjects } from './projectMode.js';

test('ein Projekt kommt mit allem, was darunter liegt, und zuerst selbst', () => {
  const projects = [
    { id: 'kind', parentId: 'a' },
    { id: 'b', parentId: null },
    { id: 'enkel', parentId: 'kind' },
    { id: 'a', parentId: null },
  ];
  assert.deepEqual(withSubProjects(projects, 'a'), ['a', 'kind', 'enkel']);
  assert.deepEqual(withSubProjects(projects, 'b'), ['b']);
  // Ein Kreis darf nicht hängen bleiben.
  assert.deepEqual(
    withSubProjects([{ id: 'x', parentId: 'y' }, { id: 'y', parentId: 'x' }], 'x'),
    ['x', 'y'],
  );
});

test('one half of a project always stays on, and none that has something in it goes off', () => {
  assert.equal(switched('both', 'tasks'), 'notes');
  assert.equal(switched('both', 'notes'), 'tasks');
  assert.equal(switched('notes', 'tasks'), 'both');
  assert.equal(switched('notes', 'notes'), null);
  assert.equal(switched('both', 'tasks', { tasks: true, notes: false }), null);
  assert.equal(switched('both', 'notes', { tasks: true, notes: false }), 'tasks');
});

test('a project offers only the kinds of pages it is for', () => {
  assert.deepEqual((['both', 'page', 'canvas'] as const).map((noteTypes) => [takesNote({ noteTypes }, 'page'), takesNote({ noteTypes }, 'canvas')]), [[true, true], [true, false], [false, true]]);
});
