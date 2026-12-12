import test from 'node:test';
import assert from 'node:assert/strict';
import { makeDrill, record, weaknesses } from '../docs/content.js';

test('a repeated miss ranks against the number of opportunities', () => {
  const stats = Object.create(null);
  for (let run = 0; run < 4; run++) record(stats, 'the', 1, run === 0);
  for (let run = 0; run < 20; run++) record(stats, 'ah', 1, run > 2);
  assert.deepEqual(stats.th, [4, 3]);
  assert.deepEqual(stats.h, [24, 6]);
  assert.equal(weaknesses(stats)[0][0], 'th');
});

test('a drill repeats the selected pattern in varied words', () => {
  const practice = makeDrill('th', 'the other path', 1);
  const words = practice.split(' ');
  assert.equal(words.length, 16);
  assert.ok(words.every(word => word.includes('th')));
  assert.ok(new Set(words).size > 1);
});
