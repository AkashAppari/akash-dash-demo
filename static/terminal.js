(() => {
  'use strict';
  const byId = id => document.getElementById(id);
  const gate = byId('gate'), workspace = byId('workspace'), screen = byId('console');
  const codeField = byId('passcode'), message = byId('message');
  const start = byId('new-shell'), lock = byId('lock');
  const chips = [...byId('hosts').querySelectorAll('.chip')];
  const open = {}; // host -> session info, so switching back reattaches
  let current, countdown, hosts = [], generation = 0;
  let phase = 'locked';

  const keys = byId('terminal-keys');
  const sequences = {esc: '\x1b', tab: '\t', interrupt: '\x03',
    left: '\x1b[D', up: '\x1b[A', down: '\x1b[B', right: '\x1b[C'};
  keys.onpointerdown = event => event.preventDefault();
  keys.onclick = event => {
    const data = sequences[event.target.dataset.key];
    if (phase !== 'live' || !data) return;
    current.term.input(data, true);
    current.term.focus();
  };

  function transition(next) {
    phase = next;
    start.disabled = phase === 'starting';
    for (const chip of chips) {
      chip.setAttribute('aria-busy', String(start.disabled && chip.dataset.host === host));
    }
  }
  let host = sessionStorage.getItem('terminal-host') || 'studio';
  if (!chips.some(c => c.dataset.host === host)) host = 'studio';

  function pick(id) {
    host = id;
    sessionStorage.setItem('terminal-host', id);
    for (const chip of chips) chip.setAttribute('aria-pressed', String(chip.dataset.host === id));
  }
  pick(host);

  async function api(action, body, keepalive = false) {
    if (body && offline) throw new Error('Unavailable offline');
    const response = await fetch('/api/terminal/' + action, body ? {
      method: 'POST', headers: {'Content-Type': 'application/json', 'X-Requested-With': 'akash-dash'},
      body: JSON.stringify(body), keepalive
    } : {cache: 'no-store'});
    if (!response.ok) throw response;
    return response.json();
  }

  function dispose() {
    const session = current;
    current = null;
    if (!session) return;
    delete open[session.key];
    session.source?.close();
    session.cancel();
    session.resize.disconnect();
    session.styles.disconnect();
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter(sheet => sheet !== session.sheet);
    session.term.dispose();
    screen.replaceChildren();
  }

  function locked(text = '') {
    dispose();
    for (const key in open) delete open[key];
    generation++;
    transition('locked');
    workspace.hidden = true;
    gate.hidden = false;
    message.textContent = text;
    codeField.value = '';
    codeField.focus();
  }

  function error(e) {
    if (e.status === 429) {
      let seconds = Number(e.headers.get('Retry-After')) || 300;
      locked();
      const update = () => {
        message.textContent = seconds ? 'Try again in ' + seconds-- + 's' : '';
        if (message.textContent) countdown = setTimeout(update, 1000);
      };
      update();
    } else if (e.status === 503 || e.status === 501) {
      locked(e.status === 501 ? 'Terminal requires POSIX.' : 'Terminal unavailable.');
    } else if (e.status === 409) {
      locked('Two shells are already open. Close one and reload.');
    } else {
      locked('Connection lost. Unlock to reconnect.');
    }
  }

  function render(key, reuse) {
    transition('starting');
    const target = hosts.find(h => h.id === key);
    const label = chips.find(c => c.dataset.host === key).textContent;
    const name = (target?.shell || (key === 'bench' ? 'powershell' : 'bash')) + ' on ' + label;
    const line = reuse ? 'reattached to ' + name : 'starting ' + name + '\u2026';
    const term = new Terminal({fontSize: 14, fontFamily: 'ui-monospace, monospace',
      theme: {background: '#070c18', foreground: '#e9eef8'}});
    gate.hidden = true;
    workspace.hidden = false;
    byId('identity').textContent = line;

    // xterm's DOM renderer generates cell dimensions and palette rules at runtime.
    // Apply those renderer rules via CSSOM under the dashboard's strict style-src.
    const sheet = new CSSStyleSheet();
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    const styles = new MutationObserver(records => {
      if (records.some(r => r.target.nodeName === 'STYLE')) {
        sheet.replaceSync([...screen.querySelectorAll('.xterm-screen > style')]
          .map(node => node.textContent).join('\n'));
      }
    });
    styles.observe(screen, {childList: true, subtree: true});
    term.open(screen);
    term.write('\r\n\x1b[2m' + line + '\x1b[0m');
    const session = current = {key, reuse, term, styles, sheet, flush, cancel: () => clearTimeout(timer)};
    let queue = Promise.resolve();
    function send(action, payload) {
      queue = queue.then(async () => {
        if (current !== session || !session.id) return;
        try {
          await api(action, {id: session.id, ...payload});
        } catch (e) {
          if (current !== session || !session.id) return;
          if (e.status === 401) return error(e);
          if (action === 'input' || e.status === 404) {
            session.id = null;
            if (!session.leaving && session.retry) switchShell(key, 'recover');
            else exited(session);
          } else exited(session);
        }
      });
    }
    // Coalesce keystrokes: one POST per burst instead of one round trip per key.
    let pending = '', timer = null, first = 0;
    function flush(keepalive = false) {
      clearTimeout(timer);
      timer = null;
      const bytes = new TextEncoder().encode(pending);
      pending = '';
      for (let i = 0; i < bytes.length; i += 16384) {
        const payload = {data_b64: btoa(String.fromCharCode(...bytes.subarray(i, i + 16384)))};
        if (keepalive) api('input', {id: session.id, ...payload}, true).catch(() => {});
        else send('input', payload);
      }
    }
    session.drain = () => {
      session.leaving = true;
      term.options.disableStdin = true;
      flush();
      return queue;
    };
    term.onData(data => {
      if (offline || session !== current || !session.id) return;
      if (!pending) first = Date.now();
      pending += data;
      // Enter, newline, Tab, Ctrl-C, Ctrl-D or a lone Esc act on their own: send now.
      if (/[\r\n\t\x03\x04]/.test(data) || data === '\x1b') return flush();
      clearTimeout(timer);
      timer = setTimeout(flush, Math.max(0, Math.min(35, first + 50 - Date.now())));
    });
    function fit() {
      if (current !== session || !session.id) return;
      const rect = screen.querySelector('.xterm-screen').getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const cols = Math.max(2, Math.floor((screen.clientWidth - 16) * term.cols / rect.width));
      const rows = Math.max(1, Math.floor(screen.clientHeight * term.rows / rect.height));
      term.resize(cols, rows);
      send('resize', {cols, rows});
    }
    session.resize = new ResizeObserver(fit);
    session.fit = fit;
    term.options.disableStdin = true;
    term.focus();
    return session;
  }

  function exited(session) {
    if (current !== session || phase === 'exited') return;
    session.source?.close();
    session.resize.disconnect();
    session.cancel();
    session.id = null;
    delete open[session.key];
    session.term.options.disableStdin = true;
    session.term.write('\r\n[shell exited — press New shell]');
    byId('identity').textContent = 'shell exited';
    transition('exited');
  }

  function attach(session, info) {
    const {term, key} = session;
    open[key] = info;
    session.info = info;
    session.id = info.id;
    const source = session.source = new EventSource('/api/terminal/stream?id=' + encodeURIComponent(info.id));
    session.resize.observe(screen);
    document.fonts.ready.then(session.fit);
    term.options.disableStdin = false;
    term.focus();
    source.onmessage = event => {
      if (current !== session || !session.id) return;
      const raw = atob(JSON.parse(event.data).b64);
      if (!raw.length) return;
      if (phase === 'starting') {
        term.write(session.reuse ? '\r\n' : '\x1b[2J\x1b[H');
        byId('identity').textContent = info.shell + ' · ' + info.user + '@' + info.host;
        session.retry = true;
        transition('live');
      }
      term.write(Uint8Array.from(raw, c => c.charCodeAt(0)));
    };
    source.addEventListener('exit', () => exited(session));
    source.onerror = () => {
      if (current !== session || session.leaving || !session.id) return;
      if (!session.retry || !session.reuse || phase !== 'starting') return exited(session);
      source.close();
      session.id = null;
      switchShell(key, 'recover');
    };
  }

  function sync(status, previous) {
    hosts = status.hosts || [];
    if (previous && status.sessions.includes(previous.id)) open[previous.key] = previous.info;
    for (const key in open) if (!status.sessions.includes(open[key].id)) delete open[key];
    for (const id of status.sessions) {
      const info = status.session_info?.[id];
      if (info) open[info.key] = {...info, id};
    }
    const last = hosts.find(h => h.shell === status.shell);
    if (!status.session_info && last && status.sessions.length) {
      open[last.id] = {...status, id: status.sessions.at(-1)};
    }
  }

  // Serialize session creation so rapid switches cannot allocate duplicate shells.
  let switching = Promise.resolve();
  function switchShell(key, mode = 'switch', initial) {
    const token = generation;
    switching = switching.then(async () => {
      if (token !== generation) return;
      const previous = current;
      if (previous) await previous.drain();
      if (token !== generation) return;
      dispose();
      pick(key);
      transition('starting');
      try {
        const status = initial || await api('status');
        if (token !== generation) return;
        if (!status.unlocked) return locked();
        sync(status, previous);
        if (mode === 'restart' && open[key]) {
          const {id} = open[key];
          delete open[key];
          await api('close', {id}).catch(e => { if (e.status !== 404) throw e; });
          if (token !== generation) return;
        }
        // Only reuse IDs confirmed by status. A successful POST creates a new stream.
        const session = render(key, Boolean(open[key]));
        session.retry = mode !== 'recover';
        const info = open[key] || await api('session', {host: key});
        if (token !== generation) return;
        attach(session, info);
      } catch (e) {
        if (token === generation) error(e);
      }
    });
    return switching;
  }

  byId('unlock').onsubmit = async event => {
    event.preventDefault();
    clearTimeout(countdown);
    codeField.disabled = true;
    try {
      await api('unlock', {passcode: codeField.value});
      codeField.value = '';
      await switchShell(host);
    } catch (e) {
      if (e.status === 401) locked('Wrong passcode.');
      else error(e);
    } finally {
      codeField.disabled = false;
      if (!gate.hidden) codeField.focus();
    }
  };
  start.onclick = () => switchShell(host, 'restart');
  for (const chip of chips) chip.onclick = () => switchShell(chip.dataset.host);
  lock.onclick = async () => {
    generation++;
    start.disabled = lock.disabled = true;
    try {
      await api('lock', {});
      locked();
    } catch {
      locked('Lock could not be confirmed. Reload to check.');
    } finally {
      start.disabled = lock.disabled = false;
    }
  };
  window.addEventListener('pagehide', () => {
    generation++;
    current?.flush(true);
    dispose();
  });
  window.addEventListener('pageshow', event => { if (event.persisted) location.reload(); });
  window.addEventListener('dashboard-offline', () => {
    locked('Unavailable offline');
  });
  function refreshStatus() {
    if (offline) return locked('Unavailable offline');
    message.textContent = '';
    api('status').then(status => {
      if (offline) return;
      if (!status.enabled) {
        locked('Terminal disabled. No valid passcode configured.');
        codeField.disabled = byId('unlock').querySelector('button').disabled = true;
        return;
      }
      for (const {id, label} of status.hosts || []) {
        const chip = chips.find(c => c.dataset.host === id);
        if (chip) chip.textContent = label;
      }
      if (status.unlocked) {
        const last = status.sessions.length && status.hosts.find(h => h.shell === status.shell);
        return switchShell(last?.id || host, 'switch', status);
      }
    }).catch(error);
  }
  window.addEventListener('dashboard-online', refreshStatus);
  refreshStatus();
})();
