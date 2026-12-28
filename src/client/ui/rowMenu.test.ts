import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import type { Project } from '@shared/model.js';
import type { Workspace } from '@shared/workspace.js';
import { tx } from '../../shared/i18n/index.js';

registerHooks({ load: (url, context, next) => (url.endsWith('.css') ? { format: 'module', source: '', shortCircuit: true } : next(url, context)) });
// As much of a browser as the store asks for while it loads.
Object.assign(globalThis, { location: new URL('http://localhost/'), window: globalThis, addEventListener: () => undefined, Image: class {} });

test('encryption is in the menu of a project only while its GitHub page cannot offer it', async () => {
  const { projectMenu } = await import('./rowMenu.js');
  const { useStore } = await import('../store.js');
  const offers = (sealed: boolean, on: boolean | null, within = false): string[] => {
    useStore.setState({ github: on === null ? null : { on, account: null, syncs: [], restore: null } });
    const above = { id: 'a', parentId: null, sealed: true } as unknown as Project;
    const p = { id: 'p', name: 'P', icon: '', color: '#000', mode: 'both', noteTypes: 'both', parentId: within ? 'a' : null, order: 1, sealed } as unknown as Project;
    const items = projectMenu({ projects: [above, p], project: () => null } as unknown as Workspace, p);
    return items.flatMap((i) => ('label' in i && [tx('sealing.menu'), tx('githubUi.menu')].includes(i.label!) ? [i.label!] : []));
  };
  assert.deepEqual(offers(false, false), []);
  assert.deepEqual(offers(false, null), []);
  assert.deepEqual(offers(false, true), [tx('githubUi.menu')]);
  assert.deepEqual(offers(true, true), [tx('githubUi.menu')]);
  // What is encrypted can always be opened again.
  assert.deepEqual(offers(true, false), [tx('sealing.menu')]);
  assert.deepEqual(offers(true, null), [tx('sealing.menu')]);
  // Added to an encrypted project later, it is still readable.
  assert.deepEqual(offers(false, false, true), [tx('sealing.menu')]);
});
