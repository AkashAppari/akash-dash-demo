'use strict';

pages['links'] = function ({root, $, signal, pollVisible, setTimeout, setSystem}) {
// Links tab: /api/links rendered as a dense, filterable list. Filters live in the URL. Uses shared.js + links-core.js.

const DOT = { 'ui-design': 'live', 'agent-skills': 'week', trading: 'credit', 'homelab-infra': 'up' };
const params = new URLSearchParams(location.search);
const f = { v: params.get('v') || '', t: params.get('t') || '', tag: params.get('tag') || '', q: params.get('q') || '' };
const q = $('q');
const sort = $('sort');
let all = [];
let doc = null;
const chips = [];
let timer;
const syncRows = resultNavigation(q, () => [...root.querySelectorAll('.lrow')], applySearch, flushSearch);

q.value = f.q;
sort.value = ['new', 'old', 'theme', 'verdict'].includes(params.get('s')) ? params.get('s') : 'new';

getJSON('/api/links').then(load, (e) => load({ available: false, reason: e.message }));
getJSON('/api/status').then(setSystem, () => setSystem(null));

function load(d) {
  if (!d.available) {
    $('empty').textContent = 'links not enriched yet — run tools/enrich_links.py' + (d.reason ? ' (' + d.reason + ')' : '');
    for (const id of ['f-v', 'f-t', 'f-tag']) $(id).append(chip('All', null, true, true));
    q.disabled = sort.disabled = true;
    $('foot').textContent = 'no data';
    return;
  }
  doc = d;
  all = d.links;
  buildFilters();
  render();
}

function chip(text, n, pressed, disabled, onClick) {
  const b = el('button', 'chip', text);
  b.type = 'button';
  b.setAttribute('aria-pressed', String(pressed));
  b.disabled = !!disabled;
  if (n != null) b.append(el('span', 'n', n));
  if (onClick) b.addEventListener('click', onClick);
  return b;
}

function chipRow(id, key, counts, order, total, lead) {
  const row = [];
  for (const value of ['', ...order]) {
    const count = value ? counts.get(value) : total;
    if (value && !count) continue;
    const button = chip(value || 'All', count, f[key] === value, false,
      () => set(key, f[key] === value ? '' : value));
    chips.push({button, key, value});
    row.push(button);
  }
  $(id).replaceChildren(...(lead ? [el('span', 'caps lchips-lead', lead)] : []), ...row);
}

function set(key, val) {
  f[key] = val;
  render();
}

function syncURL() {
  const p = new URLSearchParams();
  for (const k of ['v', 't', 'tag', 'q']) if (f[k]) p.set(k, f[k]);
  if (sort.value !== 'new') p.set('s', sort.value);
  if (!signal.aborted) history.replaceState(null, '', p.toString() ? '?' + p : location.pathname);
}

function buildFilters() {
  const verdicts = countBy(all, effectiveVerdict);
  const themes = countBy(all, (l) => l.theme);
  const tags = countBy(all, (l) => l.tags);
  const topTags = [...tags.keys()].filter((t) => t !== 'adopted')
    .sort((a, b) => tags.get(b) - tags.get(a) || (a < b ? -1 : 1)).slice(0, 12);
  if (tags.has('adopted')) topTags.unshift('adopted');
  chipRow('f-v', 'v', verdicts, VERDICTS, all.length, all.length + ' links');
  chipRow('f-t', 't', themes, THEMES, all.length, 'theme');
  chipRow('f-tag', 'tag', tags, topTags, all.length, 'tags');
}

function render() {
  if (!doc) return;
  for (const {button, key, value} of chips) button.setAttribute('aria-pressed', String(f[key] === value));
  const shown = sortLinks(all.filter((l) => matchLink(l, f)), sort.value);
  $('rows').replaceChildren(...shown.map(row));
  $('empty').hidden = shown.length > 0;
  $('empty').textContent = 'no links match';
  $('foot').textContent = 'showing ' + shown.length + ' of ' + all.length + ' · generated ' + ago(doc.generated_at) + ' · ' + doc.model;
  if (doc.reason) $('foot').textContent += ' · ' + doc.reason;
  syncRows();
  syncURL();
}

function row(l) {
  const verdict = effectiveVerdict(l);
  const a = newTabLink('lrow', l.url);
  a.title = [l.why, l.line].filter(Boolean).join('\n') || l.url;
  if (l.needs_review) a.title += '\nneeds review: ' + (l.error || 'model gave no answer');
  const dot = el('span', 'ldot ' + (DOT[l.theme] || ''));
  dot.title = l.theme;
  const tags = el('span', 'ltags');
  tags.append(...l.tags.slice(0, 3).map((t) => el('span', t === 'adopted' ? 'ltag adopted' : 'ltag', t)));
  if (l.needs_review) tags.append(el('span', 'ltag review', 'review'));
  a.append(el('span', 'ldate', l.date), dot, el('span', 'llabel', l.label), el('span', 'lwhat', l.what || l.url),
    tags, el('span', 'lpill ' + verdict, verdict));
  const li = el('li');
  li.append(a);
  return li;
}

function ago(ts) {
  const s = Math.max(0, Date.now() / 1000 - ts);
  return s < 60 ? 'just now' : s < 3600 ? Math.round(s / 60) + 'm ago' : s < 86400 ? Math.round(s / 3600) + 'h ago' : Math.round(s / 86400) + 'd ago';
}

function applySearch() {
  clearTimeout(timer);
  timer = null;
  set('q', q.value);
}

function flushSearch() {
  if (timer != null) applySearch();
}

q.addEventListener('input', () => {
  clearTimeout(timer);
  timer = setTimeout(applySearch, 150);
});
q.addEventListener('blur', flushSearch);
sort.addEventListener('change', render);
};
