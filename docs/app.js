import { completeDiagnostics, diagnosticDrills, recordDiagnosticEdit, resetDiagnostics } from './diagnostic.js?v=readable-replay';
import { makeDrill, randomPassage, record, weaknesses } from './content.js';
import { raceEndpoint } from './config.js';

const $ = id => document.getElementById(id);
const entry = $('entry');
const roomPattern = /^[a-f0-9]{24}$/;
const savedKey = 'keyline-patterns-v1';
let stats = Object.create(null);
try { Object.assign(stats, JSON.parse(localStorage.getItem(savedKey))); } catch {}

let mode = 'practice';
let target = '';
let answers = [];
let startedAt = 0;
let endedAt = 0;
let latestMiss = -1;
let previousPassage = '';
let socket;
let state;
let identity;
let round = 0;
let sentAt = 0;
let sentPrefix = 0;
let prefix = 0;
let practiceEdit;
let room = new URL(location.href).searchParams.get('room') || '';

function setRoom(value) {
  room = value;
  const url = new URL(location.href);
  if (room) url.searchParams.set('room', room);
  else url.searchParams.delete('room');
  history.replaceState(null, '', url);
}

function showMode(next) {
  mode = next;
  const solo = mode === 'practice';
  const racing = mode === 'race';
  $('practice-tab').setAttribute('aria-pressed', solo);
  $('race-tab').setAttribute('aria-pressed', racing);
  $('mode-label').textContent = racing ? 'MULTIPLAYER' : 'SOLO PRACTICE';
  $('title').textContent = solo ? 'Typing practice' : 'Race with friends';
  $('subtitle').textContent = solo
    ? 'Type a passage, find what trips you up, and drill it.'
    : 'Create a room and share its link to race on the same passage.';
  if (racing) resetDiagnostics();
  $('race-panel').hidden = !racing;
  $('analysis').hidden = !solo;
  $('solo-actions').hidden = !solo;
  $('typing').hidden = racing && !state?.startAt;
  $('room-submit').textContent = room ? 'Join room' : 'Create room';
}

function loadExercise(text, raceStart = 0, captureDiagnostics = false) {
  resetDiagnostics(captureDiagnostics);
  target = text;
  startedAt = raceStart;
  endedAt = 0;
  latestMiss = -1;
  prefix = 0;
  answers = [];
  entry.value = '';
  practiceEdit = undefined;
  entry.maxLength = text.length + 100;
  entry.disabled = Date.now() < raceStart;
  $('typing-status').textContent = '';
  renderTyping();
  updatePatterns();
}

function nextPassage(focus = false) {
  previousPassage = randomPassage(previousPassage);
  loadExercise(previousPassage, 0, true);
  if (focus) entry.focus();
}

function drill(pattern, source = target, position = latestMiss) {
  loadExercise(makeDrill(pattern, source, position));
  $('typing-status').textContent = 'Practicing ' + readable(pattern);
  entry.focus();
}

function readable(pattern) {
  return '“' + pattern.replaceAll(' ', '␣') + '”';
}

let targetedDrills = [];
document.addEventListener('diagnostic-history-changed', () => {
  targetedDrills = diagnosticDrills();
  updatePatterns();
});

function updatePatterns() {
  const weak = weaknesses(stats);
  $('drill').disabled = !targetedDrills.length && !weak.length && latestMiss < 0;
  const panel = $('patterns');
  panel.replaceChildren();
  const targeted = targetedDrills.slice(0, 6);
  for (const { expected, typed, positions, pattern, passage, position } of targeted) {
    const button = document.createElement('button');
    button.textContent = `Expected ${readable(expected)}, pressed ${readable(typed)} · ${positions} positions`;
    button.onclick = () => drill(pattern, passage, position);
    panel.append(button);
  }
  for (const [pattern, [attempts, misses]] of weak.slice(0, 6 - targeted.length)) {
    const button = document.createElement('button');
    button.textContent = readable(pattern) + ' · ' + misses + '/' + attempts + ' misses';
    button.onclick = () => drill(pattern);
    panel.append(button);
  }
  if (!panel.childElementCount) panel.textContent = 'Repeat misses will appear here as you complete exercises.';
}

function renderTyping() {
  renderMetrics();
  if (mode === 'practice') {
    renderPracticePassage();
    return;
  }
  const before = document.createElement('span');
  before.className = 'done';
  before.textContent = target.slice(0, prefix);
  const pending = document.createElement('span');
  pending.className = entry.value.length > prefix ? 'wrong' : 'cursor';
  pending.textContent = target.slice(prefix, prefix + 1);
  $('passage').replaceChildren(before, pending, target.slice(prefix + 1));
}

function renderPracticePassage() {
  const text = entry.value;
  const caret = entry.selectionStart;
  const fragments = [];
  for (let position = 0; position < target.length; position++) {
    const character = document.createElement('span');
    character.textContent = target[position];
    if (position < text.length) character.className = text[position] === target[position] ? 'done' : 'wrong';
    if (position === caret && !endedAt) character.classList.add('cursor');
    fragments.push(character);
  }
  $('passage').replaceChildren(...fragments);
}

function renderMetrics() {
  const hits = answers.filter(Boolean).length;
  $('accuracy').textContent = answers.length ? (100 * hits / answers.length).toFixed(1) + '%' : '—';
  const progress = mode === 'practice' ? Math.min(entry.value.length, target.length) : prefix;
  $('completion').textContent = target ? Math.floor(100 * progress / target.length) + '%' : '0%';
  const minutes = ((endedAt || Date.now()) - startedAt) / 60_000;
  $('wpm').textContent = prefix && minutes > 0.015 ? Math.round(prefix / 5 / minutes) : '—';
}

entry.addEventListener('beforeinput', event => {
  const { inputType, data } = event;
  if (mode === 'practice') {
    const insert = inputType === 'insertText' && data?.length === 1;
    const deletion = ['deleteContentBackward', 'deleteContentForward',
      'deleteWordBackward', 'deleteWordForward'].includes(inputType);
    practiceEdit = undefined;
    if (endedAt || (!insert && !deletion)) {
      event.preventDefault();
      return;
    }
    practiceEdit = insert
      ? { start: entry.selectionStart, remove: entry.selectionEnd - entry.selectionStart, text: data }
      : { previousLength: entry.value.length };
    return;
  }
  const atEnd = entry.selectionStart === entry.value.length && entry.selectionEnd === entry.value.length;
  const insert = inputType === 'insertText' && data?.length === 1 && entry.value.length === prefix;
  if (!atEnd || endedAt || (!insert && inputType !== 'deleteContentBackward')) event.preventDefault();
});
entry.addEventListener('click', () => {
  if (mode === 'race') entry.setSelectionRange(entry.value.length, entry.value.length);
});
entry.addEventListener('selectionchange', () => {
  if (mode === 'practice' && !endedAt) renderPracticePassage();
});
entry.addEventListener('input', () => {
  if (!startedAt) startedAt = Date.now();
  const practice = mode === 'practice';
  if (practice) {
    if (practiceEdit) {
      // The browser chooses the word boundary. After deletion the caret is at the start of the removed range.
      const edit = practiceEdit.previousLength === undefined ? practiceEdit : {
        start: entry.selectionStart, remove: practiceEdit.previousLength - entry.value.length, text: ''
      };
      const { start, text } = edit;
      recordDiagnosticEdit(edit);
      if (text && start < target.length && answers[start] === undefined) {
        answers[start] = text === target[start];
        if (!answers[start]) latestMiss = start;
      }
      practiceEdit = undefined;
    }
    prefix = 0;
    for (let i = 0; i < Math.min(entry.value.length, target.length); i++) {
      if (entry.value[i] === target[i]) prefix++;
    }
    if (entry.value.length >= target.length && entry.value !== target) {
      $('typing-status').textContent = 'Correct the highlighted differences to finish.';
    } else if ($('typing-status').textContent === 'Correct the highlighted differences to finish.') {
      $('typing-status').textContent = '';
    }
  } else if (entry.value.length > prefix) {
    const correct = entry.value[prefix] === target[prefix];
    if (answers[prefix] === undefined) {
      answers[prefix] = correct;
      if (!correct) latestMiss = prefix;
    }
    if (correct) prefix++;
  } else {
    prefix = entry.value.length;
  }
  const complete = practice ? entry.value === target : prefix === target.length;
  if (complete) {
    endedAt = Date.now();
    entry.disabled = true;
    answers.forEach((correct, index) => record(stats, target, index, correct));
    try { localStorage.setItem(savedKey, JSON.stringify(stats)); } catch {}
    $('typing-status').textContent = 'Exercise complete.';
    updatePatterns();
  }
  if (mode === 'race') sendProgress(complete);
  renderTyping();
  if (complete && mode === 'practice') completeDiagnostics(target);
});

$('next').onclick = () => nextPassage(true);
$('drill').onclick = () => {
  const targeted = targetedDrills[0];
  if (targeted) return drill(targeted.pattern, targeted.passage, targeted.position);
  const pattern = weaknesses(stats)[0]?.[0] ?? target.slice(Math.max(0, latestMiss - 1), latestMiss + 1);
  drill(pattern);
};

function send(message) {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
}

function sendProgress(finish) {
  const now = Date.now();
  if (finish || (prefix > sentPrefix && now - sentAt > 200)) {
    send({ type: 'progress', round, progress: prefix });
    sentAt = now;
    sentPrefix = prefix;
  }
}

function updateLobby() {
  if (!state) return;
  const now = Date.now();
  const count = state.players.length;
  const timedOut = state.startAt && now - startedAt >= 180_000;
  const racing = state.startAt && !timedOut && state.players.some(player => !player.finishedAt);
  const host = identity === state.host;
  $('start').hidden = !host;
  $('start').disabled = count < 2 || Boolean(racing);
  $('start').textContent = state.startAt ? 'Race again' : 'Start race';
  const seconds = Math.ceil((startedAt - now) / 1000);
  $('race-status').textContent = racing
    ? (seconds > 0 ? 'Starting in ' + seconds + '…' : 'Race in progress')
    : timedOut ? 'Time is up. The host can start another race.'
    : state.startAt ? 'Race finished.' 
    : count < 2 ? 'Waiting for a friend to join.' : host ? count + ' players ready.' : 'Waiting for the host.';
  if (timedOut && !endedAt) {
    endedAt = now;
    $('typing-status').textContent = 'Race timed out.';
  }
  if (state.startAt) {
    const enable = now >= startedAt && !endedAt;
    if (entry.disabled && enable) {
      entry.disabled = false;
      entry.focus();
    } else if (!enable) entry.disabled = true;
    if (enable) sendProgress(false);
    renderMetrics();
  }
}

function showPlayers() {
  const panel = $('players');
  panel.replaceChildren();
  const ordered = [...state.players].sort((a, b) =>
    (a.finishedAt || Infinity) - (b.finishedAt || Infinity) || b.progress - a.progress);
  for (const player of ordered) {
    const row = document.createElement('div');
    row.className = 'player';
    const label = document.createElement('span');
    label.textContent = player.name + (player.id === identity ? ' (you)' : '');
    const bar = document.createElement('progress');
    bar.max = state.passage.length || 1;
    bar.value = player.progress;
    bar.setAttribute('aria-label', player.name + ' progress');
    const result = document.createElement('span');
    result.textContent = player.finishedAt ? ((player.finishedAt - state.startAt) / 1000).toFixed(1) + ' s'
      : state.startAt ? Math.floor(player.progress / bar.max * 100) + '%' : 'Ready';
    row.append(label, bar, result);
    panel.append(row);
  }
}

$('room-form').onsubmit = event => {
  event.preventDefault();
  if (!raceEndpoint) {
    $('race-status').textContent = 'Set the Cloudflare race service URL in config.js to enable rooms.';
    return;
  }
  if (room && !roomPattern.test(room)) {
    $('race-status').textContent = 'This invite link is invalid. Open a new invite or switch to Practice.';
    return;
  }
  const creating = !room;
  const code = room || Array.from(crypto.getRandomValues(new Uint8Array(12)), part => part.toString(16).padStart(2, '0')).join('');
  const url = new URL('/race/' + code, raceEndpoint);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  url.searchParams.set('name', $('name').value);
  if (creating) url.searchParams.set('create', '1');
  $('room-submit').disabled = true;
  $('race-status').textContent = 'Connecting…';
  const connection = new WebSocket(url);
  socket = connection;
  connection.onmessage = event => {
    if (socket !== connection) return;
    const message = JSON.parse(event.data);
    if (message.type === 'welcome') {
      identity = message.id;
      setRoom(code);
      $('room-form').hidden = true;
      $('room-controls').hidden = false;
      return;
    }
    if (message.type !== 'state') return;
    state = message;
    if (message.round !== round) {
      round = message.round;
      sentAt = 0;
      sentPrefix = 0;
      $('typing').hidden = false;
      loadExercise(message.passage, Date.now() + message.startAt - message.now);
      if (!entry.disabled) entry.focus();
    }
    showPlayers();
    updateLobby();
  };
  connection.onclose = () => {
    if (socket !== connection) return;
    const connected = Boolean(identity);
    clearConnection();
    $('race-status').textContent = connected
      ? 'Room disconnected. Rejoin if it is still open.'
      : 'Could not connect. The room may be unavailable, expired, or full.';
  };
};

function clearConnection() {
  const connection = socket;
  socket = undefined;
  connection?.close();
  state = undefined;
  identity = undefined;
  round = 0;
  $('room-form').hidden = false;
  $('room-controls').hidden = true;
  $('room-submit').disabled = false;
  $('players').replaceChildren();
  $('race-status').textContent = '';
  $('typing').hidden = mode === 'race';
}

$('start').onclick = () => send({ type: 'start' });
$('copy').onclick = async () => {
  try {
    await navigator.clipboard.writeText(location.href);
    $('copy').textContent = 'Link copied';
    setTimeout(() => { $('copy').textContent = 'Copy invite link'; }, 1500);
  } catch {
    $('race-status').textContent = 'Copy the room link from your address bar.';
  }
};
$('leave').onclick = () => {
  clearConnection();
  setRoom('');
  showMode('race');
};
$('practice-tab').onclick = () => {
  if (mode === 'practice') return;
  clearConnection();
  setRoom('');
  showMode('practice');
  nextPassage();
};
$('race-tab').onclick = () => showMode('race');
if (room) showMode('race');
else nextPassage();
setInterval(() => {
  if (mode === 'race') updateLobby();
  else if (mode === 'practice' && startedAt && !endedAt) renderMetrics();
}, 250);
