import { analyze, summarizePatterns } from './diagnostic-analysis.js';

const passages = [
  'When the clock struck 7:30, Mira asked, "Are we ready?" Theo checked the address, folded the map, and put it in his pocket. They had planned to leave earlier, but the rain changed everything. At last, the door clicked shut. "Wait," said Mira. "Did you bring the keys?"',
  'The sign read "Fresh bread, 2 for 5." A little farther down the street, someone was selling bright red apples. I stopped to check my list: butter, lemons, and a half-dozen eggs. By the time I reached the corner, I had forgotten whether I needed milk. Should I go back?',
  'At 9:45, the library was still quiet. Nina opened her notebook and wrote, "Finish chapter three before Friday." She had already read it twice, but the last sentence still puzzled her. The librarian walked past, carrying a stack of books. "What are you working on?" he asked.'
];
const $ = id => document.getElementById(id);
const entry = $('diagnostic-entry');
const results = $('diagnostic-results');
const history = $('diagnostic-history');
let target = '';
let keys = [];
let actions = [];
let startedAt;
let before;
let sessions = [];
let saving = false;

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

function nextParagraph() {
  const choices = passages.filter(passage => passage !== target);
  target = choices[Math.floor(Math.random() * choices.length)];
  keys = [];
  actions = [];
  startedAt = undefined;
  before = undefined;
  entry.value = '';
  entry.disabled = false;
  $('diagnostic-finish').disabled = true;
  $('diagnostic-passage').textContent = target;
  $('diagnostic-status').textContent = '';
}

function time() {
  const now = performance.now();
  startedAt ??= now;
  return now - startedAt;
}

for (const type of ['keydown', 'keyup']) {
  entry.addEventListener(type, event => {
    if (keys.length >= 12000) return;
    keys.push({ type, at: time(), key: event.key, code: event.code, repeat: event.repeat, shift: event.shiftKey });
  });
}

entry.addEventListener('paste', event => event.preventDefault());
entry.addEventListener('drop', event => event.preventDefault());
entry.addEventListener('beforeinput', event => {
  if (actions.length >= 3000) {
    event.preventDefault();
    $('diagnostic-status').textContent = 'Recording limit reached. Submit the paragraph to see your report.';
    return;
  }
  before = { value: entry.value, start: entry.selectionStart, end: entry.selectionEnd, type: event.inputType };
});
entry.addEventListener('input', () => {
  const value = entry.value;
  const old = before?.value ?? '';
  let start = before?.start ?? 0;
  let end = before?.end ?? 0;
  if (start === end && before?.type === 'deleteContentBackward') start = Math.max(0, start - 1);
  if (start === end && before?.type === 'deleteContentForward') end = Math.min(old.length, end + 1);
  if (!value.startsWith(old.slice(0, start)) || !value.endsWith(old.slice(end))
      || start + old.length - end > value.length) {
    start = 0;
    while (start < value.length && value[start] === old[start]) start++;
    end = old.length;
    while (end > start && value.length - (old.length - end) > start
           && old[end - 1] === value[value.length - (old.length - end) - 1]) end--;
  }
  const text = value.slice(start, value.length - (old.length - end));
  if (end > start || text) actions.push({ start, remove: end - start, text, at: time() });
  before = undefined;
  $('diagnostic-finish').disabled = value.trim().length === 0;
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
  $('diagnostic-report').hidden = false;
  const fixed = report.incidents.filter(incident => incident.corrected).length;
  const summary = node('strong', `${report.wpm} WPM · ${report.accuracy.toFixed(1)}% estimated first-pass accuracy`);
  results.append(summary, node('p', `${fixed} repaired · ${report.incidents.length - fixed} left in the submission · ${(report.repairMs / 1000).toFixed(1)} s from detected mistakes to deletion · ${report.overDeleted} matching characters erased while editing`));
  results.append(node('p', 'Accuracy includes corrected mistakes. WPM uses matched characters and elapsed time through the last edit.'));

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

$('diagnostic-form').onsubmit = async event => {
  event.preventDefault();
  if (saving || entry.disabled || !entry.value.trim()) return;
  saving = true;
  entry.disabled = true;
  $('diagnostic-finish').disabled = true;
  $('diagnostic-next').disabled = true;
  const date = Date.now();
  const report = analyze(target, actions, actions.at(-1)?.at ?? 0);
  const session = { id: String(date).padStart(13, '0') + '-' + crypto.randomUUID(), date, target, keys, actions, report };
  sessions = [session, ...sessions].slice(0, 20);
  updateHistory(session.id);
  $('diagnostic-report-title').focus();
  try {
    await saveHistory(session);
    $('diagnostic-status').textContent = 'Saved in this browser.';
  } catch {
    $('diagnostic-status').textContent = 'Browser storage is unavailable. This report will be available until you leave the page.';
  } finally {
    saving = false;
    $('diagnostic-next').disabled = false;
  }
};

$('diagnostic-next').onclick = () => {
  nextParagraph();
  entry.focus();
};
history.onchange = () => render(sessions.find(session => session.id === history.value));
nextParagraph();
readHistory().then(saved => {
  if (!sessions.length) {
    sessions = saved;
    updateHistory();
  }
}).catch(() => {});
