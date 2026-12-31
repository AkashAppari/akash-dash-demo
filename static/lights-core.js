'use strict';

function readingLabel(state) {
  if (!state) return 'Loading';
  if (!state.read_at) return 'Stale · reading time unknown';
  return state.stale ? 'Stale' : 'Last reading';
}

function commonSetting(bulbs, key) {
  const value = bulbs[0]?.[key];
  return bulbs.every(b => b[key] === value) ? value : null;
}
