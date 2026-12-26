import test from 'node:test';
import assert from 'node:assert/strict';
import { analyze, incidentExplanation, nearbyDirection, substitutionDrills, summarizePatterns } from '../docs/diagnostic-analysis.js';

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

test('groups exact pairs and counts repeated mistakes at one position only once', () => {
  const target = 'hh';
  const report = analyze(target, [
    add(0, 'g', 10), erase(0, 1, 20), add(0, 'g', 30), erase(0, 1, 40), add(0, 'h', 50),
    add(1, 'j', 60), erase(1, 1, 70), add(1, 'h', 80)
  ], 80);
  report.incidents[0].label = 'Nearby keys on QWERTY';
  const [group, ...others] = summarizePatterns([{ target, report }]);
  assert.equal(others.length, 0);
  assert.equal(group.label, 'Nearby key');
  assert.equal(group.count, 3);
  assert.equal(group.positions.size, 2);
  assert.deepEqual(group.pairs.map(pair => [pair.expected, pair.typed, pair.examples.length, pair.positions.size, pair.opportunities]),
    [['h', 'g', 2, 1, 2], ['h', 'j', 1, 1, 2]]);
});

test('identifies directions on the staggered keyboard', () => {
  assert.equal(nearbyDirection('H', 'G'), 'to its left');
  assert.equal(nearbyDirection('H', 'J'), 'to its right');
  assert.equal(nearbyDirection('H', 'Y'), 'above and to its left');
  assert.equal(nearbyDirection('H', 'A'), null);
});

test('counts opportunities across paragraphs without mistakes as well', () => {
  const target = 'Go. Stop.';
  const report = analyze(target, [add(0, 'Go . Stop.', 250)], 250);
  const [group] = summarizePatterns([{ target, report }, { target, report: { incidents: [] } }]);
  assert.equal(group.label, 'Space before punctuation');
  assert.equal(group.pairs[0].opportunities, 4);
});

test('drills repeated exact substitutions in their recurring context', () => {
  const target = 'the other';
  const report = analyze(target, [add(0, 'tge otger', 100)], 100);
  const [drill] = substitutionDrills([{ id: 'first', target, report }]);
  assert.equal(drill.expected, 'h');
  assert.equal(drill.typed, 'g');
  assert.equal(drill.positions, 2);
  assert.equal(drill.pattern, 'th');
});

test('retrying a substitution in just one position does not qualify as recurring', () => {
  const target = 'h';
  const report = analyze(target, [
    add(0, 'g', 10), erase(0, 1, 20), add(0, 'g', 30), erase(0, 1, 40), add(0, 'h', 50)
  ], 50);
  assert.deepEqual(substitutionDrills([{ id: 'first', target, report }]), []);
});

test('explains an extra letter and two Backspaces from a saved recording', () => {
  const target = 'three things';
  const actions = [
    add(0, 'three', 100), add(5, 'e', 200), add(6, ' ', 250),
    erase(6, 1, 400), erase(5, 1, 600), add(5, ' things', 700)
  ];
  const keys = [399, 599].map(at => ({ at, key: 'Backspace', type: 'keydown' }));
  const [incident] = analyze(target, actions, 700).incidents;
  assert.equal(incidentExplanation(incident, { target, actions, keys }),
    'You typed “threee” instead of “three”, then fixed it with 2 Backspaces.');
  assert.equal(incidentExplanation(incident, { target, actions, keys: [] }),
    'You typed “threee” instead of “three”, then corrected it.');
});
