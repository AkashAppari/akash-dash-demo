'use strict';

pages['threads'] = function ({root, $, signal, pollVisible, setTimeout, setSystem}) {

const search = $('q');
const fold = s => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const rows = [];
const sync = resultNavigation(search, () => rows.filter(a => a.offsetParent !== null), render);
let inventory;

function render() {
  if (!inventory?.ok) return;
  const query = fold(search.value.trim());
  const groups = new Map();
  rows.length = 0;
  for (const t of inventory.threads) {
    const project = inventory.project_names[t.project];
    const channel = '#' + t.parent_name;
    const label = t.guild_name + ' · ' + channel;
    if (!fold([t.name, label, t.project, project, t.archived ? 'archived' : 'active'].join(' ')).includes(query)) continue;
    if (!groups.has(label)) groups.set(label, []);
    const row = el('div', t.archived ? 'thread archived' : 'thread');
    const link = newTabLink('thread-name', t.url, t.name);
    link.rel = 'noopener noreferrer';
    rows.push(link);
    row.append(link, el('span', 'chip', channel));
    if (project) {
      const chip = el('a', 'chip', project);
      chip.href = '/projects?q=' + encodeURIComponent(project);
      row.append(chip);
    }
    row.append(el('span', 'thread-date', (t.archived ? 'archived · ' : '') + t.created));
    groups.get(label).push(row);
  }
  $('sections').replaceChildren();
  for (const [label, items] of [...groups].sort(([a], [b]) => a.localeCompare(b))) {
    const section = el('section', 'section');
    const heading = el('h2', 'section-head', label);
    heading.append(el('span', 'n', items.length));
    section.append(heading, ...items);
    $('sections').append(section);
  }
  $('count').textContent = rows.length + ' of ' + inventory.threads.length + ' threads';
  $('empty').hidden = rows.length > 0;
  $('empty').textContent = query ? 'No matching threads' : 'No threads found';
  sync();
}

async function load() {
  try {
    inventory = await getJSON('/api/threads');
  } catch (e) {
    inventory = {error: e.message};
  }
  if (!inventory.ok) {
    $('count').textContent = '';
    $('empty').hidden = false;
    $('empty').textContent = 'Threads unavailable — ' + inventory.error;
    if (inventory.error === 'still loading from Discord') setTimeout(load, 5000);
    return;
  }
  if (inventory.refreshing) setTimeout(load, 5000);
  $('updated').textContent = inventory.error ? 'Showing cached list — ' + inventory.error
    : 'Updated ' + new Date(inventory.refreshed_at * 1000).toLocaleString();
  render();
}

search.addEventListener('input', render);
getJSON('/api/status').then(setSystem, () => setSystem(null));
load();
};
