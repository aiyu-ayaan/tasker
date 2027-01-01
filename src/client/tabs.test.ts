import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Workspace } from '@shared/workspace.js';
import type { Bootstrap } from './api.js';
import {
  activeTabOf,
  closeOtherTabs,
  closeTab,
  closeTabsToRight,
  describeTab,
  duplicateTab,
  emptyFilter,
  initialTabState,
  moveTab,
  openTab,
  parseTabState,
  reopenClosedTab,
  samePlace,
  selectTab,
  selectTabByIndex,
  serializeTabState,
  stepTab,
  updateActiveTab,
  type TabPlace,
} from './tabModel.js';

const place = (patch: Partial<TabPlace> = {}): TabPlace => ({
  scope: 'p1',
  view: 'notes',
  selected: null,
  note: null,
  folder: null,
  filter: emptyFilter(),
  ...patch,
});

describe('tabs state model', () => {
  it('seeds a single tab when no stored state exists', () => {
    const s = initialTabState(place({ scope: 'p1', view: 'plan' }));
    assert.equal(s.tabs.length, 1);
    assert.equal(s.activeId, s.tabs[0]!.id);
    assert.equal(s.tabs[0]!.scope, 'p1');
    assert.equal(s.tabs[0]!.view, 'plan');
    assert.deepEqual(s.closed, []);
  });

  it('restores stored tabs and matches or updates when opened with an explicit URL', () => {
    const s0 = initialTabState(place({ scope: 'p1', view: 'notes', note: 'n1' }));
    const s1 = openTab(s0, place({ scope: 'p2', view: 'plan', selected: 't1' }));

    // Without explicit URL: restores stored tabs and active tab as-is.
    const restored = initialTabState(place({ scope: 'all', view: 'notes' }), s1, false);
    assert.equal(restored.tabs.length, 2);
    assert.equal(restored.activeId, s1.activeId);

    // With explicit URL matching an existing tab: focuses that tab instead of duplicating.
    const matched = initialTabState(place({ scope: 'p1', view: 'notes', note: 'n1' }), s1, true);
    assert.equal(matched.tabs.length, 2);
    assert.equal(matched.activeId, s0.activeId);

    // With explicit URL not matching any tab: updates the active tab in place.
    const updated = initialTabState(place({ scope: 'p3', view: 'design' }), s1, true);
    assert.equal(updated.tabs.length, 2);
    assert.equal(activeTabOf(updated).scope, 'p3');
    assert.equal(activeTabOf(updated).view, 'design');
  });

  it('updates the active tab on navigation and skips no-op updates', () => {
    const s0 = initialTabState(place());
    const same = updateActiveTab(s0, place());
    assert.equal(same, s0);

    const s1 = updateActiveTab(s0, place({ view: 'plan', selected: 't42' }));
    assert.notEqual(s1, s0);
    assert.equal(activeTabOf(s1).view, 'plan');
    assert.equal(activeTabOf(s1).selected, 't42');
  });

  it('opens tabs right after the active tab, supports reuse and background mode', () => {
    const s0 = initialTabState(place({ scope: 'p1', view: 'notes', note: 'n1' }));
    const s1 = openTab(s0, place({ scope: 'p1', view: 'notes', note: 'n2' }), { id: 'tab-2' });
    const s2 = openTab(s1, place({ scope: 'p1', view: 'notes', note: 'n3' }), { id: 'tab-3' });
    assert.deepEqual(
      s2.tabs.map((t) => t.note),
      ['n1', 'n2', 'n3'],
    );
    assert.equal(s2.activeId, 'tab-3');

    // Focus tab 1, then open a background tab -> inserts at index 1, keeps tab 1 active.
    const s3 = selectTab(s2, s0.activeId);
    const s4 = openTab(s3, place({ scope: 'p2', view: 'plan' }), { background: true, id: 'tab-bg' });
    assert.equal(s4.activeId, s0.activeId);
    assert.deepEqual(
      s4.tabs.map((t) => t.id),
      [s0.activeId, 'tab-bg', 'tab-2', 'tab-3'],
    );

    // Reusing an existing tab focuses it without creating a duplicate.
    const s5 = openTab(s4, place({ scope: 'p1', view: 'notes', note: 'n2' }), { reuse: true });
    assert.equal(s5.tabs.length, 4);
    assert.equal(s5.activeId, 'tab-2');
  });

  it('switches tabs by index (1–8 and 9 for last) and steps cyclically', () => {
    let s = initialTabState(place({ scope: 'p1' }));
    for (let i = 2; i <= 5; i++) {
      s = openTab(s, place({ scope: `p${i}` }), { id: `t${i}` });
    }
    s = selectTabByIndex(s, 1);
    assert.equal(activeTabOf(s).scope, 'p1');
    s = selectTabByIndex(s, 3);
    assert.equal(activeTabOf(s).scope, 'p3');
    s = selectTabByIndex(s, 9);
    assert.equal(activeTabOf(s).scope, 'p5');

    // Step forward wraps from last to first.
    s = stepTab(s, 1);
    assert.equal(activeTabOf(s).scope, 'p1');
    // Step backward wraps from first to last.
    s = stepTab(s, -1);
    assert.equal(activeTabOf(s).scope, 'p5');
  });

  it('closes tabs, activates neighbor, resets the last tab, and reopens closed tabs', () => {
    let s = initialTabState(place({ scope: 'p1', note: 'n1' }));
    s = openTab(s, place({ scope: 'p1', note: 'n2' }), { id: 't2' });
    s = openTab(s, place({ scope: 'p1', note: 'n3' }), { id: 't3' });

    // Close middle tab while it is active -> activates right neighbor (t3).
    s = selectTab(s, 't2');
    s = closeTab(s, 't2');
    assert.equal(s.tabs.length, 2);
    assert.equal(s.activeId, 't3');
    assert.equal(s.closed.length, 1);
    assert.equal(s.closed[0]!.note, 'n2');

    // Reopen closed tab restores n2 and activates it.
    s = reopenClosedTab(s);
    assert.equal(s.tabs.length, 3);
    assert.equal(activeTabOf(s).note, 'n2');
    assert.equal(s.closed.length, 0);

    // Closing the last remaining tab replaces it with a fresh overview tab in the same scope.
    const single = initialTabState(place({ scope: 'p9', view: 'plan', selected: 'task1' }));
    const reset = closeTab(single);
    assert.equal(reset.tabs.length, 1);
    assert.equal(activeTabOf(reset).scope, 'p9');
    assert.equal(activeTabOf(reset).view, 'notes');
    assert.equal(activeTabOf(reset).selected, null);
    assert.equal(reset.closed.length, 1);
    assert.equal(reset.closed[0]!.selected, 'task1');
  });

  it('supports duplicate, closeOthers, closeTabsToRight, and moveTab', () => {
    let s = initialTabState(place({ scope: 'p1' }));
    const id1 = s.activeId;
    s = openTab(s, place({ scope: 'p2' }), { id: 't2' });
    s = openTab(s, place({ scope: 'p3' }), { id: 't3' });

    // Move t3 to index 0.
    s = moveTab(s, 't3', id1);
    assert.deepEqual(
      s.tabs.map((t) => t.scope),
      ['p3', 'p1', 'p2'],
    );

    // Duplicate p1.
    s = duplicateTab(s, id1);
    assert.equal(s.tabs.length, 4);
    assert.equal(activeTabOf(s).scope, 'p1');

    // Close tabs to the right of index 0 (t3) -> keeps only t3.
    const rightClosed = closeTabsToRight(s, 't3');
    assert.equal(rightClosed.tabs.length, 1);
    assert.equal(rightClosed.activeId, 't3');

    // Close other tabs keeping t2.
    const othersClosed = closeOtherTabs(s, 't2');
    assert.equal(othersClosed.tabs.length, 1);
    assert.equal(othersClosed.activeId, 't2');
  });

  it('serializes and parses tab state safely, dropping invalid entries', () => {
    let s = initialTabState(place({ scope: 'p1', view: 'plan', filter: { tag: 'bug', markId: null, status: 'open' } }));
    s = openTab(s, place({ scope: 'p2', view: 'notes', note: 'n1' }), { id: 't2' });
    const raw = serializeTabState(s);
    const parsed = parseTabState(raw);
    assert.ok(parsed);
    assert.equal(parsed.tabs.length, 2);
    assert.equal(parsed.activeId, 't2');
    assert.ok(samePlace(parsed.tabs[0]!, s.tabs[0]!));

    assert.equal(parseTabState('not json'), null);
    assert.equal(parseTabState(JSON.stringify({ tabs: [{ id: 'x', scope: 'p1', view: 'bogus' }] })), null);
  });

  it('describes note, task, milestone, project, and all-projects tabs from live workspace', () => {
    const boot = {
      projects: [{ id: 'p1', name: 'Alpha', color: '#1f6350', icon: '🚀', order: 0, parentId: null, mode: 'both', noteTypes: 'both', labelCovers: {}, version: 1, updatedAt: '' }],
      milestones: [{ id: 'm1', projectId: 'p1', title: 'Phase 1', desc: '', status: 'open', planned: true, releaseId: null, order: 0, archivedAt: null, version: 1, updatedAt: '' }],
      tasks: [{ id: 't1', projectId: 'p1', ref: 42, title: 'Ship tabs', desc: '', status: 'progress', prio: 2, milestoneId: 'm1', groupId: null, parentId: null, markId: null, tags: [], deps: [], doc: false, order: 0, archivedAt: null, version: 1, updatedAt: '' }],
      groups: [],
      marks: [],
      releases: [],
      stages: [],
      headings: [],
      notes: [{ id: 'n1', projectId: 'p1', parentId: null, type: 'page', title: '', desc: '# Heading Title\nBody', icon: '📝', order: 0, version: 1, updatedAt: '' }],
      settings: { theme: 'system', font: 'jetbrains', velocity: 10, headingTitles: true },
      shared: [],
      sharedNotes: [],
      access: {},
      live: false,
      ai: null,
      dwell: null,
    } as unknown as Bootstrap;
    const ws = new Workspace(boot);

    const noteMeta = describeTab(place({ scope: 'p1', view: 'notes', note: 'n1' }), ws, boot, true);
    assert.equal(noteMeta.kind, 'note');
    assert.equal(noteMeta.title, 'Heading Title');
    assert.equal(noteMeta.icon, '📝');
    assert.equal(noteMeta.subtitle, 'Alpha');

    const taskMeta = describeTab(place({ scope: 'p1', view: 'plan', selected: 't1' }), ws, boot, true);
    assert.equal(taskMeta.kind, 'task');
    assert.equal(taskMeta.title, '$42 Ship tabs');

    const msMeta = describeTab(place({ scope: 'p1', view: 'plan', selected: 'm1' }), ws, boot, true);
    assert.equal(msMeta.kind, 'milestone');
    assert.equal(msMeta.title, 'Phase 1');

    const projMeta = describeTab(place({ scope: 'p1', view: 'plan' }), ws, boot, true);
    assert.equal(projMeta.kind, 'project');
    assert.equal(projMeta.title, 'Alpha · Plan');
    assert.equal(projMeta.icon, '🚀');

    const allMeta = describeTab(place({ scope: 'all', view: 'notes' }), ws, boot, true);
    assert.equal(allMeta.kind, 'all');
    assert.equal(allMeta.title, 'All projects');
  });
});
