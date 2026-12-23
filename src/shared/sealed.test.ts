import assert from 'node:assert/strict';
import { before, describe, it } from 'node:test';
import { refsIn } from './refs.js';
import { importKey, type Key, newKey, openBytes, openText, readKey, sealBytes, sealedFor, sealName, sealText, showKey, unwrapKey, wrapKey } from './sealed.js';

const say = { locked: '[locked]', removed: '[removed]' };

describe('sealed text', () => {
  let key: Key;
  let other: Key;
  before(async () => {
    [key, other] = [await importKey(newKey()), await importKey(newKey())];
  });
  const open = (s: string, k = key): Promise<string> => openText(s, (p) => (p === 'p1' ? k : undefined), say);

  it('comes back as it was, and shows nothing of itself', async () => {
    for (const s of ['x', 'Grüße 🎯\n\n{a|b} tsk1.', 'long '.repeat(40_000)]) {
      const sealed = await sealText(key, 'p1', s);
      assert.equal(sealedFor(sealed), 'p1');
      assert.equal(await open(sealed), s);
    }
    assert.ok(!(await sealText(key, 'p1', 'secret words')).includes('secret'));
    assert.notEqual(await sealText(key, 'p1', 'same'), await sealText(key, 'p1', 'same'));
  });

  it('is the same for the same label, and only within one project', async () => {
    const a = await sealName(key, 'p1', 'bug');
    assert.equal(a, await sealName(key, 'p1', 'bug'));
    assert.equal(await open(a), 'bug');
    assert.notEqual(a, await sealName(key, 'p1', 'bugs'));
    assert.notEqual(a.split('.')[2], (await sealName(key, 'p2', 'bug')).split('.')[2]);
    assert.notEqual(a, await sealName(other, 'p1', 'bug'));
  });

  it('writes the same label as the Android client (SealedTest.kt)', async () => {
    const fixed = await importKey(Uint8Array.from({ length: 32 }, (_, i) => i * 7));
    assert.equal(await sealName(fixed, 'prj_1', 'Grüße 🎯'), 'tsk1.prj_1.69arrbRZ8E_BQ-3vLmAinHo9gRHByfQXOrcDEA3_oD_2tvFkbRIOnA{}');
  });

  it('leaves an empty text empty and a readable one alone', async () => {
    assert.equal(await sealText(key, 'p1', ''), '');
    assert.equal(await open('plain'), 'plain');
  });

  it('is found inside a sentence, more than once', async () => {
    const [a, b] = [await sealText(key, 'p1', 'One'), await sealText(key, 'p1', 'Two')];
    assert.equal(await open(`in “${a}” · ${b}!`), 'in “One” · Two!');
    assert.equal(sealedFor(`${a} and readable`), null);
    assert.equal(sealedFor(`${a}${b}`), null);
  });

  it('stays locked without the key, with a wrong one, and for another project', async () => {
    const s = await sealText(key, 'p1', 'x');
    assert.equal(await open(s, other), say.locked);
    assert.equal(await open(s.replace('.p1.', '.p2.')), say.locked);
    assert.equal(await openText(s.replace('.p1.', '.p2.'), () => key, say), say.locked);
  });

  it('names what it refers to, for the server', async () => {
    const s = await sealText(key, 'p1', '![a](/api/bilder/i1) [f](/api/files/f1.pdf) $142, $142 and $7');
    assert.deepEqual(refsIn(s), [142, 7]);
    assert.ok(s.includes('/api/bilder/i1') && s.includes('/api/files/f1.pdf'));
  });

  it('follows a picture that the server copied or removed', async () => {
    const s = await sealText(key, 'p1', '![a](/api/bilder/i1) ![b](/api/bilder/i12) ![a](/api/bilder/i1)');
    assert.equal(await open(s.replace('/api/bilder/i1)', '/api/bilder/i9)')), '![a](/api/bilder/i9) ![b](/api/bilder/i12) ![a](/api/bilder/i9)');
    assert.equal(await open(s.replace('![](/api/bilder/i1)', '*gone*')), '[removed] ![b](/api/bilder/i12) [removed]');
    // Two that change places at once.
    const swapped = s.replace('/i1)', '/x)').replace('/i12)', '/i1)').replace('/x)', '/i12)');
    assert.equal(await open(swapped), '![a](/api/bilder/i12) ![b](/api/bilder/i1) ![a](/api/bilder/i12)');
  });

  it('opens bytes only for what they were sealed for', async () => {
    const data = await sealBytes(key, 'live.n1', new Uint8Array([1, 2, 3]));
    assert.deepEqual([...(await openBytes(key, 'live.n1', data))], [1, 2, 3]);
    await assert.rejects(openBytes(key, 'live.n2', data));
    data[14]! ^= 1;
    await assert.rejects(openBytes(key, 'live.n1', data));
  });
});

describe('keys', () => {
  it('can be written down and typed in again', async () => {
    const raw = newKey();
    const shown = await showKey(raw);
    assert.match(shown, /^([0-9A-Z]{4}-){13}[0-9A-Z]{4}$/);
    assert.deepEqual(await readKey(` ${shown.toLowerCase().replaceAll('-', ' ')} `), raw);
    assert.deepEqual(await readKey(shown.replaceAll('0', 'O').replaceAll('1', 'l')), raw);
    assert.equal(await readKey((shown[0] === '2' ? '3' : '2') + shown.slice(1)), null);
    assert.equal(await readKey(shown.slice(0, -1)), null);
    assert.equal(await readKey(''), null);
  });

  it('of a project are opened by the account key alone, and only for that project', async () => {
    const [account, other, raw] = [await importKey(newKey()), await importKey(newKey()), newKey()];
    const wrapped = await wrapKey(account, 'p1', raw);
    assert.deepEqual(await unwrapKey(account, 'p1', wrapped), raw);
    await assert.rejects(unwrapKey(other, 'p1', wrapped));
    await assert.rejects(unwrapKey(account, 'p2', wrapped));
  });
});
