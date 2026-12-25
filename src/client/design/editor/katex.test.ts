import assert from 'node:assert/strict';
import { test } from 'node:test';
import katex from 'katex';
import 'katex/contrib/mhchem';

// katex.ts itself imports CSS and does not load without a bundler.
test('mhchem zeichnet \\ce', () => {
  assert.match(katex.renderToString('\\ce{H2O}', { throwOnError: true }), /katex/);
});
