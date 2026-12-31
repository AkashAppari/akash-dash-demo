'use strict';

const DIARY_TZ = 'America/Edmonton';

// Value text for one Diary row. `now` is unix seconds.
function diaryText(key, job, now) {
  if (job.unavailable) return 'unavailable — ' + job.unavailable;
  if (job.error != null) return job.error;
  if (job.at == null) return 'not run since restart';
  if (key === 'morning') return ageText(Math.max(0, now - job.at)) + ' ago' + (job.model ? ' · ' + job.model : '');
  if (key === 'captions') return job.due + ' due · ' + job.done + ' done';
  if (key === 'reminders') return job.unjudged + ' unjudged';
  const time = new Date(job.at * 1000).toLocaleTimeString('en-GB',
    {timeZone: DIARY_TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23'});
  return time + ' · ' + (key === 'titles' ? job.done + ' done' : 'ok');
}

pages['server'] = function ({root, $, signal, pollVisible, setTimeout, setSystem}) {
// Server tab: polls /api/server every 5 s. A failed poll keeps the last figures but marks every
// panel stale; a null field shows its own reason from `errors`. Uses el/getJSON/$/setSystem from shared.js.

const POLL_MS = 5000;
const refreshSeconds = (d) => Math.max(POLL_MS / 1000, d.min_interval_s ?? 0);
const SVG = 'http://www.w3.org/2000/svg';
const panels = new Map([...root.querySelectorAll('.spanel[data-panel]')].map((p) => [p.dataset.panel, p]));
const f = (name) => root.querySelector('[data-f="' + name + '"]');
let lastOk = 0;
let remote = new URLSearchParams(location.search).get('host') === 'bench';
const rows = [...root.querySelectorAll('.srv .srow')];

function showRows(ready) {
  rows.forEach(row => { row.hidden = !ready; });
}

const KB = 1024;
function bytes(n) {
  if (n == null) return '—';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (n >= KB && i < u.length - 1) { n /= KB; i++; }
  return (i ? n.toFixed(n < 10 ? 1 : 0) : n) + ' ' + u[i];
}
const rate = (n) => (n == null ? '—' : bytes(n) + '/s');
const pct = (n) => (n == null ? '—' : n.toFixed(1) + '%');
const width = (node, frac) => { node.style.width = (Math.min(1, Math.max(0, frac || 0)) * 100).toFixed(1) + '%'; };

function uptime(s) {
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  return d + 'd ' + h + 'h ' + m + 'm';
}

// A panel either shows its body or "unavailable — <reason>", never a zero standing in for null.
function avail(name, value, reason) {
  const p = panels.get(name);
  const ok = value != null;
  p.querySelector('.sbody').hidden = !ok;
  const err = p.querySelector('.err');
  err.hidden = ok;
  err.textContent = ok ? '' : reason ? 'unavailable — ' + reason : '—';
  return ok;
}

function spark(svg, values) {
  const v = values.filter((x) => x != null);
  const max = Math.max(1, ...v);
  const pts = v.map((x, i) => ((v.length < 2 ? 120 : (i * 120) / (v.length - 1)).toFixed(1) + ',' + (27 - (x / max) * 26).toFixed(1)));
  const line = document.createElementNS(SVG, 'polyline');
  line.setAttribute('points', pts.join(' '));
  svg.replaceChildren(line); // a fresh node replays the CSS draw-in
}

const heat = (c) => (c > 80 ? ' hot' : c > 70 ? ' warm' : '');

function renderThermal(h) {
  f('thermal-chart').hidden = !h?.series.length;
  if (!h?.series.length) return;
  const c = h.series[h.series.length - 1].c;
  const current = f('thermal-current');
  current.className = 'snum thermal-current' + heat(c);
  current.textContent = c.toFixed(1) + ' °C';
  f('thermal-range').textContent = `min ${h.min.toFixed(1)} · avg ${h.avg.toFixed(1)} · max ${h.max.toFixed(1)}`;
  spark(f('thermal-spark'), h.series.map((point) => point.c));
}

function render(d) {
  const e = d.errors || {};
  if (avail('cpu', d.cpu, e.cpu)) {
    f('cpu-pct').textContent = pct(d.cpu.pct);
    if (d.cpu.per_core) {
      f('cpu-since').textContent = !d.cpu.since ? '' : d.cpu.since === 'boot' ? 'since boot' : 'last ' + refreshSeconds(d) + 's';
      const cores = f('cores');
      while (cores.children.length > d.cpu.per_core.length) cores.lastChild.remove();
      while (cores.children.length < d.cpu.per_core.length) cores.append(el('span', 'core'));
      [...cores.children].forEach((c, i) => {
        if (!c.firstChild) c.append(el('span', 'core-fill'));
        c.firstChild.style.height = (d.cpu.per_core[i] || 0).toFixed(1) + '%';
        c.title = 'cpu' + i + ' · ' + pct(d.cpu.per_core[i]);
      });
      f('cpu-model').textContent = (d.cpu.model || '') + ' · ' + d.cpu.cores + ' cores';
    }
  }
  f('load').textContent = d.load ? [d.load['1'], d.load['5'], d.load['15']].map((x) => x.toFixed(2)).join(' · ') : e.load ? 'unavailable — ' + e.load : '—';

  const m = d.memory;
  if (avail('memory', m, e.memory)) {
    f('mem-used').textContent = bytes(m.used_kb * KB);
    f('mem-total').textContent = 'of ' + bytes(m.total_kb * KB);
    width(f('mem-bar'), m.used_kb / m.total_kb);
    f('mem-avail').textContent = bytes(m.available_kb * KB);
    f('swap').hidden = !(m.swap_total_kb > 0);
    if (m.swap_total_kb > 0) {
      f('swap-text').textContent = bytes(m.swap_used_kb * KB) + ' of ' + bytes(m.swap_total_kb * KB);
      width(f('swap-bar'), m.swap_used_kb / m.swap_total_kb);
    }
  }

  if (avail('disk', d.disk, e.disk)) {
    f('disks').replaceChildren(...d.disk.map((x) => {
      const row = el('div', 'disk');
      const head = el('div', 'srate');
      head.append(el('span', 'snum mount', x.mount), el('span', 'snum', bytes(x.used_b) + ' of ' + bytes(x.total_b) + ' · ' + x.pct + '%'));
      const bar = el('div', 'bar');
      const fill = el('span', 'bar-fill' + (x.pct >= 90 ? ' hot' : x.pct >= 80 ? ' warm' : ''));
      width(fill, x.pct / 100);
      bar.append(fill);
      row.append(head, bar);
      return row;
    }));
  }

  const n = d.net && d.net[0];
  if (avail('net', n, e.net || (d.net && 'no interfaces'))) {
    f('iface').textContent = '· ' + n.iface;
    f('rx').textContent = rate(n.rx_bps);
    f('tx').textContent = rate(n.tx_bps);
    spark(f('rx-spark'), (d.history?.rx_bps || []));
    spark(f('tx-spark'), (d.history?.tx_bps || []));
    const samples = (d.history?.rx_bps || []).filter((x) => x != null).length;
    f('net-note').textContent = n.rx_bps == null ? 'rates · ' + (e.rates || 'no data') : !samples ? '' : samples + (samples === 1 ? ' sample' : ' samples');
  }

  if (avail('thermal', d.thermal && (d.thermal.length ? d.thermal : null), e.thermal)) {
    renderThermal(d.thermal_history);
    f('zones').replaceChildren(...d.thermal.map((z) => {
      const row = el('div', 'srate');
      row.append(el('span', 'snum zone', z.zone), el('span', 'snum' + heat(z.celsius), z.celsius.toFixed(1) + ' °C'));
      return row;
    }));
  }

  if (avail('pressure', d.pressure, e.pressure)) {
    f('psi').replaceChildren(...[['cpu', 'cpu_some'], ['io', 'io_some'], ['mem', 'mem_some']].map(([label, k]) => {
      const row = el('div', 'psi');
      const head = el('div', 'srate');
      head.append(el('span', 'caps', label), el('span', 'snum', pct(d.pressure[k])));
      const bar = el('div', 'bar');
      const fill = el('span', 'bar-fill');
      width(fill, (d.pressure[k] || 0) / 100);
      bar.append(fill);
      row.append(head, bar);
      return row;
    }));
  }

  if (avail('uptime', d.uptime_s, e.uptime)) f('uptime').textContent = uptime(d.uptime_s);

  f('lights').textContent = d.caption || Object.entries(d.lights || {}).map(([room, poll]) => {
    const age = poll.last_poll_s == null ? 'pending' : poll.last_poll_s + 's ago';
    return room + ' lights poll ' + (poll.overdue ? 'overdue · ' : '') + age;
  }).join(' · ');

  if (avail('io', d.io, e.io)) {
    f('io-dev').textContent = '· ' + d.io.device;
    f('io-read').textContent = rate(d.io.read_bps);
    f('io-write').textContent = rate(d.io.write_bps);
    f('io-note').textContent = d.io.read_bps == null ? 'rates · ' + (e.rates || 'no data') : '';
  }

  for (const k of ['cpu', 'mem']) {
    if (!avail('top-' + k, d.top?.[k], e.top)) continue;
    const rows = d.top[k].map((p) => {
      const li = el('li', 'proc');
      const name = el('span', 'pname', p.name);
      name.title = p.name;
      li.append(name, el('span', 'pnum', String(p.pid)), el('span', 'pnum', pct(p.pct)), el('span', 'pnum', (p.rss_kb / KB).toFixed(0) + ' MB'));
      return li;
    });
    while (rows.length < 5) rows.push(el('li', 'proc'));
    f('top-' + k).replaceChildren(...rows);
  }
}

function markStale(reason) {
  const age = lastOk ? Math.round((Date.now() - lastOk) / 1000) : null;
  $('srv-state').textContent = age == null ? 'api unavailable — ' + reason : 'api unavailable — ' + reason + ' · showing data from ' + age + 's ago';
  $('srv-state').classList.add('bad');
  for (const p of panels.values()) {
    const s = p.querySelector('.stale');
    s.textContent = age == null ? '' : 'stale · last update ' + age + 's ago';
    if (age == null) avail(p.dataset.panel, null, 'api unavailable — ' + reason);
  }
}

function updateSummary(remote, { uptime_s, cpu, memory, thermal } = {}) {
  const key = remote ? 'bench' : 'studio';
  const footer = root.querySelector(`.hosts [data-host="${key}"]`).closest('article').querySelector('.project-meta');
  const fields = [];
  const temp = thermal?.find(t => t.zone === 'x86_pkg_temp')?.celsius;
  if (Number.isFinite(uptime_s)) fields.push('up ' + Math.floor(uptime_s / 86400) + 'd ' +
    Math.floor(uptime_s / 3600 % 24) + 'h ' + Math.floor(uptime_s / 60 % 60) + 'm');
  if (Number.isFinite(cpu?.pct)) fields.push('CPU ' + cpu.pct.toFixed(1) + '%');
  const gib = kb => (kb / 1048576).toFixed(1);
  if (Number.isFinite(memory?.used_kb) && memory.total_kb > 0)
    fields.push('RAM ' + gib(memory.used_kb) + '/' + gib(memory.total_kb) + ' GiB');
  if (Number.isFinite(temp)) fields.push(temp + '°C');
  footer.textContent = fields.join(' · ') || 'no live telemetry';
}

async function poll() {
  let d;
  const requested = remote;
  try {
    d = remote ? await getJSON('/api/server?host=bench') : await getJSON('/api/server');
    if (requested !== remote) return;
    if (remote && (d.status === 'loading' || d.status === 'unreachable')) {
      showRows(false);
      updateSummary(remote);
      $('srv-state').textContent = d.status === 'loading' ? 'sampling bench-pc…' : 'unreachable: ' + d.reason;
      $('srv-state').classList.toggle('bad', d.status === 'unreachable');
      return;
    }
    updateSummary(remote, d);
    render(d);
    showRows(true);
  } catch {
    if (requested !== remote) return;
    showRows(true);
    markStale('fetch failed');
    return;
  }
  lastOk = Date.now() - (d.age_s ?? 0) * 1000;
  $('srv-state').classList.toggle('bad', !!d.stale);
  $('srv-state').textContent = offline
    ? 'cached · ' + new Date(d.generated_at * 1000).toLocaleTimeString('en-GB')
    : remote
    ? (d.stale ? 'stale · ' : '') + 'sampled ' + d.age_s + 's ago'
    : 'live · every ' + refreshSeconds(d) + 's · ' + new Date(d.generated_at * 1000).toLocaleTimeString('en-GB');
  for (const p of panels.values()) p.querySelector('.stale').textContent = d.stale ? 'stale' : '';
}

function lastSeen(value, now) {
  if (!value || value.startsWith('0001')) return 'last seen —';
  const seconds = Math.max(0, now - Date.parse(value) / 1000);
  const [unit, scale] = seconds >= 86400 ? ['d', 86400] : seconds >= 3600 ? ['h', 3600] :
    seconds >= 60 ? ['m', 60] : ['s', 1];
  return 'last seen ' + Math.floor(seconds / scale) + unit + ' ago';
}

function meshRow(peer, data) {
  const row = el('div', 'mesh-row snum' + (peer.online ? '' : ' offline'));
  const identity = el('div', 'mesh-name', peer.name);
  identity.append(el('span', '', peer.os || '—'));
  const badge = el('span', 'mesh-path ' + peer.path.split(' ')[0],
    peer.path === 'relay' && peer.relay ? 'relay · ' + peer.relay : peer.path);
  const address = el('div', '', peer.ip || '—');
  address.append(el('span', '', peer.online ?
    'RTT ' + (peer.rtt_ms == null ? '—' : peer.rtt_ms + ' ms') : lastSeen(peer.last_seen, data.generated_at)));
  const totals = el('div', '', bytes(peer.tx_bytes) + ' sent');
  totals.append(el('span', '', bytes(peer.rx_bytes) + ' received'));
  const graph = document.createElementNS(SVG, 'svg');
  graph.setAttribute('class', 'spark rx');
  graph.setAttribute('viewBox', '0 0 120 28');
  graph.setAttribute('preserveAspectRatio', 'none');
  graph.setAttribute('aria-label', 'Tailnet traffic · last 90 minutes');
  spark(graph, data.history[peer.key].map(point => point[1]));
  row.append(identity, badge, address, totals, el('div', 'mesh-rate',
    peer.rate_bps == null ? '—' : rate(Math.round(peer.rate_bps))), graph);
  return row;
}

pollVisible(async () => {
  const error = f('mesh-error');
  try {
    const data = await getJSON('/api/tailscale');
    if (data.error) throw new Error(data.error);
    f('mesh-rows').replaceChildren(...data.peers.map(peer => meshRow(peer, data)));
    f('mesh-count').textContent = data.online + ' of ' + data.total + ' online';
    error.hidden = true;
  } catch (err) {
    f('mesh-count').textContent = '—';
    f('mesh-rows').replaceChildren();
    error.textContent = 'unavailable — ' + err.message;
    error.hidden = false;
  }
}, 10000);

function aiRow(name, service, status, detail, extra) {
  const row = el('div', 'mesh-row ai-row snum');
  row.append(el('div', 'mesh-name', name),
    el('span', 'mesh-path ' + (service.up ? 'direct' : 'bad'), service.up ? status : 'down'),
    el('div', '', service.up ? detail : service.reason),
    el('div', '', service.up ? extra : ''));
  return row;
}

pollVisible(async () => {
  const rows = f('ai-rows');
  try {
    const {generated_at, whisper, lmstudio} = await getJSON('/api/local-ai');
    if (!generated_at) {
      rows.textContent = 'Checking services…';
      return;
    }
    const loaded = lmstudio.loaded;
    rows.replaceChildren(
      aiRow('Whisper STT', whisper, 'loaded', whisper.model,
        whisper.cpu_threads + ' threads'),
      aiRow('LM Studio', lmstudio, 'up', lmstudio.downloaded + ' downloaded',
        loaded == null ? 'load state unknown' : loaded.length ? 'loaded · ' + loaded.join(', ') : 'no model loaded'));
  } catch {
    rows.textContent = 'Local AI status unavailable';
  }
}, 30000);

const DIARY_JOBS = [['morning', 'Morning line'], ['titles', 'Titles'], ['captions', 'Captions'],
  ['reminders', 'Reminders'], ['reflect', 'Reflection'], ['digest', 'Digest']];

// The diary runs on studio-node, so the bench view neither shows nor fetches it.
const refreshDiary = pollVisible(async () => {
  if (remote) return;
  let data;
  try {
    data = await getJSON('/api/pipeline');
  } catch (err) {
    data = {age_s: null, jobs: Object.fromEntries(DIARY_JOBS.map(([key]) => [key, {unavailable: err.message}]))};
  }
  f('diary-stale').textContent = data.age_s > 300 ? 'stale · ' + ageText(data.age_s) : '';
  f('diary-rows').replaceChildren(...DIARY_JOBS.map(([key, label]) => {
    const job = data.jobs[key];
    const row = el('div', 'srate');
    row.append(el('span', 'snum zone', label), el('span', 'snum' + (job.unavailable || job.error != null ? ' warm' : ''),
      diaryText(key, job, data.generated_at + data.age_s)));
    return row;
  }));
}, 60000);

const hosts = root.querySelectorAll('.srv [data-host]');
function selectHost() {
  for (const chip of hosts) chip.setAttribute('aria-pressed', String(chip.dataset.host === (remote ? 'bench' : 'studio')));
  f('diary').hidden = remote;
  showRows(false);
  $('srv-state').textContent = 'loading ' + (remote ? 'bench-pc' : 'studio-node');
}
selectHost();
const refresh = pollVisible(poll, POLL_MS);
for (const button of hosts) button.onclick = () => {
  if (button.getAttribute('aria-pressed') === 'true') return;
  remote = button.dataset.host === 'bench';
  updateSummary(!remote);
  lastOk = 0;
  selectHost();
  refresh();
  refreshDiary();
};
getJSON('/api/status').then(setSystem, () => setSystem(null));
};
