// Align suffixes so equal-cost edits preserve the already matched prefix.
export function align(expected, typed, partial = false) {
  const n = expected.length;
  const m = typed.length;
  const rows = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = 0; i <= n; i++) rows[i][m] = partial ? 0 : n - i;
  for (let j = 0; j <= m; j++) rows[n][j] = m - j;
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      rows[i][j] = Math.min(rows[i + 1][j] + 1, rows[i][j + 1] + 1,
        rows[i + 1][j + 1] + Number(expected[i] !== typed[j]));
      if (swapped(expected, typed, i, j)) rows[i][j] = Math.min(rows[i][j], rows[i + 2][j + 2] + 1);
    }
  }

  let i = 0;
  let j = 0;
  const edits = [];
  while (j < m || (!partial && i < n)) {
    const cost = rows[i][j];
    const omit = i < n && cost === rows[i + 1][j] + 1;
    const insert = j < m && cost === rows[i][j + 1] + 1;
    const previous = edits.at(-1)?.kind;
    let kind;
    if (omit && previous === 'omit') kind = 'omit';
    else if (insert && previous === 'insert') kind = 'insert';
    else if (i < n && j < m && expected[i] === typed[j] && cost === rows[i + 1][j + 1]) kind = 'match';
    else if (swapped(expected, typed, i, j) && cost === rows[i + 2][j + 2] + 1) kind = 'swap';
    else if (i < n && j < m && cost === rows[i + 1][j + 1] + 1) kind = 'replace';
    else kind = insert ? 'insert' : 'omit';

    const takeExpected = kind === 'swap' ? 2 : Number(kind !== 'insert');
    const takeTyped = kind === 'swap' ? 2 : Number(kind !== 'omit');
    edits.push({ kind, i, j, expected: expected.slice(i, i + takeExpected), typed: typed.slice(j, j + takeTyped) });
    i += takeExpected;
    j += takeTyped;
  }
  return edits;
}

function swapped(expected, typed, i, j) {
  return i + 1 < expected.length && j + 1 < typed.length && expected[i] !== expected[i + 1]
    && expected[i] === typed[j + 1] && expected[i + 1] === typed[j];
}

const punctuation = /[.,!?;:'"()-]/;
const keyRows = [
  { keys: '1234567890-=', offset: 0 },
  { keys: 'qwertyuiop[]', offset: 0.5 },
  { keys: "asdfghjkl;'", offset: 0.75 },
  { keys: 'zxcvbnm,./', offset: 1.25 }
];

function keyPosition(key) {
  if (key.length !== 1) return null;
  for (const [row, { keys, offset }] of keyRows.entries()) {
    const column = keys.indexOf(key.toLowerCase());
    if (column >= 0) return { row, x: column + offset };
  }
  return null;
}

export function nearbyDirection(expected, typed) {
  const from = keyPosition(expected);
  const to = keyPosition(typed);
  if (!from || !to) return null;
  const dy = to.row - from.row;
  const dx = to.x - from.x;
  if ((!dx && !dy) || Math.abs(dx) > 1 || Math.abs(dy) > 1) return null;
  const horizontal = dx < 0 ? 'left' : 'right';
  if (!dy) return 'to its ' + horizontal;
  const vertical = dy < 0 ? 'above' : 'below';
  return dx ? vertical + ' and to its ' + horizontal : vertical + ' it';
}

function classify(edit, target) {
  const { kind, i, expected, typed } = edit;
  const current = target[i];
  if (typed === ' ' && punctuation.test(current ?? '') && (kind === 'insert' || kind === 'replace')) {
    return ['Space before punctuation', current];
  }
  if (kind === 'swap') {
    return [expected.includes(' ') ? 'Space in the wrong position' : 'Characters reversed', expected];
  }
  if (kind === 'insert') {
    if (typed === target[i - 1] || typed === current) return ['Repeated character', typed];
    return [typed === ' ' ? 'Extra space' : 'Extra character', current ?? ''];
  }
  if (kind === 'omit') {
    if (expected === ' ') return ['Missing space', expected];
    if (expected === target[i - 1] || expected === target[i + 1]) return ['Missed doubled character', expected.repeat(2)];
    return [punctuation.test(expected) ? 'Missing punctuation' : 'Skipped character', expected];
  }
  if (expected.toLowerCase() === typed.toLowerCase()) return ['Capitalization mismatch', expected];
  if (punctuation.test(expected)) return ['Punctuation mismatch', expected];
  if (/\d/.test(expected)) return ['Digit mismatch', expected];
  if (nearbyDirection(expected, typed)) return ['Nearby key', expected];
  return ['Wrong character', expected];
}

function groupEdits(edits, target) {
  const groups = [];
  for (const edit of edits) {
    const previous = groups.at(-1);
    if (edit.kind === 'match') {
      groups.push(edit);
    } else if (previous?.kind === edit.kind && (edit.kind === 'insert' || edit.kind === 'omit')) {
      previous.expected += edit.expected;
      previous.typed += edit.typed;
    } else {
      groups.push({ ...edit });
    }
  }
  return groups.map(edit => {
    const word = (edit.expected || edit.typed).trim();
    const wholeWord = /^[a-z]+$/i.test(word) && word.length > 1;
    if (wholeWord && edit.kind === 'omit' && !/\w/.test(target[edit.i - 1] ?? '')
        && (!/\w/.test(target[edit.i + edit.expected.length] ?? '') || edit.expected.endsWith(' '))) {
      return { ...edit, label: 'Skipped word', cue: word };
    }
    if (wholeWord && edit.kind === 'insert' && (edit.typed.startsWith(' ') || edit.typed.endsWith(' '))) {
      const before = target.slice(0, edit.i).trimEnd().split(/\s+/).at(-1);
      const after = target.slice(edit.i).trimStart().split(/\s+/)[0];
      return { ...edit, label: before === word || after === word ? 'Repeated word' : 'Extra word', cue: word };
    }
    const [label, cue] = classify(edit, target);
    return { ...edit, label, cue };
  });
}

export function analyze(target, actions, finishTime) {
  let buffer = [];
  let pendingRepair;
  let repairMs = 0;
  let overDeleted = 0;
  const incidents = [];
  const seen = new Set();

  function inspect(snapshot, removed, time) {
    const text = snapshot.map(character => character.text).join('');
    const edits = align(target, text, Boolean(removed));
    const removedIds = new Set(removed?.map(character => character.id));
    if (removed) {
      overDeleted += edits.filter(edit => edit.kind === 'match' && removedIds.has(snapshot[edit.j]?.id)).length;
    }
    for (const edit of groupEdits(edits, target)) {
      if (edit.kind === 'match') continue;
      const involved = snapshot.slice(edit.j, edit.j + edit.typed.length);
      const anchor = snapshot[edit.j] ?? snapshot[edit.j - 1];
      if (removed && !involved.some(character => removedIds.has(character.id))
          && !(edit.kind === 'omit' && removedIds.has(anchor?.id))) continue;
      const identity = JSON.stringify([edit.kind, edit.i, involved.length ? involved.map(c => c.id) : anchor?.id]);
      if (seen.has(identity)) continue;
      seen.add(identity);
      const at = involved[0]?.at ?? anchor?.at ?? time;
      if (removed) pendingRepair.firstError = Math.min(pendingRepair.firstError, at);
      const prior = snapshot[edit.j - 1];
      const next = snapshot[edit.j + edit.typed.length];
      incidents.push({
        ...edit, corrected: Boolean(removed), at, end: time,
        errors: Math.max(edit.expected.length, edit.typed.length),
        wordStart: edit.i === 0 || /\s/.test(target[edit.i - 1]),
        interval: prior ? at - prior.at : null,
        context: target.slice(Math.max(0, edit.i - 13), edit.i + Math.max(edit.expected.length, 1) + 13),
        evidenceStart: prior?.at ?? at,
        evidenceEnd: removed ? time : (next?.at ?? involved.at(-1)?.at ?? at)
      });
    }
    if (removed && Number.isFinite(pendingRepair.firstError)) repairMs += time - pendingRepair.firstError;
    return edits;
  }

  function finishRepair() {
    if (!pendingRepair) return;
    inspect(pendingRepair.snapshot, pendingRepair.removed, pendingRepair.end);
    pendingRepair = undefined;
  }

  for (const [index, action] of actions.entries()) {
    if (action.text || (action.remove && pendingRepair && action.at - pendingRepair.end > 700)) finishRepair();
    if (action.remove) {
      pendingRepair ??= { snapshot: [...buffer], removed: [], firstError: Infinity };
      pendingRepair.end = action.at;
    }
    const inserted = action.text.split('').map((text, offset) => ({ text, id: index * 1024 + offset, at: action.at }));
    const removed = buffer.splice(action.start, action.remove, ...inserted);
    if (action.remove) pendingRepair.removed.push(...removed);
    if (action.text) finishRepair();
  }
  finishRepair();
  const alignment = inspect(buffer, null, finishTime);
  const matches = alignment.filter(edit => edit.kind === 'match');
  const times = new Map(matches.map(edit => [edit.i, buffer[edit.j].at]));
  const words = [...target.matchAll(/\S+/g)].flatMap(match => {
    const word = match[0];
    const start = match.index;
    const first = times.get(start);
    const last = times.get(start + word.length - 1);
    if (first === undefined || last === undefined) return [];
    const preceding = times.get(start - 1);
    let slowest = null;
    for (let i = start + 1; i < start + word.length; i++) {
      if (!times.has(i) || !times.has(i - 1)) continue;
      const ms = times.get(i) - times.get(i - 1);
      if (ms >= 0 && (!slowest || ms > slowest.ms)) slowest = { pair: target.slice(i - 1, i + 1), ms };
    }
    return [{
      word, length: word.length, start,
      entry: preceding !== undefined && first >= preceding ? first - preceding : null,
      inside: last >= first && word.length > 1 ? (last - first) / (word.length - 1) : null,
      slowest
    }];
  });
  const errors = incidents.reduce((total, incident) => total + incident.errors, 0);
  const finalMatches = matches.length;
  return {
    incidents, words, overDeleted, repairMs,
    accuracy: 100 * finalMatches / (finalMatches + errors || 1),
    wpm: finishTime > 0 ? Math.round(finalMatches / 5 * 60000 / finishTime) : 0
  };
}

export function summarizePatterns(sessions) {
  const groups = new Map();
  for (const [index, session] of sessions.entries()) {
    for (const incident of session.report.incidents) {
      // Previously saved reports used a longer label for the same mistake type.
      const label = incident.label.startsWith('Nearby keys') ? 'Nearby key' : incident.label;
      const expected = label === 'Space before punctuation' ? incident.cue : incident.expected;
      const key = JSON.stringify([incident.cue, expected, incident.typed]);
      const position = index + ':' + incident.i;
      if (!groups.has(label)) groups.set(label, { label, positions: new Set(), count: 0, pairs: new Map() });
      const group = groups.get(label);
      if (!group.pairs.has(key)) {
        group.pairs.set(key, { expected, typed: incident.typed, cue: incident.cue, positions: new Set(), examples: [] });
      }
      const pair = group.pairs.get(key);
      pair.positions.add(position);
      pair.examples.push({ incident, session });
      group.positions.add(position);
      group.count++;
    }
  }
  return [...groups.values()].sort((a, b) => b.count - a.count).map(group => ({
    ...group,
    pairs: [...group.pairs.values()].sort((a, b) => b.examples.length - a.examples.length).map(pair => ({
      ...pair,
      opportunities: pair.cue && pair.examples.every(({ session, incident }) => session.target.startsWith(pair.cue, incident.i))
        ? sessions.reduce((total, { target }) => {
          for (let i = 0; i < target.length; i++) if (target.startsWith(pair.cue, i)) total++;
          return total;
        }, 0)
        : 0
    }))
  }));
}

export function substitutionDrills(sessions) {
  const drills = [];
  for (const group of summarizePatterns(sessions)) {
    for (const pair of group.pairs) {
      if (pair.positions.size < 2 || !/^[a-z]$/i.test(pair.expected) || !/^[a-z]$/i.test(pair.typed)) continue;
      const contexts = new Map();
      for (const { session, incident } of pair.examples) {
        const previous = session.target[incident.i - 1];
        if (!previous || !/[a-z]/i.test(previous)) continue;
        const pattern = previous + pair.expected;
        if (!contexts.has(pattern)) contexts.set(pattern, new Set());
        contexts.get(pattern).add(session.id + ':' + incident.i);
      }
      const [context, positions] = [...contexts].sort((a, b) => b[1].size - a[1].size)[0] ?? [];
      const pattern = positions?.size >= 2 ? context : pair.expected;
      const { session, incident } = (pattern === pair.expected ? pair.examples[0] : pair.examples.find(item =>
        item.session.target.slice(item.incident.i - 1, item.incident.i + 1) === pattern));
      drills.push({
        expected: pair.expected, typed: pair.typed, count: pair.examples.length, positions: pair.positions.size,
        pattern, passage: session.target, position: incident.i
      });
    }
  }
  return drills.sort((a, b) => b.positions - a.positions || b.count - a.count);
}

// Replay saved edits up to the repair so older reports can show the same explanation.
export function incidentExplanation(incident, session) {
  const actions = session.actions ?? [];
  const last = incident.corrected ? actions.findIndex(action => action.at === incident.end) : actions.length;
  let start = last;
  const repair = [];
  if (last >= 0 && incident.corrected && actions[last].remove) {
    while (start > 0 && actions[start - 1].remove && !actions[start - 1].text
        && actions[start].at - actions[start - 1].at <= 700) start--;
    repair.push(...actions.slice(start, last + 1));
  }
  const snapshot = start < 0 ? '' : actions.slice(0, start).reduce((text, edit) =>
    text.slice(0, edit.start) + edit.text + text.slice(edit.start + edit.remove), '');
  const { expected, typed, i, j } = incident;
  const wordBefore = (text, index) => text.slice(0, index).match(/[a-z0-9']+$/i)?.[0] ?? '';
  const wordAfter = (text, index) => text.slice(index).match(/^[a-z0-9']+/i)?.[0] ?? '';
  let mistake;
  if (snapshot && /^[a-z0-9']*$/i.test(expected) && /^[a-z0-9']*$/i.test(typed)) {
    const before = wordBefore(snapshot, j);
    const after = wordAfter(snapshot, j + typed.length);
    const expectedWord = wordBefore(session.target, i) + expected + wordAfter(session.target, i + expected.length);
    const actualWord = before + typed + after;
    if (actualWord && expectedWord && actualWord !== expectedWord && before + expected + after === expectedWord) {
      mistake = `You typed “${actualWord}” instead of “${expectedWord}”`;
    }
  }
  if (!mistake) {
    const quoted = value => value === ' ' ? 'Space' : `“${value}”`;
    if (!expected && typed) mistake = `You entered an extra ${quoted(typed)}`;
    else if (expected && !typed) mistake = `You skipped ${quoted(expected)}`;
    else mistake = `You typed ${quoted(typed)} instead of ${quoted(expected)}`;
  }
  if (!incident.corrected) return mistake + '.';
  const presses = (session.keys ?? []).filter(key => key.type === 'keydown').reverse();
  const backspaces = repair.map(edit => presses.find(key => key.at <= edit.at));
  if (repair.length && repair.every(edit => edit.remove === 1 && !edit.text)
      && backspaces.every(key => key?.key === 'Backspace') && new Set(backspaces).size === repair.length) {
    const count = repair.length;
    return mistake + (count === 1 ? ', then fixed it with one Backspace.' : `, then fixed it with ${count} Backspaces.`);
  }
  return mistake + ', then corrected it.';
}
