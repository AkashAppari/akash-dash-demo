'use strict';
// Pure filter/sort for the Links tab: no DOM, so tests/test_links.py can run it under node.

const VERDICTS = ['adopted', 'adopt', 'maybe', 'skip', 'reference'];
const THEMES = ['ui-design', 'agent-skills', 'trading', 'homelab-infra', 'local-models', 'hermes', 'hardware', 'misc'];

function effectiveVerdict(l) {
  return l.adopted || l.tags.includes('adopted') ? 'adopted' : l.verdict;
}

// f = {v, t, tag, q}; empty values match everything.
function matchLink(l, f) {
  if (f.v && effectiveVerdict(l) !== f.v) return false;
  if (f.t && l.theme !== f.t) return false;
  if (f.tag && !l.tags.includes(f.tag)) return false;
  const q = (f.q || '').trim().toLowerCase();
  return !q || [l.url, l.label, l.what, l.why].join('\n').toLowerCase().includes(q);
}

// Stable (Array.prototype.sort is), needs_review rows always last.
function sortLinks(links, by) {
  const key = {
    new: (a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0),
    old: (a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0),
    theme: (a, b) => THEMES.indexOf(a.theme) - THEMES.indexOf(b.theme),
    verdict: (a, b) => VERDICTS.indexOf(effectiveVerdict(a)) - VERDICTS.indexOf(effectiveVerdict(b)),
  }[by] || (() => 0);
  return [...links].sort((a, b) => (a.needs_review - b.needs_review) || key(a, b));
}

function countBy(links, get) {
  const n = new Map();
  for (const l of links) for (const k of [].concat(get(l))) n.set(k, (n.get(k) || 0) + 1);
  return n;
}

if (typeof module !== 'undefined') module.exports = { effectiveVerdict, matchLink, sortLinks, countBy, VERDICTS, THEMES };
