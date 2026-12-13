import { test } from 'node:test';
import assert from 'node:assert/strict';

// Proves .ts tests are discovered and run through native type stripping.
type Pair = { readonly a: number; readonly b: number };
const add = (p: Pair): number => p.a + p.b;

test('typescript tests run under node --test', () => {
  assert.equal(add({ a: 2, b: 3 }), 5);
});
