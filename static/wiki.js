'use strict';

pages['wiki'] = function ({root, $, signal, pollVisible, setTimeout, setSystem}) {
// Wiki rail: instant filter over /api/wiki, debounced body search, j/k/Enter selection. Uses shared.js.

const fold = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const q = $('wq');
const rows = [...root.querySelectorAll('#wgroups .wrow')];
const hay = new Map(rows.map((r) => [r.dataset.slug, fold(r.textContent)])); // replaced by /api/wiki below
let timer, generation = 0;
const syncRows = resultNavigation(q, visibleRows, filter);

function announce(message = '') {
  syncRows();
  $('wcount').textContent = visibleRows().length + ' results' + message;
}

announce();
getJSON('/api/wiki').then((d) => {
  for (const p of d.pages) hay.set(p.slug, fold([p.title, ...p.tags, p.summary].join('\n')));
  filter();
}).catch(() => {});
getJSON('/api/status').then(setSystem, () => setSystem(null));

function visibleRows() {
  return [...root.querySelectorAll('.wrail .wrow')].filter((r) => r.offsetParent !== null);
}

function filter() {
  const term = fold(q.value.trim());
  for (const g of root.querySelectorAll('#wgroups .wgroup')) {
    let n = 0;
    for (const r of g.querySelectorAll('.wrow')) {
      const show = !term || (hay.get(r.dataset.slug) || '').includes(term);
      r.parentElement.hidden = !show;
      n += show;
    }
    g.hidden = n === 0;
    g.querySelector('.n').textContent = n;
  }
  clearTimeout(timer);
  const id = ++generation;
  $('wtext').hidden = true;
  $('wtext').querySelector('.wlist').replaceChildren();
  announce(term.length >= 3 ? ' · searching text…' : '');
  if (term.length >= 3) timer = setTimeout(() => searchText(q.value.trim(), id), 250);
}

async function searchText(term, id) {
  let d;
  try {
    d = await getJSON('/api/wiki/search?q=' + encodeURIComponent(term));
    if (d.error || !Array.isArray(d.hits)) throw new Error();
  } catch {
    if (id === generation) announce(' · text search failed');
    return;
  }
  if (id !== generation) return; // a newer query is in flight
  const shown = new Set(visibleRows().map((r) => r.dataset.slug));
  const hits = d.hits.filter((h) => !shown.has(h.slug));
  const list = $('wtext').querySelector('.wlist');
  list.replaceChildren(...hits.map((h) => {
    const a = el('a', 'wrow');
    a.href = '/wiki/' + encodeURIComponent(h.slug);
    a.dataset.slug = h.slug;
    a.append(el('span', 'wrow-t', h.title), el('span', 'wrow-s', h.snippet));
    a.title = h.snippet;
    const li = el('li');
    li.append(a);
    return li;
  }));
  $('wtext').querySelector('.n').textContent = hits.length;
  $('wtext').hidden = hits.length === 0;
  announce();
}

q.addEventListener('input', filter);
};
