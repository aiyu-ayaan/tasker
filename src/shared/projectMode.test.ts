import test from 'node:test';
import assert from 'node:assert/strict';
import { withSubProjects } from './projectMode.js';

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
