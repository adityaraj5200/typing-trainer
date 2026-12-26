import test from 'node:test';
import assert from 'node:assert/strict';
import { analyze, summarizePatterns } from '../docs/diagnostic-analysis.js';

const add = (start, text, at) => ({ start, text, at, remove: 0 });
const erase = (start, remove, at) => ({ start, remove, at, text: '' });

test('preserves a repaired space before a period after the final text matches', () => {
  const report = analyze('end.', [add(0, 'end', 10), add(3, ' ', 90), erase(3, 1, 200), add(3, '.', 240)], 240);
  assert.deepEqual(report.incidents.map(({ label, corrected, cue }) => [label, corrected, cue]),
    [['Space before punctuation', true, '.']]);
  assert.equal(report.repairMs, 110);
  assert.equal(report.accuracy, 80);
});

test('a repaired transposition survives selection replacement as a single incident', () => {
  const report = analyze('that', [
    add(0, 'htat', 100), { start: 0, remove: 2, text: 'th', at: 400 }
  ], 400);
  assert.deepEqual(report.incidents.map(({ label, corrected, typed, expected }) => [label, corrected, typed, expected]),
    [['Characters reversed', true, 'ht', 'th']]);
});

test('whole-word alignment preserves surrounding matches', () => {
  const skipped = analyze('The red door.', [add(0, 'The door.', 200)], 200);
  assert.equal(skipped.incidents.length, 1);
  assert.equal(skipped.incidents[0].label, 'Skipped word');
  assert.equal(skipped.incidents[0].cue, 'red');
  const repeated = analyze('the door', [add(0, 'the the door', 200)], 200);
  assert.equal(repeated.incidents.length, 1);
  assert.equal(repeated.incidents[0].label, 'Repeated word');
});

test('aggregates punctuation incidents against cue occurrences across sessions', () => {
  const target = 'Go. Stop.';
  const { incidents } = analyze(target, [add(0, 'Go . Stop.', 250)], 250);
  assert.deepEqual(summarizePatterns([{ target, incidents }, { target, incidents: [] }]),
    [{ label: 'Space before punctuation', cue: '.', count: 1, possible: 4 }]);
});
