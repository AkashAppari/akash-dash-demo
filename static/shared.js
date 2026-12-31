'use strict';
// Shared page helpers.

const $ = (id) => document.getElementById(id);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}

let offline = window.navigator?.onLine === false || !!document.querySelector?.('meta[name="offline-shell"]');
let captures = new Map();
let retry;
let banner;

function renderOffline() {
  if (!banner) return;
  banner.hidden = !offline;
  if (!offline) {
    banner.textContent = '';
    return;
  }
  const captured = captures.size && Math.min(...captures.values());
  const time = new Date(captured).toTimeString().slice(0, 5);
  banner.textContent = 'offline · ' + (captured ? 'showing data from ' + time : 'no cached data yet');
  const controls = '#visualiser-action,#vnc-action,#restart-action,.update-pill,' +
    '#controls button:not([data-room]),#controls input,.terminal-page button,#passcode';
  for (const control of document.querySelectorAll(controls)) {
    if (!control.hasAttribute('data-offline')) {
      control.dataset.offline = control.title;
      control.dataset.wasDisabled = String(control.disabled);
    }
    control.title = 'Unavailable offline';
    control.setAttribute('aria-description', control.title);
    control.disabled = true;
  }
}

function disconnected() {
  if (!offline) {
    offline = true;
    recentReads.clear();
    window.dispatchEvent(new Event('dashboard-offline'));
  }
  renderOffline();
  if (!retry) retry = setInterval(reconnect, 5000);
}

async function reconnect() {
  if (!offline || !navigator.onLine) return;
  try {
    const health = await fetch('/healthz', {cache: 'no-store', signal: AbortSignal.timeout(2500)});
    if (!health.ok || !offline || !navigator.onLine) return;
  } catch { return; }
  clearInterval(retry);
  retry = null;
  offline = false;
  renderOffline();
  for (const control of document.querySelectorAll('[data-offline]')) {
    control.disabled = control.dataset.wasDisabled === 'true';
    control.title = control.dataset.offline;
    control.removeAttribute('aria-description');
    delete control.dataset.offline;
    delete control.dataset.wasDisabled;
  }
  recentReads.clear();
  window.dispatchEvent(new Event('dashboard-online'));
}

window.addEventListener('offline', disconnected);
window.addEventListener('online', reconnect);
document.addEventListener('DOMContentLoaded', () => {
  if (!document.querySelector?.('.brand')) return;
  banner = el('div', 'offline-banner');
  banner.setAttribute('role', 'status');
  document.querySelector('.brand').after(banner);
  if (offline) disconnected();
  else renderOffline();
});

async function dashboardRead(path, options = {cache: 'no-store'}) {
  const page = captures;
  let response;
  try {
    response = await fetch(path, options);
  } catch (error) {
    if (!options?.signal?.aborted) disconnected();
    throw error;
  }
  const time = Number(response.headers?.get('X-Captured-At'));
  if (page === captures && response.ok && !['/api/version', '/api/update'].includes(path)) {
    // A new poll replaces the previous sample for that panel.
    page.set(path.split('?')[0], time || Date.now());
    if (offline && !time) renderOffline();
  }
  if (time) disconnected();
  return response;
}

// Reuse recent read-only inventories across visits. Controls and host samples stay live.
const recentReads = new Map();
async function getJSON(url) {
  if (!/^\/api\/(projects|links|status|wiki|home|quota|news|activity|missing|linkcheck)$/.test(url))
    return readJSON(url);
  const prior = recentReads.get(url);
  if (!offline && prior && Date.now() - prior.time < 15000) {
    // A remounted page can display a recent result without another fetch.
    const page = captures;
    const value = await prior.value;
    if (page === captures && !page.has(url)) {
      page.set(url, prior.time);
      if (offline) renderOffline();
    }
    return value;
  }
  const value = readJSON(url).catch(error => {
    recentReads.delete(url);
    throw error;
  });
  recentReads.set(url, {time: Date.now(), value});
  return value;
}

async function readJSON(url) {
  const r = await dashboardRead(url, { cache: 'no-store' });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}

function shortDate(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  const s = MONTHS[m - 1] + ' ' + d;
  return y === new Date().getFullYear() ? s : s + ', ' + y;
}

function ageText(seconds) {
  const minutes = Math.floor(seconds / 60);
  return (minutes >= 60 ? Math.floor(minutes / 60) + 'h ' : '') + minutes % 60 + 'm';
}

function newTabLink(cls, url, text) {
  const a = el('a', cls, text);
  a.href = url;
  a.target = '_blank';
  a.rel = 'noopener';
  return a;
}

// The returned trigger also serializes manual refreshes (e.g. changing rooms).
function pollVisible(load, intervalMs, signal) {
  if (signal?.aborted) return;
  let timer, running = false, pending = false, paused = false;
  async function refresh() {
    clearTimeout(timer);
    if (paused || document.hidden) return;
    if (running) {
      pending = true;
      return;
    }
    running = true;
    try {
      await load();
    } finally {
      running = false;
      if (!paused && !document.hidden) timer = setTimeout(refresh, pending ? 0 : intervalMs);
      pending = false;
    }
  }
  signal?.addEventListener('abort', () => {
    paused = true;
    clearTimeout(timer);
  });
  document.addEventListener('visibilitychange', refresh, {signal});
  window.addEventListener('pagehide', () => {
    paused = true;
    clearTimeout(timer);
  }, {signal});
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) {
      paused = false;
      refresh();
    }
  }, {signal});
  refresh();
  return refresh;
}

// Allow two of the slowest status polling periods before expiring a probe.
const STATUS_MAX_AGE = 120000;
let statusTimer, statusDeadline, onExpired;
function ageStatus() {
  clearTimeout(statusTimer);
  if (statusDeadline == null) return;
  const remaining = statusDeadline - Date.now();
  if (remaining > 0) {
    statusTimer = setTimeout(ageStatus, remaining);
    return;
  }
  statusDeadline = null;
  const node = $('sys');
  node.children[0].className = 'dot6';
  node.children[1].textContent = node.title = 'status stale';
  if (onExpired) onExpired();
}
document.addEventListener('visibilitychange', ageStatus);

// Header NOMINAL / DEGRADED badge from an /api/status payload (null = the poll failed).
function setSystem(s, expire) {
  clearTimeout(statusTimer);
  statusDeadline = null;
  onExpired = expire;
  const node = $('sys');
  const [dot, label] = node.children;
  if (!s) {
    dot.className = 'dot6';
    label.textContent = node.title = 'status unknown';
    return;
  }
  const down = Object.values(s.results).filter((r) => r.state === 'down').length;
  dot.className = 'dot6 ' + (down ? 'bad' : 'ok');
  label.textContent = down ? 'degraded · ' + down + ' down' : 'nominal';
  node.title = Object.keys(s.results).length + ' probes · ' + down + ' down';
  if (s.off) {
    label.textContent += ' · ' + s.off + (s.off === 1 ? ' project off' : ' projects off');
    node.title += ' · ' + s.off + (s.off === 1 ? ' project off' : ' projects off');
  }
  statusDeadline = s.probed_at * 1000 + STATUS_MAX_AGE;
  ageStatus();
}

// One tab stop per result list. Native anchor focus drives both styling and Enter.
function resultNavigation(search, visible, clear, flush = () => {}) {
  function sync() {
    const rows = visible();
    const current = rows.includes(document.activeElement) ? document.activeElement : rows[0];
    for (const row of rows) row.tabIndex = row === current ? 0 : -1;
  }
  document.addEventListener('focusin', e => {
    if (visible().includes(e.target)) sync();
  }, {signal: pageSignal});
  document.addEventListener('keydown', e => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return;
    const active = document.activeElement;
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName);
    if (e.key === '/' && !typing) {
      e.preventDefault();
      search.focus();
      search.select();
    } else if (e.key === 'Escape') {
      if (search.value) {
        search.value = '';
        clear();
      }
      search.blur();
    } else if (e.key === 'Enter' && active === search) {
      e.preventDefault();
      flush();
      const first = visible()[0];
      first?.focus();
      first?.click();
    } else if (!typing || active === search) {
      const step = e.key === 'ArrowDown' || (!typing && e.key === 'j') ? 1
        : e.key === 'ArrowUp' || (!typing && e.key === 'k') ? -1 : 0;
      if (!step) return;
      e.preventDefault();
      flush();
      const rows = visible();
      rows[Math.max(0, Math.min(rows.length - 1, rows.indexOf(active) + step))]?.focus();
    }
  }, {signal: pageSignal});
  return sync;
}

function motion() {
  const fine = matchMedia('(hover: hover) and (pointer: fine)');
  const active = new Set();
  let frame = 0, last = 0;
  const clamp = v => Math.max(-1, Math.min(1, v));

  // Only moving surfaces participate. Stop the shared clock once they settle.
  function target(item, x, y, lift = 0) {
    Object.assign(item, { tx: x, ty: y, tl: lift });
    active.add(item);
    if (!frame) frame = requestAnimationFrame(tick);
  }

  function tick(now) {
    const dt = last ? Math.min(48, now - last) : 16;
    last = now;
    for (const item of active) {
      const ease = 1 - Math.exp(-dt / item.time);
      let done = true;
      for (const key of ['x', 'y', 'l']) {
        const goal = item['t' + key];
        const delta = goal - item[key];
        if (Math.abs(delta) < .001) item[key] = goal;
        else {
          item[key] += delta * ease;
          done = false;
        }
      }
      item.draw(item.x, item.y, item.l, item.rect);
      if (done) active.delete(item);
    }
    frame = active.size ? requestAnimationFrame(tick) : 0;
    if (!frame) last = 0;
  }

  const translate = (x, y) => x || y ? `translate(${x}px,${y}px)` : '';
  const backdrop = document.querySelector('.backdrop');
  const syncDrift = () => backdrop?.classList.toggle('paused', document.hidden);
  document.addEventListener('visibilitychange', syncDrift);
  syncDrift();

  const layers = [...document.querySelectorAll('.backdrop svg')];
  const sky = {
    x: 0, y: 0, l: 0, time: 88,
    draw(x, y) {
      layers.forEach((layer, i) => {
        const depth = (i + 1) * .78;
        layer.style.transform = translate(-x * depth, -y * depth * .55);
      });
    }
  };
  const enabled = e => fine.matches && e.pointerType !== 'touch';
  window.addEventListener('pointermove', e => {
    if (enabled(e)) target(sky, 2 * e.clientX / innerWidth - 1, 2 * e.clientY / innerHeight - 1);
  });

  const hovered = new Set();
  function track(el, time, draw) {
    const item = { x: 0, y: 0, l: 0, time, draw };
    let rect;
    function leave() {
      if (!hovered.delete(leave)) return;
      el.classList.remove('lit');
      target(item, 0, 0);
    }
    function move(e) {
      if (!enabled(e) || e.target.closest('button, input, select, form')) return leave();
      if (!hovered.has(leave)) {
        item.rect = rect = el.getBoundingClientRect();
        hovered.add(leave);
        el.classList.add('lit');
      }
      target(item, clamp(2 * (e.clientX - rect.left) / rect.width - 1),
                   clamp(2 * (e.clientY - rect.top) / rect.height - 1), 1);
    }
    el.addEventListener('pointerenter', move);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerleave', leave);
    el.addEventListener('pointercancel', leave);
  }

  const bound = new WeakSet();
  function bind(card, i) {
    if (bound.has(card)) return;
    bound.add(card);
    card.style.setProperty('--order', i);
    const tile = card.querySelector('.tile-visual');
    const info = card.querySelector('.card-info');
    const pane = document.createElement('span');
    pane.className = 'sheen';
    const light = pane.appendChild(document.createElement('i'));
    card.prepend(pane);
    track(card, 74, (x, y, lift, rect) => {
      card.style.transform = lift ? `perspective(950px) translateY(${-3*lift}px) rotateX(${-1.6*y}deg) rotateY(${1.8*x}deg)` : '';
      if (tile) tile.style.transform = translate(4*x, 4*y);
      if (info) info.style.transform = translate(2*x, 2*y);
      light.style.transform = translate(x * rect.width / 2, y * rect.height / 2);
    });
  }
  const surfaces = '.project-card, .clock, .qpanel, .lane, .recent, .spanel, .card, .thread, .lrow, .wrecent li';
  document.querySelectorAll(surfaces).forEach(bind);
  // Rows can arrive after an API response or be replaced by a search.
  document.addEventListener('pointerover', event => {
    if (!enabled(event)) return;
    const card = event.target.closest(surfaces);
    if (card) bind(card, 0);
  });

  function reset() {
    hovered.forEach(leave => leave());
    target(sky, 0, 0);
  }
  document.documentElement.addEventListener('pointerleave', reset);
  for (const event of ['blur', 'resize', 'scroll', 'pointercancel']) window.addEventListener(event, reset);
  fine.addEventListener('change', reset);
  document.addEventListener('routechange', reset);
}

const icons = {
  '/': 'M3 11l9-8 9 8v10h-7v-7h-4v7H3z',
  '/projects': 'M3 5h7l2 3h9v12H3z',
  '/server': 'M3 4h18v6H3zM3 14h18v6H3zM6 7h1M6 17h1',
  '/lights': 'M9 17c0-4-4-4-4-9a7 7 0 0 1 14 0c0 5-4 5-4 9zM10 21h4',
  '/threads': 'M3 4h18v13H9l-6 4zM7 9h10M7 13h6',
  '/wiki': 'M12 6Q7 3 2 5v15q5-2 10 1 5-3 10-1V5q-5-2-10 1v15',
  '/terminal': 'M4 6l6 6-6 6M13 18h7',
  '/links': 'M10 14l4-4M8 10l-4 4a4 4 0 0 0 6 6l4-4M16 14l4-4a4 4 0 0 0-6-6l-4 4',
};

function navigation() {
  for (const a of document.querySelectorAll('.nav-rail a')) {
    const path = demoPath(a.pathname);
    a.title = a.textContent;
    a.setAttribute('aria-label', a.title);
    a.classList.toggle('active', a.hasAttribute('aria-current'));
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    const glyph = document.createElementNS(svg.namespaceURI, 'path');
    glyph.setAttribute('d', icons[path] || icons['/links']);
    svg.append(glyph);
    const label = el('span', 'rail-label', a.title);
    label.setAttribute('aria-hidden', 'true');
    a.replaceChildren(svg, label);
  }
}

document.addEventListener('DOMContentLoaded', () => {
  navigation();
  const [rail] = document.querySelectorAll('.nav-rail');
  if (!rail) return;
  const marker = el('span', 'rail-marker');
  rail.prepend(marker);
  function position(animate) {
    const current = rail.querySelector('[aria-current]');
    marker.hidden = !current;
    if (!current) return;
    marker.style.transition = animate && matchMedia('(pointer: fine)').matches
      ? 'transform 280ms cubic-bezier(.2,.85,.32,1.12)' : 'none';
    marker.style.width = marker.style.height = current.offsetWidth + 'px';
    marker.style.transform = 'translate(' + current.offsetLeft + 'px,' + current.offsetTop + 'px)';
  }
  position(false);
  window.addEventListener('resize', () => position(false));
  rail.addEventListener('routechange', () => position(true));
  if (!$('offline-page') && demoPath(location.pathname) !== '/terminal') router(rail);
  motion();
});

const pages = {};
let pageSignal;

// Keep page timers and late responses scoped to the detached content on exit.
function mount(root, name) {
  const controller = new AbortController();
  const signal = pageSignal = controller.signal;
  const timers = new Set();
  const context = {
    root, signal,
    $: id => root.querySelector('#' + id),
    setSystem: (...args) => { if (!signal.aborted) setSystem(...args); },
    pollVisible: (fn, ms) => pollVisible(fn, ms, signal),
    setTimeout(fn, ms) {
      if (signal.aborted) return;
      const timer = setTimeout(() => {
        timers.delete(timer);
        fn();
      }, ms);
      timers.add(timer);
      return timer;
    },
  };
  captures = new Map();
  pages[name](context);
  renderOffline();
  return () => {
    controller.abort();
    timers.forEach(clearTimeout);
    onExpired = null;
  };
}

function router(rail) {
  const links = [...rail.querySelectorAll('a')].filter(a => demoPath(a.pathname) !== '/terminal');
  const scripts = new Map([...document.scripts].map(s => [s.src, Promise.resolve()]));
  function script(src) {
    if (!scripts.has(src)) scripts.set(src, new Promise((resolve, reject) => {
      const node = document.createElement('script');
      node.src = src;
      node.onload = resolve;
      node.onerror = reject;
      document.head.append(node);
    }));
    return scripts.get(src);
  }

  // Search controls, wiki rail and footers also belong to the page.
  function parse(doc) {
    const header = doc.querySelector('.tabbar');
    const root = doc.createElement('div');
    root.className = 'route-content';
    while (header.nextSibling) root.append(header.nextSibling);
    if (!root.querySelector('main')) throw new Error('Missing main');
    return {root, title: doc.title, token: doc.querySelector('meta[name="restart-token"]')};
  }
  const initial = parse(document);
  // Wiki tags are server-rendered. Other filters are applied by their initializer.
  const key = url => url.pathname + (demoPath(url.pathname).startsWith('/wiki') ? url.search : '');
  const cache = new Map([[key(location), Promise.resolve({...initial, root: initial.root.cloneNode(true)})]]);
  function prepare(path) {
    if (!cache.has(path)) cache.set(path, (async () => {
      const response = await fetch(path);
      if (!response.ok || response.redirected) throw new Error('Page unavailable');
      const doc = new DOMParser().parseFromString(await response.text(), 'text/html');
      if (doc.querySelector('meta[name="offline-shell"]')) disconnected();
      if (doc.getElementById('offline-page')) throw new Error('Page unavailable');
      await Promise.all([...doc.scripts].map(s => script(new URL(s.getAttribute('src'), document.baseURI).href)));
      return parse(doc);
    })().catch(error => { cache.delete(path); throw error; }));
    return cache.get(path);
  }
  const pageName = path => path.split('/')[1] || 'home';
  let root = initial.root;
  document.body.append(root);
  let dispose = mount(root, pageName(demoPath(location.pathname)));
  let generation = 0;
  async function visit(url, push, refreshing = false) {
    const id = ++generation;
    try {
      const page = await prepare(key(url));
      if (generation !== id) return;
      const next = document.importNode(page.root, true);
      const swap = () => {
        if (generation !== id) return;
        dispose();
        if (push) history.pushState(null, '', url);
        root.replaceWith(next);
        root = next;
        document.title = page.title;
        if (page.token) {
          document.querySelector('meta[name="restart-token"]')?.remove();
          document.head.append(page.token.cloneNode());
        }
        for (const a of links) {
          const current = demoPath(a.pathname) === '/' + demoPath(url.pathname).split('/')[1];
          a.classList.toggle('active', current);
          if (current) a.setAttribute('aria-current', 'page');
          else a.removeAttribute('aria-current');
        }
        rail.dispatchEvent(new Event('routechange', {bubbles: true}));
        dispose = mount(root, pageName(demoPath(url.pathname)));
        if (push) scrollTo(0, 0);
      };
      if (document.startViewTransition) await document.startViewTransition(swap).updateCallbackDone;
      else swap();
    } catch {
      if (generation !== id) return;
      if (refreshing) disconnected();
      else location.assign(url.href);
    }
  }

  for (const a of links) {
    const warm = () => prepare(a.pathname).catch(() => {});
    a.addEventListener('mouseover', warm);
    a.addEventListener('focus', warm);
    a.addEventListener('click', e => {
      if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      visit(new URL(a.href), true);
    });
  }
  window.addEventListener('dashboard-online', () => {
    cache.clear();
    visit(new URL(location.href), false, true);
  });
  window.addEventListener('popstate', () => visit(new URL(location.href), false));
  const idle = window.requestIdleCallback?.bind(window) || (fn => setTimeout(fn, 500));
  idle(() => links.forEach(a => prepare(a.pathname).catch(() => {})));
}
