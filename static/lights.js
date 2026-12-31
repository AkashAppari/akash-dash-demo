'use strict';

pages['lights'] = function ({root, $, signal, pollVisible, setTimeout, setSystem}) {

const pairs = { living: ['left', 'right'], bedroom: ['bed1', 'bed2'] };
const commandFailures = {};
const plugHint = $('plug').textContent;
let room = 'living', aim = 0, version = 0;
let state, draft, expiry, sending = false;
const queue = [];
window.addEventListener('dashboard-offline', () => {
  queue.length = 0;
  draft = null;
}, {signal});
const POLL_MS = 15000;

function swatch(color, size) {
  const dot = el('canvas');
  dot.width = dot.height = size;
  dot.title = color;
  dot.setAttribute('aria-label', color);
  const ctx = dot.getContext('2d');
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, size, size);
  return dot;
}

function figure(key, value) {
  const text = value == null ? '—' : value + (key === 'brightness' ? '%' : 'K');
  $(key === 'brightness' ? 'level' : 'temp').textContent = text;
  $(key).setAttribute('aria-valuetext', value == null ? 'Mixed or unavailable' : text);
}

function render() {
  const bulbs = state?.bulbs || [];
  const on = bulbs.some(b => b.is_on === true);
  const known = on || (bulbs.length === 2 && bulbs.every(b => b.is_on === false));
  $('power').disabled = offline || !known;
  $('power').textContent = known ? (on ? 'Lights On' : 'Lights Off') : 'Lights —';
  $('power').setAttribute('aria-pressed', String(on));
  $('plug').hidden = room !== 'bedroom';
  const unplugged = bulbs.filter(b => b.reason);
  $('plug').textContent = unplugged.length
    ? unplugged.map(b => b.name).join(', ') + ' · ' + unplugged[0].reason + '. Check Wemo in Apple Home.'
    : plugHint;
  renderReading();
  renderControls(bulbs);
}

function renderReading() {
  $('reading').textContent = readingLabel(state);
  if (state?.read_at) {
    const time = el('time');
    time.dateTime = state.read_at;
    time.textContent = new Date(state.read_at).toLocaleTimeString('en-US', {
      hour: 'numeric', minute: '2-digit', hour12: true
    }).toLowerCase();
    $('reading').append(state.stale ? ' · read ' : ' · ', time);
  }
  $('reading').classList.toggle('warn', !!state?.stale);
  const plug = room === 'bedroom' && state?.bulbs?.some(b => b.reason === state.reason && b.reason);
  const command = commandFailures[room] || (!plug && state?.error_source === 'command' && state.error);
  const poll = !plug && state?.error_source !== 'command' && state?.error;
  $('failure').textContent = [command && 'Command: ' + command, poll && 'Poll: ' + poll, !plug && state?.reason]
    .filter(Boolean).join(' · ');
}

function renderControls(bulbs) {
  for (const [key, value] of Object.entries({room, aim, preset: state?.preset})) {
    root.querySelectorAll('[data-' + key + ']').forEach(btn =>
      btn.setAttribute('aria-pressed', String(btn.dataset[key] === String(value))));
  }
  $('bulbs').replaceChildren();
  for (const name of pairs[room]) {
    const b = bulbs.find(item => item.name === name);
    const row = el('div', 'bulb');
    const power = !b ? '—' : !b.reachable ? 'Offline' : b.is_on == null ? '—' : b.is_on ? 'On' : 'Off';
    row.append(el('span', '', name[0].toUpperCase() + name.slice(1)), el('span', '', power),
      el('span', '', b?.brightness == null ? '—' : b.brightness + '%'),
      b?.rgb ? swatch('rgb(' + b.rgb.join(',') + ')', 20) : el('span', '', b?.kelvin ? b.kelvin + 'K' : '—'));
    $('bulbs').append(row);
  }
  const selected = aim ? bulbs.filter(b => b.name === pairs[room][aim - 1]) : bulbs;
  for (const btn of $('colours').children) {
    const pressed = selected.length > 0 && selected.every(b => b.rgb?.join(',') === btn.dataset.rgb);
    btn.setAttribute('aria-pressed', String(pressed));
  }
  for (const key of ['brightness', 'kelvin']) {
    if (draft === key) continue;
    const value = commonSetting(selected, key);
    $(key).value = value ?? $(key).min;
    figure(key, value);
  }
}

// The server ages bulb readings. Also expire the display if HTTP polling stalls.
function accept(result) {
  state = result;
  clearTimeout(expiry);
  if (!state.stale) expiry = setTimeout(() => {
    state = {...state, stale: true, reason: 'Lights poll overdue'};
    renderReading();
  }, 2 * POLL_MS);
  render();
}

async function refresh() {
  if (sending || draft) return;
  const id = ++version;
  let result;
  try {
    result = await getJSON('/api/lights?room=' + room);
  } catch (e) {
    result = {...state, stale: true, error: e.message, error_source: 'poll'};
  }
  if (version !== id || draft) return;
  accept(result);
}

function send(body, message, slider) {
  if (offline) return;
  ++version;
  const last = queue.at(-1);
  const command = {body: {room, ...body}, message, slider};
  // Collapse adjacent changes to the same target without reordering scene commands.
  if (slider && last?.slider === slider && last.body.room === room && last.body.target === body.target) {
    queue.pop();
  }
  queue.push(command);
  if (!sending) drain();
}

async function drain() {
  sending = true;
  $('controls').setAttribute('aria-busy', 'true');
  while (queue.length) {
    const {body, message} = queue.shift();
    $('progress').textContent = message + '…';
    delete commandFailures[body.room];
    try {
      const r = await fetch('/api/lights', {
        method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)
      });
      if (!r.ok) throw new Error(await r.text());
      const result = await r.json();
      if (result.error && !result.reason) commandFailures[body.room] = result.error;
      if (room === body.room && !queue.some(c => c.body.room === room)) accept(result);
    } catch (e) {
      commandFailures[body.room] = e.message;
      if (room === body.room) accept({...state, stale: true});
    }
  }
  sending = false;
  $('controls').setAttribute('aria-busy', 'false');
  $('progress').textContent = '';
  if (!state) refreshRoom();
}

root.querySelectorAll('[data-room]').forEach(btn => btn.onclick = () => {
  room = btn.dataset.room;
  clearTimeout(expiry);
  state = null;
  aim = 0;
  draft = null;
  render();
  ++version;
  refreshRoom();
});
root.querySelectorAll('[data-aim]').forEach(btn => btn.onclick = () => {
  aim = Number(btn.dataset.aim);
  render();
});
root.querySelectorAll('[data-preset]').forEach(btn => btn.onclick = () =>
  send({preset: btn.dataset.preset}, 'Applying ' + btn.textContent));
$('power').onclick = () => {
  const power = $('power').getAttribute('aria-pressed') === 'true' ? 'off' : 'on';
  send({power}, 'Turning lights ' + power);
};

function adjust(key, value) {
  send({[key]: value, target: aim ? pairs[room][aim - 1] : 'all'},
    'Setting ' + ({brightness: 'brightness', kelvin: 'temperature', color: 'colour'})[key], key === 'color' ? null : key);
}
for (const key of ['brightness', 'kelvin']) {
  const slider = $(key);
  let held = false;
  function release() {
    held = false;
    if (draft !== key) return;
    draft = null;
    adjust(key, Number(slider.value));
  }
  // Native range change commits a drag. Keyboard change can fire on every repeat.
  slider.onkeydown = e => {
    if (/^(Arrow(Up|Down|Left|Right)|Home|End|PageUp|PageDown)$/.test(e.key)) held = true;
  };
  slider.oninput = () => { draft = key; figure(key, slider.value); };
  slider.onchange = () => { if (!held) release(); };
  slider.onkeyup = slider.onblur = release;
  slider.onpointercancel = () => { held = false; draft = null; render(); };
}
for (const [name, color] of Object.entries({
  'Warm white': '#ffe4c4', Amber: '#ff9e4f', Red: '#ff0000',
  Green: '#28db78', Blue: '#438aff', Violet: '#ac70ff'
})) {
  const btn = el('button');
  btn.setAttribute('aria-label', name);
  btn.title = name;
  btn.dataset.rgb = color.slice(1).match(/../g).map(hex => parseInt(hex, 16)).join(',');
  btn.append(swatch(color, 28));
  btn.onclick = () => adjust('color', color);
  $('colours').append(btn);
}
function systemStatus() {
  return getJSON('/api/status').then(setSystem).catch(() => setSystem(null));
}
render();
const refreshRoom = pollVisible(refresh, POLL_MS);
pollVisible(systemStatus, 45000);
};
