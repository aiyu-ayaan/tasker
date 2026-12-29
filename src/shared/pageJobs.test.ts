import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Note } from './model.js';
import { actionItems, addLinks, addTodos, asLinkList, asTask, blanksOf, checkedOf, fillBlanks, habitOf, journalOf, noticeJob, savedLinks, skeleton, tickLink, titleAgain, titleOf } from './pageJobs.js';

const note = (x: Partial<Note>): Note => ({ id: 'n', version: 1, projectId: 'p', parentId: null, icon: '', title: '', desc: 'x', order: 0, updatedAt: '2026-12-01', ...x });

describe('what a page is becoming', () => {
  it('links, from the third one on', () => {
    assert.equal(noticeJob('https://a.de\n\nhttps://b.de'), null);
    assert.equal(noticeJob('https://a.de\n\n- [B](https://b.de/x)\n- [ ] <https://c.de>'), 'links');
  });
  it('a page with much other text stays a page', () => {
    assert.equal(noticeJob('https://a.de\n\nhttps://b.de\n\nhttps://c.de\n\none\n\ntwo\n\nthree'), null);
    assert.equal(noticeJob('```\nhttps://a.de\nhttps://b.de\nhttps://c.de\n```'), null);
  });
  it('a to-do list, once some of it is ticked', () => {
    assert.equal(noticeJob('- [ ] a\n- [x] b\n- [ ] c'), null);
    assert.equal(noticeJob('# Week\n- [ ] a\n- [x] b\n- [x] c'), 'todo');
  });
  it('a meeting, once there is something below the action items', () => {
    assert.equal(noticeJob('## Action items\n'), null);
    assert.equal(noticeJob('Text\n\n## Action items\n- [ ] Call Bob'), 'meeting');
    assert.equal(noticeJob('## Aufgaben\n- Bob anrufen', ['Aufgaben']), 'meeting');
  });
});

describe('what stands in a page', () => {
  it('saved links, opened or not', () => {
    assert.deepEqual(savedLinks('- [ ] https://a.de\n- [x] [B](https://b.de/a_(b))\n- https://c.de\n- [ ] see https://d.de'), [
      { url: 'https://a.de', title: '', opened: false },
      { url: 'https://b.de/a_(b)', title: 'B', opened: true },
    ]);
  });
  it('open and done entries, empty ones do not count', () => {
    assert.deepEqual(checkedOf('- [ ] a\n- [X] b\n- [ ] \n- c'), { done: 1, all: 2, open: ['a'] });
  });
  it('action items end with the next heading and leave out what is a task already', () => {
    assert.deepEqual(actionItems('- [ ] no\n## Action items:\n- [ ] a\n### Later\n- b\n- [x] c\n- [ ] $12\n## Notes\n- d'), ['a', 'b']);
  });
});

describe('changes', () => {
  it('links with a line to themselves become one list', () => {
    assert.equal(asLinkList('# Read\n\nhttps://a.de\n\n- [B](https://b.de)\n\nText https://c.de'), '# Read\n\n- [ ] <https://a.de>\n- [ ] [B](https://b.de)\n\nText https://c.de');
  });
  it('a link is ticked once it was opened', () => {
    assert.equal(tickLink('- [ ] <https://a.de>\n- [ ] <https://b.de>', 'https://b.de'), '- [ ] <https://a.de>\n- [x] <https://b.de>');
  });
  it('a link is saved once, behind the others', () => {
    const md = '- [ ] <https://a.de>\n  note\n\nEnd';
    assert.equal(addLinks(md, [{ url: 'https://a.de' }, { url: 'https://b.de', title: 'B [1]' }]), '- [ ] <https://a.de>\n  note\n- [ ] [B \\[1\\]](https://b.de)\n\nEnd');
    assert.equal(addLinks('', [{ url: 'https://a.de' }]), '- [ ] <https://a.de>\n');
    assert.equal(savedLinks(addLinks('', [{ url: 'https://b.de', title: 'B [1]' }]))[0]?.title, 'B [1]');
  });
  it('an empty entry is filled first', () => {
    assert.equal(addTodos('- [ ] a\n- [ ] ', ['a', 'b']), '- [ ] a\n- [ ] b');
  });
  it('an action item becomes the number of its task', () => {
    assert.equal(asTask('- [ ] a\n## Actions\n- [ ] a\n- [ ] a', 'a', 12), '- [ ] a\n## Actions\n- $12\n- [ ] a');
    assert.equal(titleOf('**Call** [Bob](person:x) at \\*8'), 'Call Bob at *8');
  });
});

describe('use this again', () => {
  it('keeps the structure and leaves out what was written', () => {
    const md = '**Date:** 5 May\nWho: Anna\n\n## Notes\n\nWe talked.\n\n- one\n- two\n\n## Action items\n\n- [x] a\n- [ ] b\n\n| A | B |\n|---|---|\n| 1 | 2 |\n| 3 | 4 |\n\n```js\nx: 1\n```';
    assert.equal(skeleton(md), '**Date:**\nWho:\n\n## Notes\n\n-\n\n## Action items\n\n- [ ] \n\n| A | B |\n|---|---|\n|  |  |');
  });
  it('asks for the fields and fills them in', () => {
    const md = '**Date:**\nWho:\n\nhttps://a.de\nDone: yes';
    assert.deepEqual(blanksOf(md), ['Date', 'Who']);
    assert.equal(fillBlanks(md, { Date: '5 May', Who: ' ' }), '**Date:** 5 May\nWho:\n\nhttps://a.de\nDone: yes');
  });
  it('a day in the name becomes today', () => {
    assert.equal(titleAgain('Meeting 2026-01-02', '2026-12-29'), 'Meeting 2026-12-29');
    assert.equal(titleAgain('Meeting of 02.01.2026', '2026-12-29'), 'Meeting of 29.12.2026');
  });
});

describe('journal and habit', () => {
  it('brings what was left open on the last day', () => {
    const days = [note({ id: 'a', parentId: 'j', title: '2026-12-26', desc: '- [ ] old' }), note({ id: 'b', parentId: 'j', title: '2026-12-28', desc: '- [ ] x\n- [x] y' })];
    assert.deepEqual(journalOf(days, 'j', '2026-12-29'), { today: null, left: ['x'] });
    assert.equal(journalOf(days, 'j', '2026-12-28').today?.id, 'b');
  });
  it('three pages of a kind make a habit of a project', () => {
    const three = [1, 2, 3].map((i) => note({ id: `m${i}`, job: 'meeting' }));
    assert.equal(habitOf(three, 'p'), 'meeting');
    assert.equal(habitOf(three.slice(1), 'p'), null);
    assert.equal(habitOf(three, 'other'), null);
  });
});

it('a list of entries that became tasks comes back as a checklist', () => {
  assert.equal(skeleton('## Action items\n\n- $12'), '## Action items\n\n- [ ]');
});
