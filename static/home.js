'use strict';

pages.home = context => homeDashboard(context).startHome();

function homeDashboard({root, $, signal, pollVisible, setTimeout, setSystem}) {
// Home band: clocks + weather, quota strip, news lanes, recent work. Loads after first paint;
// each block fails on its own line. Uses el/getJSON/$/shortDate from shared.js.

function failLine(node, text) {
  node.replaceChildren(el('p', 'err', text));
}

// ---- clocks + weather ------------------------------------------------------
// Panels are static markup (index.html); clocks tick here, /api/home fills weather + daylight.

const clocks = [$('clock-0'), $('clock-1')].map((node) => {
  const zone = node.dataset.zone;
  const q = (c) => node.querySelector('.' + c);
  return {
    node, sun: null, rel: '',
    time: new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }),
    date: new Intl.DateTimeFormat('en-US', { timeZone: zone, weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }),
    off: new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'shortOffset' }),
    hm: q('clock-hm'), s: q('clock-s'), day: q('clock-date'), zone: q('clock-zone'),
    wx: q('clock-wx'), bar: q('sunbar'), fill: q('sunbar-fill'), mark: q('sunbar-now'),
    pct: q('sun-pct'), rise: q('sun-rise'), set: q('sun-set'),
  };
});

function drawSun(c, now) {
  if (!c.sun) return;
  const [rise, set] = c.sun;
  const frac = (now - rise) / (set - rise);
  const f = Math.min(1, Math.max(0, frac));
  c.fill.style.width = (f * 100).toFixed(1) + '%';
  c.mark.style.left = (f * 100).toFixed(1) + '%';
  c.bar.classList.toggle('night', frac < 0 || frac > 1);
  const text = frac < 0 ? 'before sunrise' : frac > 1 ? 'after sunset' : Math.round(frac * 100) + '% daylight';
  c.pct.textContent = text;
  c.bar.setAttribute('aria-label', text);
}

function tick() {
  const d = new Date();
  for (const c of clocks) {
    const [h, m, s] = c.time.format(d).split(':');
    c.hm.textContent = h + ':' + m;
    c.s.textContent = ':' + s;
    c.day.textContent = c.date.format(d) + (c.rel ? ' · ' + c.rel : '');
    const off = (c.off.formatToParts(d).find((p) => p.type === 'timeZoneName') || {}).value || '';
    c.zone.textContent = '· ' + off.replace('GMT', 'UTC').replace('-', '−');
    drawSun(c, d / 1000);
  }
}

// Once a second; paused while the tab is hidden.
let ticker = null;
function startTicker() {
  clearTimeout(ticker);
  tick();
  const step = 1000;
  ticker = setTimeout(startTicker, step - (Date.now() % step) + 5);
}
document.addEventListener('visibilitychange', () => (document.hidden ? clearTimeout(ticker) : startTicker()), {signal});

function fillWeather(c, w) {
  c.rel = w.rel === 'local' ? '' : w.rel;
  if (w.error) {
    c.sun = null;
    c.wx.replaceChildren(el('p', 'err', 'weather unavailable — ' + w.error));
    c.pct.textContent = c.hasDaylight ? 'previous' : '';
    c.pct.classList.toggle('err', !!c.hasDaylight);
    c.bar.hidden = true;
    return;
  }
  c.wx.replaceChildren(el('span', 'wx-temp', w.temp + '°'), el('span', 'wx-hl', 'H ' + w.high + '° · L ' + w.low + '°'),
                       el('span', 'wx-cond', w.condition));
  c.hasDaylight = true;
  c.bar.hidden = false;
  c.pct.classList.toggle('err', false);
  c.rise.textContent = 'sunrise ' + w.sunrise;
  c.set.textContent = 'sunset ' + w.sunset;
  c.sun = w.sun || null;
}

async function loadHome() {
  try {
    const h = await getJSON('/api/home');
    h.cities.forEach((w, i) => clocks[i] && fillWeather(clocks[i], w));
  } catch (e) {
    for (const c of clocks) fillWeather(c, { error: e.message, rel: 'local' });
  }
  tick();
}

// ---- quota -----------------------------------------------------------------

function panel(cls, label, value, frac, left, right) {
  const b = el('section', 'qpanel ' + cls);
  const head = el('div', 'qhead');
  head.append(el('h2', 'caps', label), el('span', 'qvalue' + (value ? '' : ' none'), value || '—'));
  const meter = el('div', 'meter');
  const fill = el('span', 'meter-fill');
  fill.style.width = (Math.min(1, Math.max(0, frac || 0)) * 100).toFixed(1) + '%';
  meter.append(fill);
  const foot = el('div', 'qfoot');
  foot.append(left, right || el('span'));
  b.append(head, meter, foot);
  return b;
}

const sub = (text, cls) => el('span', cls || 'qsub', text);

function hm(iso) {
  const d = new Date(iso);
  return isNaN(d) ? null : d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }).toLowerCase();
}

function sourcePanel(block, name, generated) {
  if (!block) return { ok: false, error: 'no ' + name + ' block' };
  const ages = [block.age_s];
  for (const stamp of [generated, block.fetched_at]) {
    if (stamp) ages.push((Date.now() - Date.parse(stamp)) / 1000);
  }
  const age = Math.max(-1, ...ages.filter(Number.isFinite));
  // Ten missed two-minute dashboard polls warrant a visible freshness warning.
  if (!offline && (block.stale || age >= 1200)) {
    return { ok: false, error: 'stale' + (age >= 0 ? ' · ' + ageText(age) : '') };
  }
  return block;
}

function claudeFailure(block, fallback) {
  // sourcePanel replaces the original error with a freshness warning.
  const error = block?.error;
  const age = Math.max(Number.isFinite(block?.age_s) ? block.age_s : 0,
                       (Date.now() - Date.parse(block?.fetched_at)) / 1000 || 0);
  const authError = /auth|token|login|401|403/i.test(error);
  const showAge = !authError && /\b429\b/.test(error) && age > 6 * 3600;
  const reason = authError ? 'login expired — run claude auth login'
    : showAge ? 'no fresh data for ' + ageText(age) + ' — check claude auth login'
    : null;
  return panel('live', 'Claude', null, 0, sub(reason || 'unavailable — ' + fallback, 'err'),
               reason && fallback?.startsWith('stale') ? sub(showAge ? 'stale' : fallback, 'err') : null);
}

async function loadQuota() {
  const node = $('quota');
  try {
    const q = await getJSON('/api/quota');
    const [c, codex, d, a] = ['claude', 'codex', 'deepseek', 'agents']
      .map((name) => sourcePanel(q[name], name, q.generated_at));
    const validBalance = Number.isFinite(d.balance) ||
      (typeof d.balance === 'string' && /^[+-]?[0-9]+(?:[.][0-9]+)?$/.test(d.balance) && Number.isFinite(Number(d.balance)));
    const validSpend = d.spend_today == null || (Number.isFinite(d.spend_today) && d.spend_today >= 0);
    const codexReset = codex.ok && codex.resets_at && hm(codex.resets_at);
    const reset = c.ok && c.resets_at && hm(c.resets_at);
    $('quota-agents').textContent = a.ok
      ? a.running + ' T3' + (a.running === 1 ? ' agent' : ' agents') + ' running'
      : 'T3 agents unavailable — ' + a.error;
    const spent = d.ok && d.spend_today != null ? d.spend_today : null;
    const percentLeft = used => (100 - Math.round(used)) + '% left';
    const weekLabel = used => used == null ? sub('week —', 'err') : sub('week ' + percentLeft(used), 'qnum');
    node.replaceChildren(
      c.ok ? panel('live', 'Claude', percentLeft(c.session), (100 - c.session) / 100,
                   sub(reset ? 'resets ' + reset : 'session window'),
                   weekLabel(c.week))
           : claudeFailure(q.claude, c.error),
      codex.ok && codex.session != null
        ? panel('codex', 'Codex', percentLeft(codex.session), (100 - codex.session) / 100,
                sub(codex.idle ? 'idle' : codexReset ? 'resets ' + codexReset : 'session window'),
                weekLabel(codex.week))
        : panel('codex', 'Codex', null, 0, sub('unavailable — ' + (codex.error || 'no five_hour figure'), 'err')),
      d.ok && validBalance && validSpend ? panel('credit', 'DeepSeek credit', '$' + d.balance, spent == null ? 0 : spent / (spent + Number(d.balance)),
                   sub(spent == null ? 'spend unavailable' : '$' + spent.toFixed(2) + (d.spend_partial ? ' spent (partial)' : ' spent today')),
                   sub(d.currency || '', 'qnum'))
           : panel('credit', 'DeepSeek credit', null, 0, sub('unavailable — ' + (d.error || (!validBalance ? 'missing or invalid balance' : 'invalid spend_today')), 'err')));
  } catch (e) {
    $('quota-agents').textContent = 'T3 agents unavailable — ' + e.message;
    failLine(node, 'quota unavailable — ' + e.message);
  }
}

// ---- news ------------------------------------------------------------------

async function loadNews() {
  const root = $('lanes');
  try {
    const n = await getJSON('/api/news');
    if (!n.lanes.some((l) => l.items.length)) {
      const first = Object.values(n.errors)[0] || 'no feed returned items';
      return failLine(root, 'news unavailable — ' + first);
    }
    root.replaceChildren();
    for (const lane of n.lanes) {
      const col = el('section', 'lane');
      const head = el('div', 'panel-head');
      head.append(el('h2', 'caps', lane.label), el('span', 'caps', String(lane.items.length).padStart(2, '0')));
      col.append(head);
      for (const it of lane.items) {
        const a = el('a', 'news-item');
        a.href = it.link;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.append(el('span', 'news-title', it.title), el('span', 'news-meta', it.source + ' · ' + it.age));
        col.append(a);
      }
      // The server decides what, if anything, to say about this lane's feeds; `skipped` stays in the API.
      if (lane.note) col.append(el('p', lane.items.length ? 'muted small' : 'err small', lane.note));
      else if (!lane.items.length) col.append(el('p', 'muted', 'nothing new'));
      root.append(col);
    }
  } catch (e) {
    failLine(root, 'news unavailable — ' + e.message);
  }
}

// ---- recent work -----------------------------------------------------------

// Group by project (first-seen order = newest group first); 3 groups x 2 commits max.
async function loadRecent() {
  const list = $('recent');
  const more = $('recent-more');
  more.textContent = '';
  $('recent-sum').textContent = '';
  $('recent-sum').title = '';
  try {
    const r = await getJSON('/api/activity');
    if (r.unavailable?.length) $('recent-sum').title = 'Unavailable: ' + r.unavailable.join(', ');
    if (!r.items.length && (r.failed || r.read === 0)) {
      const reason = r.read ? 'some repositories unreadable' : 'could not read the repositories';
      return list.replaceChildren(el('li', 'err', 'recent work unavailable — ' + reason));
    }
    const repos = new Set(r.items.map((it) => it.project)).size;
    $('recent-sum').textContent = 'sample of ' + r.items.length + ' · '
                                  + repos + (repos === 1 ? ' repo · ' : ' repos · ') + r.days + 'd'
                                  + (r.failed ? ' · ' + r.failed + ' unavailable' : '');
    if (!r.items.length) return list.replaceChildren(el('li', 'muted', 'no commits in the last ' + r.days + ' days'));
    const groups = new Map();
    for (const it of r.items) (groups.get(it.project) || groups.set(it.project, []).get(it.project)).push(it);
    let shown = 0;
    list.replaceChildren(...[...groups].slice(0, 3).map(([project, items]) => {
      const li = el('li', 'commit-group');
      const head = el('div', 'group-head');
      head.append(el('span', 'group-name', project),
                  el('span', 'group-count', ' · ' + items.length + (items.length === 1 ? ' commit' : ' commits')));
      const ul = el('ul', 'group-commits');
      ul.append(...items.slice(0, 2).map((it) => {
        shown++;
        const row = el('li', 'commit');
        const top = it.repo ? newTabLink('commit-line', it.repo, null) : el('span', 'commit-line');
        const cc = /^([a-z]+(\([^)]*\))?!?:)\s*(.*)$/.exec(it.subject); // conventional-commit prefix
        if (cc) top.append(el('span', 'cc', cc[1]), ' ' + cc[3]); else top.textContent = it.subject;
        top.title = it.subject;
        const t = el('time', 'commit-date', shortDate(it.date));
        t.dateTime = it.date;
        row.append(top, t);
        return row;
      }));
      li.append(head, ul);
      return li;
    }));
    const rest = r.items.length - shown;
    if (rest > 0) more.textContent = '+' + rest + ' more in sample';
  } catch (e) {
    list.replaceChildren(el('li', 'err', 'recent work unavailable — ' + e.message));
  }
}

// ---- jump strip --------------------------------------------------------------

// Chips are stamped server-side; only their probe dots follow /api/status.
function colourJump(s) {
  for (const dot of root.querySelectorAll('.jump [data-probe]')) {
    const r = s && s.results[dot.dataset.probe];
    dot.className = 'dot6' + (r ? ({ up: ' ok', slow: ' slow', down: ' bad' })[r.state] || '' : '');
    dot.parentElement.title = r && r.state === 'down' ? 'down — ' + r.reason : '';
  }
}

// ---- projects line -----------------------------------------------------------

// Each figure fails on its own; the grid itself lives on /projects.
async function loadProjectsLine() {
  const a = $('proj-line');
  const part = (promise, render, name) => promise.then(render)
    .catch((e) => sub(name + ' unavailable — ' + e.message, 'err'));
  const parts = await Promise.all([
    part(getJSON('/api/missing'), (m) => {
      if (m.error) throw new Error(m.error);
      return (Number(a.dataset.catalog) + m.auto.length) + ' projects';
    }, 'count'),
    part(getJSON('/api/status').catch((e) => {
      setSystem(null);
      colourJump(null);
      throw e;
    }), (s) => {
      const live = el('span', '', Object.values(s.results).filter(r => r.state !== 'down').length + ' live');
      colourJump(s);
      setSystem(s, () => {
        colourJump(null);
        live.textContent = 'status stale';
      });
      return live;
    }, 'status'),
    part(getJSON('/api/linkcheck'), (l) => {
      if (l.error || l.checked_at == null) throw new Error(l.error || 'not checked yet');
      if (l.stale) throw new Error('stale · ' + ageText(l.age_s));
      return l.broken.length + ' broken';
    }, 'link check'),
  ]);
  a.replaceChildren(parts[0], ' · ', parts[1], ' · ', parts[2], ' →');
}

function startVisualiserControl(group = 'visualiser') {
  const vnc = group === 'vnc';
  const endpoint = '/api/' + group;
  const state = $(group + '-state');
  const button = $(group + '-action');
  let busy = false, action;

  async function update(command) {
    if (busy || (command && offline)) return;
    busy = button.disabled = true;
    try {
      const response = command
        ? await fetch(endpoint, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: command }),
          })
        : await dashboardRead(endpoint + '/status');
      const data = await response.json().catch(() => null);
      if (response.status !== 200 || !data?.ok) {
        throw new Error(data?.error || (response.status === 200 ? 'invalid status' : 'HTTP ' + response.status));
      }
      const names = vnc
        ? ['xvfb-browser', 'chromium-browser', 'x11vnc-browser', 'novnc-browser', 'clip-bridge', 'autocutsel-primary']
        : ['collector', 'viewer', 't3'];
      const units = names.map(name => data.services?.[name]);
      if (units.some(value => !value)) throw new Error('incomplete status');
      const active = units.filter(value => value === 'active').length;
      state.textContent = active === units.length ? 'running' : active ? 'partial · ' + active + '/' + units.length : 'stopped';
      action = active === units.length ? 'stop' : 'start';
      button.textContent = active === units.length ? 'Stop' : 'Start';
      button.disabled = offline;
    } catch (error) {
      state.textContent = offline && vnc ? 'unavailable offline' : 'unavailable — ' + error.message;
    } finally {
      busy = false;
    }
  }

  button.onclick = () => update(action);
  pollVisible(() => update(), 20000);
}

function startHome() {
  const studio = root.querySelector('.jump [data-probe="sample-viewer"] + span');
  if (studio) studio.textContent = $('visualiser-label').textContent;
  requestAnimationFrame(() => {
    if (signal.aborted) return;
    startVisualiserControl();
    startVisualiserControl('vnc');
  });
  pollVisible(loadProjectsLine, 60000);
  startTicker();
  pollVisible(loadHome, 600000);
  pollVisible(loadQuota, 120000);
  pollVisible(loadNews, 600000);
  pollVisible(loadRecent, 600000);
}

return {startHome, clocks, fillWeather, loadProjectsLine, loadRecent, loadQuota, startVisualiserControl};
}
