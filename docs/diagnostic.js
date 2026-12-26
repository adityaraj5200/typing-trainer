import { analyze, incidentExplanation, nearbyDirection, substitutionDrills, summarizePatterns } from './diagnostic-analysis.js?v=readable-replay';

const $ = id => document.getElementById(id);
const entry = $('entry');
const disclosure = $('diagnostic');
const results = $('diagnostic-results');
const history = $('diagnostic-history');
let attempt;
let current;
let sessions = [];
const HISTORY_LIMIT = 50;

let database;
const openDatabase = () => {
  database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('keyline-diagnostic', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('sessions', { keyPath: 'id' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return database;
};

async function readHistory() {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const request = db.transaction('sessions').objectStore('sessions').getAll();
    request.onsuccess = () => resolve(request.result.sort((a, b) => b.date - a.date));
    request.onerror = () => reject(request.error);
  });
}

async function saveHistory(session) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction('sessions', 'readwrite');
    const store = transaction.objectStore('sessions');
    store.put(session);
    const cursor = store.openCursor(null, 'prev');
    let retained = 0;
    cursor.onsuccess = () => {
      const item = cursor.result;
      if (!item) return;
      if (++retained > HISTORY_LIMIT) item.delete();
      item.continue();
    };
    transaction.oncomplete = resolve;
    transaction.onabort = () => reject(transaction.error);
  });
}

export function resetDiagnostics(capture = false) {
  attempt = capture ? { keys: [], actions: [], start: null } : undefined;
  current = undefined;
  disclosure.open = false;
  disclosure.hidden = true;
  $('diagnostic-toggle').textContent = 'Show diagnostics';
  results.replaceChildren();
}

function time() {
  const now = performance.now();
  attempt.start ??= now;
  return now - attempt.start;
}

for (const type of ['keydown', 'keyup']) {
  entry.addEventListener(type, event => {
    if (!attempt || attempt.keys.length >= 12000) return;
    attempt.keys.push({ type, at: time(), key: event.key, code: event.code, repeat: event.repeat, shift: event.shiftKey });
  });
}

export function recordDiagnosticEdit(edit) {
  if (attempt) attempt.actions.push({ ...edit, at: time() });
}

function node(tag, text) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  return element;
}
const ms = value => value == null ? '—' : Math.round(value) + ' ms';
const visible = value => value ? value.replaceAll(' ', '␣') : '∅';
const keyName = key => key === ' ' ? 'Space' : key;

function section(title) {
  const element = node('section');
  element.append(node('h3', title));
  results.append(element);
  return element;
}

function table(headings, rows) {
  const element = node('table');
  element.className = 'diagnostic-table';
  const header = element.createTHead().insertRow();
  for (const heading of headings) {
    const cell = node('th', heading);
    cell.scope = 'col';
    header.append(cell);
  }
  const body = element.createTBody();
  for (const row of rows) {
    const record = body.insertRow();
    for (const value of row) record.insertCell().textContent = value;
  }
  return element;
}

function countLabel(count, singular, plural = singular + 's') {
  return count + ' ' + (count === 1 ? singular : plural);
}

function typedText(value) {
  return value === ' ' ? 'Space' : visible(value);
}

function pairDescription(label, { expected, typed }) {
  if (!expected) return 'You entered an extra ' + typedText(typed) + '.';
  if (!typed) return 'You skipped ' + typedText(expected) + '.';
  const direction = label === 'Nearby key' ? nearbyDirection(expected, typed) : null;
  return 'Expected ' + typedText(expected) + '. You pressed ' + typedText(typed)
    + (direction ? ', the key ' + direction : '') + '.';
}

function example({ incident, session }, showDate) {
  const detail = node('details');
  detail.append(node('summary', incidentExplanation(incident, session)));
  if (showDate) detail.append(node('p', new Date(session.date).toLocaleString()));
  detail.append(node('p', incident.context));
  const context = [incident.wordStart ? 'At word start' : '', incident.interval == null ? '' : ms(incident.interval) + ' after preceding character'];
  if (context.some(Boolean)) detail.append(node('p', context.filter(Boolean).join(' · ')));
  const before = session.keys.filter(key => key.at < incident.evidenceStart).slice(-4);
  const during = session.keys.filter(key => key.at >= incident.evidenceStart && key.at <= incident.evidenceEnd);
  const after = session.keys.filter(key => key.at > incident.evidenceEnd && key.at <= incident.evidenceEnd + 250).slice(0, 8);
  const nearby = [...before, ...during.slice(0, 16), ...during.slice(Math.max(16, during.length - 12)), ...after];
  const timeline = node('details');
  timeline.append(node('summary', 'Show key timeline'));
  if (nearby.length) {
    timeline.append(table(['Time (seconds)', 'Key', 'Action'], nearby.map(key => [
      (key.at / 1000).toFixed(3),
      keyName(key.key),
      key.type === 'keyup' ? 'Released' : key.repeat ? 'Repeated' : 'Pressed'
    ])));
  } else {
    timeline.append(node('p', 'No matching physical key events.'));
  }
  detail.append(timeline);
  return detail;
}

function render(selected) {
  const recent = selected === 'recent';
  const session = sessions.find(item => item.id === selected);
  if (!recent && !session) return;
  results.replaceChildren();
  const scope = recent ? sessions : [session];
  const patterns = section(recent ? 'Mistakes across recent paragraphs' : 'Mistakes in this paragraph');
  if (recent) patterns.append(node('p', countLabel(scope.length, 'paragraph') + ' saved in this browser.'));
  patterns.append(node('p', 'Repeated mistakes at the same spot add to the mistake count. Each spot counts once per group.'));
  const groups = summarizePatterns(scope);
  if (!groups.length) patterns.append(node('p', 'No mistakes detected.'));
  for (const group of groups) {
    const detail = node('details');
    detail.append(node('summary', `${group.label} · ${countLabel(group.count, 'mistake')} · ${countLabel(group.positions.size, 'position')} affected`));
    for (const pair of group.pairs) {
      const row = node('div');
      row.className = 'diagnostic-mistake';
      row.append(node('strong', pairDescription(group.label, pair)));
      const affected = pair.opportunities
        ? `${pair.positions.size} of ${pair.opportunities} matching positions affected`
        : countLabel(pair.positions.size, 'position') + ' affected';
      row.append(node('p', countLabel(pair.examples.length, 'mistake') + ' · ' + affected));
      for (const incident of pair.examples) row.append(example(incident, recent));
      detail.append(row);
    }
    patterns.append(detail);
  }
  if (recent) return;

  const { report } = session;
  const fixed = report.incidents.filter(incident => incident.corrected).length;
  section('Corrections').append(node('p', `${countLabel(fixed, 'mistake')} repaired · ${(report.repairMs / 1000).toFixed(1)} s from detected mistakes to deletion · ${countLabel(report.overDeleted, 'correct character')} erased while editing`));

  const timing = section('Word timing');
  const slow = [...report.words].sort((a, b) => Math.max(b.entry ?? 0, b.slowest?.ms ?? 0)
    - Math.max(a.entry ?? 0, a.slowest?.ms ?? 0));
  if (slow.length) {
    timing.append(node('p', 'Longest gaps first. Timing follows the characters that remained in your submission, so a repair can add to a gap.'));
    timing.append(table(['Word', 'Entry gap', 'Avg. per transition', 'Slowest pair'], slow.slice(0, 10).map(word =>
      [word.word, ms(word.entry), ms(word.inside), word.slowest ? word.slowest.pair + ' · ' + ms(word.slowest.ms) : '—'])));
    const lengthRows = [[1, 4], [5, 7], [8, Infinity]].flatMap(([min, max]) => {
      const words = report.words.filter(word => word.length >= min && word.length <= max && word.inside != null);
      if (!words.length) return [];
      const average = words.reduce((total, word) => total + word.inside, 0) / words.length;
      return [[max === Infinity ? min + '+' : min + '–' + max, words.length, ms(average)]];
    });
    if (lengthRows.length) timing.append(table(['Word length', 'Words timed', 'Avg. per transition'], lengthRows));
  } else {
    timing.append(node('p', 'Type more of the paragraph to see word timing.'));
  }
}

function updateHistory(selected) {
  history.replaceChildren(...sessions.map(session => {
    const option = node('option', session === current ? 'Just finished' : new Date(session.date).toLocaleString());
    option.value = session.id;
    return option;
  }));
  if (sessions.length > 1) {
    const recent = node('option', 'Recent paragraphs');
    recent.value = 'recent';
    history.append(recent);
  }
  history.value = selected ?? sessions[0]?.id ?? '';
  $('diagnostic-history-label').hidden = !sessions.length;
  render(history.value);
}

export function diagnosticDrills() {
  return substitutionDrills(sessions);
}

function notifyHistoryChanged() {
  document.dispatchEvent(new Event('diagnostic-history-changed'));
}

const loadedHistory = readHistory().then(saved => {
  sessions = saved;
  notifyHistoryChanged();
}).catch(() => {});

export function completeDiagnostics(target) {
  if (!attempt) return;
  const { keys, actions } = attempt;
  attempt = undefined;
  disclosure.hidden = false;
  const date = Date.now();
  const session = {
    id: String(date).padStart(13, '0') + '-' + crypto.randomUUID(), date, target, keys, actions
  };
  current = session;
  // Let Practice show its completed score before calculating the report.
  setTimeout(async () => {
    session.report = analyze(target, actions, actions.at(-1)?.at ?? 0);
    await loadedHistory;
    sessions = [session, ...sessions].sort((a, b) => b.date - a.date).slice(0, HISTORY_LIMIT);
    if (current === session && disclosure.open) updateHistory(session.id);
    saveHistory(session).catch(() => {});
    notifyHistoryChanged();
  }, 0);
}

disclosure.ontoggle = () => {
  $('diagnostic-toggle').textContent = disclosure.open ? 'Hide diagnostics' : 'Show diagnostics';
  if (!disclosure.open || !current) return;
  if (current.report && sessions.includes(current)) {
    updateHistory(current.id);
  } else {
    $('diagnostic-history-label').hidden = true;
    results.replaceChildren(node('p', 'Preparing report…'));
  }
};
history.onchange = () => render(history.value);
