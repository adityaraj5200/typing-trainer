import { analyze, summarizePatterns } from './diagnostic-analysis.js';

const $ = id => document.getElementById(id);
const entry = $('entry');
const disclosure = $('diagnostic');
const results = $('diagnostic-results');
const history = $('diagnostic-history');
let attempt;
let current;
let sessions = [];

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
      if (++retained > 20) item.delete();
      item.continue();
    };
    transaction.oncomplete = resolve;
    transaction.onabort = () => reject(transaction.error);
  });
}

export function resetDiagnostics(capture = false) {
  attempt = capture ? { keys: [], actions: [], value: '', start: null } : undefined;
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

entry.addEventListener('input', () => {
  if (!attempt) return;
  // Practice only appends a character or deletes the last one.
  const { value } = entry;
  const start = Math.min(attempt.value.length, value.length);
  attempt.actions.push({ start, remove: attempt.value.length - start, text: value.slice(start), at: time() });
  attempt.value = value;
});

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

function render(session) {
  if (!session) return;
  const { report, keys } = session;
  results.replaceChildren();
  const fixed = report.incidents.filter(incident => incident.corrected).length;
  results.append(node('p', `${fixed} repaired · ${(report.repairMs / 1000).toFixed(1)} s from detected mistakes to deletion · ${report.overDeleted} matching characters erased while editing`));

  const patterns = section('Recurring patterns');
  patterns.append(node('p', `From ${sessions.length} recent ${sessions.length === 1 ? 'paragraph' : 'paragraphs'} on this browser. A position can be missed more than once.`));
  const ranked = summarizePatterns(sessions.map(({ target, report }) => ({ target, incidents: report.incidents })));
  if (ranked.length) {
    patterns.append(table(['Pattern', 'Cue', 'Incidents', 'Cue occurrences'],
      ranked.slice(0, 12).map(pattern => [pattern.label, visible(pattern.cue), pattern.count, pattern.possible || '—'])));
  } else patterns.append(node('p', 'No mistakes detected in these sessions.'));

  const evidence = section('Mistakes in this paragraph');
  if (!report.incidents.length) evidence.append(node('p', 'No mistakes detected in this paragraph.'));
  for (const incident of [...report.incidents].sort((a, b) => a.at - b.at)) {
    const detail = node('details');
    const expected = incident.expected || (incident.label === 'Space before punctuation' ? incident.cue : '');
    detail.append(node('summary', `${incident.label} · ${visible(expected)} → ${visible(incident.typed)} · ${incident.corrected ? 'repaired' : 'left in text'}`));
    detail.append(node('p', incident.context));
    if (incident.wordStart || incident.interval != null) {
      detail.append(node('p', [incident.wordStart ? 'At word start' : '', incident.interval == null ? '' : ms(incident.interval) + ' after preceding character'].filter(Boolean).join(' · ')));
    }
    const before = keys.filter(key => key.at < incident.evidenceStart).slice(-4);
    const during = keys.filter(key => key.at >= incident.evidenceStart && key.at <= incident.evidenceEnd);
    const after = keys.filter(key => key.at > incident.evidenceEnd && key.at <= incident.evidenceEnd + 250).slice(0, 8);
    const nearby = [...before, ...during.slice(0, 16), ...during.slice(Math.max(16, during.length - 12)), ...after];
    detail.append(node('p', 'Nearby key events. Times are measured from the first recorded key or edit.'));
    detail.append(node('code', nearby.map(key =>
      `${(key.at / 1000).toFixed(3)} s ${keyName(key.key)} ${key.type === 'keydown' ? '↓' : '↑'}${key.repeat ? ' (repeat)' : ''}`
    ).join(' · ') || 'No matching physical key events.'));
    evidence.append(detail);
  }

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
    const option = node('option', new Date(session.date).toLocaleString() + ' · ' + session.report.accuracy.toFixed(1) + '%');
    option.value = session.id;
    return option;
  }));
  history.value = selected ?? sessions[0]?.id ?? '';
  $('diagnostic-history-label').hidden = !sessions.length;
  render(sessions.find(session => session.id === history.value));
}

const loadedHistory = readHistory().then(saved => { sessions = saved; }).catch(() => {});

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
    sessions = [session, ...sessions].sort((a, b) => b.date - a.date).slice(0, 20);
    if (current === session && disclosure.open) updateHistory(session.id);
    saveHistory(session).catch(() => {});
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
history.onchange = () => render(sessions.find(session => session.id === history.value));
