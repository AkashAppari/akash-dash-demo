// Only static route documents and known JSON files can reach the network.
(() => {
  const read = window.fetch.bind(window);
  // Freeze the export's relative base before the router changes the URL.
  const base = document.querySelector('base');
  const mount = new URL(base.getAttribute('href'), location.origin + location.pathname).pathname;
  base.href = mount;
  const mounted = path => mount + path.replace(/^\//, '');
  const appPath = path => path.startsWith(mount) ? '/' + path.slice(mount.length) : path;
  window.demoPath = path => appPath(path).replace(/\/(index\.html)?$/, '') || '/';

  for (const method of ['pushState', 'replaceState']) {
    const update = history[method].bind(history);
    history[method] = (state, title, target) => {
      if (target == null) return update(state, title);
      const url = new URL(target, location.href);
      if (url.origin === location.origin) url.pathname = mounted(appPath(url.pathname));
      return update(state, title, url);
    };
  }

  // Keep relative times on the sample day while the real clock renderer ticks.
  const NativeDate = Date;
  const start = performance.now();
  window.Date = class extends NativeDate {
    static now() { return Math.floor(1798711200000 + performance.now() - start); }
    constructor(...args) { super(...(args.length ? args : [Date.now()])); }
  };

  const message = 'Sample data only. Changes are disabled.';
  const denied = () => Response.json({error: message}, {status: 403});
  const files = new Map();
  function fixture(name) {
    if (!files.has(name)) files.set(name, read(mounted('data/' + name + '.json'), {redirect: 'error'}).then(r => r.json()));
    return files.get(name);
  }

  // xterm still owns rendering, input batching, resizing and scrollback.
  const streams = new Map();
  window.EventSource = class extends EventTarget {
    constructor(url) {
      super();
      const u = new URL(url, location.href);
      if (u.origin !== location.origin || appPath(u.pathname) !== '/api/terminal/stream') throw Error(message);
      this.id = u.searchParams.get('id');
      streams.set(this.id, this);
      fixture('terminal').then(({lines}) => {
        if (streams.get(this.id) === this) this.write(lines.join('\r\n') + '\r\nSample data · guest $ ');
      });
    }
    write(text) {
      const b64 = btoa(String.fromCharCode(...new TextEncoder().encode(text)));
      this.onmessage?.({data: JSON.stringify({b64})});
    }
    close() { streams.delete(this.id); }
  };

  window.fetch = async (input, options = {}) => {
    const url = new URL(input.url || input, location.href);
    const p = demoPath(url.pathname);
    const method = options.method || input.method || 'GET';
    if (url.origin !== location.origin) return denied();
    if (method === 'POST' && p === '/api/terminal/input') {
      const {id, data_b64} = JSON.parse(options.body);
      const text = new TextDecoder().decode(Uint8Array.from(atob(data_b64), c => c.charCodeAt(0)));
      streams.get(id)?.write(text.replace(/\x1b\[[A-D]/g, '').replace(/\x7f/g, '\b \b')
        .replace(/[\r\n\x03]/g, '\r\nSample data · guest $ ').replace(/[\x00-\x07\x0b\x0c\x0e-\x1f]/g, ''));
      return Response.json({ok: true});
    }
    if (method === 'POST' && p === '/api/terminal/resize') return Response.json({ok: true});
    if (method === 'POST' && p === '/api/lights') {
      const room = JSON.parse(options.body).room;
      const state = await fixture(room === 'bedroom' ? 'bedroom' : 'living');
      return Response.json({...state, error: message, error_source: 'command'});
    }
    if (method !== 'GET') return denied();
    if (/^\/(projects|threads|wiki(\/note-[0-7])?|server|lights|links|terminal)?$/.test(p))
      return read(mounted(p === '/' ? 'index.html' : p + '/index.html'), {redirect: 'error'});
    const name = p.slice(5);
    if (p === '/healthz') return Response.json(await fixture('healthz'));
    if (!p.startsWith('/api/')) return denied();
    if (name === 'lights') return Response.json(await fixture(url.searchParams.get('room') === 'bedroom' ? 'bedroom' : 'living'));
    if (name === 'wiki/search') {
      const q = url.searchParams.get('q') || '';
      const {pages} = await fixture('wiki');
      return Response.json({q, hits: pages.filter(p => p.snippet.toLowerCase().includes(q.toLowerCase()))});
    }
    if (['visualiser/status', 'vnc/status', 'terminal/status'].includes(name))
      return Response.json(await fixture(name.split('/')[0]));
    if (!/^(home|quota|news|activity|projects|status|missing|linkcheck|wiki|threads|links|server|tailscale|pipeline|local-ai)$/.test(name))
      return denied();
    const data = await fixture(name);
    if (name === 'status') return Response.json({...data, probed_at: Math.floor(Date.now() / 1000)});
    if (name === 'server' && url.searchParams.get('host') === 'bench') return Response.json({...data, ...await fixture('bench')});
    return Response.json(data);
  };

  document.addEventListener('click', event => {
    if (!event.target.closest('#new-shell,#lock,#visualiser-action,#vnc-action,a[href="#sample"],#controls button:not([data-room],[data-aim])')) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const marker = document.getElementById('sample');
    marker.textContent = 'SAMPLE DATA · READ ONLY';
    setTimeout(() => marker.textContent = 'SAMPLE DATA', 1800);
  }, true);
})();
