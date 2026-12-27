// The lab page: a terminal into the macro_gen container running on the
// visitor's own machine (ghcr.io/joyenbenitto/macro-gen-lab). The container's
// lab-server listens on 127.0.0.1:7681 and only answers this origin, with the
// token it printed at startup.
//
//   GET  /ping?t=    is it there, is the token right
//   WS   /term?t=    one bash per connection; binary frames both ways,
//                    text frames {"type":"resize",cols,rows} from here
//   GET  /export?t=  the workspace as .tar.gz

const PORT = 7681;
const XTERM = 'https://cdn.jsdelivr.net/npm/@xterm/xterm@5.5.0';
const ADDONS = [
  'https://cdn.jsdelivr.net/npm/@xterm/addon-fit@0.10.0/lib/addon-fit.js',
  'https://cdn.jsdelivr.net/npm/@xterm/addon-web-links@0.11.0/lib/addon-web-links.js',
];

const $ = (id) => document.getElementById(id);
const store = {
  get: () => { try { return sessionStorage.getItem('lab-token'); } catch { return null; } },
  set: (t) => { try { t ? sessionStorage.setItem('lab-token', t) : sessionStorage.removeItem('lab-token'); } catch {} },
};

let token = null;
let port = PORT;
const base = () => `http://127.0.0.1:${port}`;

function status(text, state = '') {
  const el = $('lab-status');
  el.textContent = text;
  el.dataset.state = state;
}

// Accepts a bare token or the whole link the container printed.
function parseToken(input) {
  const s = input.trim();
  const hash = s.includes('#') ? s.slice(s.indexOf('#') + 1) : s.includes('t=') ? s : null;
  if (hash !== null) {
    const p = new URLSearchParams(hash);
    if (p.get('p')) port = Number(p.get('p')) || PORT;
    return p.get('t');
  }
  return s;
}

// ── xterm.js, loaded on first connect ──────────────────────────────────

let xtermReady;
function loadXterm() {
  const script = (src) => new Promise((ok, fail) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = ok;
    s.onerror = () => fail(new Error(`could not load ${src}`));
    document.head.append(s);
  });
  xtermReady ??= (async () => {
    const css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = `${XTERM}/css/xterm.css`;
    document.head.append(css);
    await script(`${XTERM}/lib/xterm.js`);
    await Promise.all(ADDONS.map(script));
  })().catch((e) => { xtermReady = null; throw e; });
  return xtermReady;
}

// Terminal colours from the site's own tokens, so it follows the theme.
function theme() {
  const css = getComputedStyle(document.documentElement);
  const v = (name) => css.getPropertyValue(name).trim();
  return {
    background: v('--code-bg'),
    foreground: v('--text'),
    cursor: v('--signal'),
    cursorAccent: v('--code-bg'),
    selectionBackground: v('--accent-bg-hover'),
    black: v('--text-muted'),
    brightBlack: v('--text-muted'),
    blue: v('--syn-keyword'),
    brightBlue: v('--accent'),
    cyan: v('--syn-type'),
    brightCyan: v('--syn-type'),
    green: v('--syn-string'),
    brightGreen: v('--success'),
    yellow: v('--syn-number'),
    brightYellow: v('--warning'),
    red: v('--signal'),
    brightRed: v('--signal'),
    magenta: v('--syn-function'),
    brightMagenta: v('--syn-function'),
    white: v('--text-secondary'),
    brightWhite: v('--text'),
  };
}

// ── Terminal tabs ──────────────────────────────────────────────────────

const tabs = [];
let active = null;
let counter = 0;

// ── Layout: auto width, minimize, maximize, scrollbar ──────────────────

const MAX_COLS = 400;  // the widest the terminal grows on its own
const STEP = 20;       // it grows in steps, so typing a long command doesn't resize on every key
const LOOKBACK = 1500; // rows of recent output that count when deciding how wide to be
const desk = $('lab-desk');
const btnMin = $('lab-min');
const btnMax = $('lab-max');
const vbar = $('lab-vbar');
const vthumb = $('lab-vthumb');
let layout = 'normal'; // 'normal' | 'min' | 'max'

const svg = (path) => `<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${path}</svg>`;
const ICON = {
  min: svg('<path d="M3.5 10 8 5.5 12.5 10"/>'),                                           // collapse
  expand: svg('<path d="M3.5 6 8 10.5 12.5 6"/>'),                                         // show again
  max: svg('<path d="M9.5 2.5h4v4M6.5 13.5h-4v-4M13.5 2.5 9 7M2.5 13.5 7 9"/>'),           // corners out
  restore: svg('<path d="M13.5 6.5h-4v-4M2.5 9.5h4v4M9.5 6.5l4-4M6.5 9.5l-4 4"/>'),        // corners in
};

// The longest logical line in the recent output, in columns. A line that wrapped
// is several rows joined, and every row but the last is a full row wide.
function longestLine(term) {
  const buf = term.buffer.active;
  let longest = 0;
  let chain = 0;
  for (let y = Math.max(0, buf.length - LOOKBACK); y < buf.length; y++) {
    const line = buf.getLine(y);
    if (!line) continue;
    chain = line.isWrapped ? chain + 1 : 0;
    longest = Math.max(longest, chain * term.cols + line.translateToString(true).length);
  }
  return longest;
}

// Fits a terminal to its box, but never narrower than the width its output wants.
function fitTab(tab) {
  if (!tab.screen.offsetWidth) return; // hidden or minimized: nothing to measure
  const dims = tab.fit.proposeDimensions();
  if (!dims || !Number.isFinite(dims.cols) || !Number.isFinite(dims.rows)) return;
  tab.fitCols = dims.cols;
  const cols = Math.max(dims.cols, tab.wantCols);
  if (cols !== tab.term.cols || dims.rows !== tab.term.rows) tab.term.resize(cols, dims.rows);
  renderBar();
}

// Widens for a line that doesn't fit; goes back to the window width when none needs it.
function evaluateWidth(tab) {
  if (tab.term.buffer.active.type !== 'normal') return; // full-screen programs size themselves
  const need = longestLine(tab.term);
  const want = need > tab.fitCols ? Math.min(MAX_COLS, Math.ceil((need + 1) / STEP) * STEP) : 0;
  if (want === tab.wantCols) return;
  tab.wantCols = want;
  if (tab === active) fitTab(tab);
}

// The vertical scrollbar is drawn here, outside the box that scrolls sideways, so it stays
// at the right edge. (xterm's own lives inside that box and would slide away with it.)
function renderBar() {
  const term = active?.term;
  const buf = term?.buffer.active;
  const max = buf ? buf.length - term.rows : 0;
  if (!term || max <= 0 || buf.type !== 'normal') { vbar.hidden = true; return; }
  vbar.hidden = false;
  const track = vbar.clientHeight;
  const thumb = Math.max(28, Math.round((track * term.rows) / buf.length));
  vthumb.style.height = `${thumb}px`;
  vthumb.style.transform = `translateY(${Math.round(((track - thumb) * buf.viewportY) / max)}px)`;
}

let drag = null;
vthumb.addEventListener('pointerdown', (e) => {
  if (!active) return;
  drag = { y: e.clientY, top: active.term.buffer.active.viewportY };
  vthumb.setPointerCapture(e.pointerId);
  e.preventDefault();
});
vthumb.addEventListener('pointermove', (e) => {
  if (!drag || !active) return;
  const { term } = active;
  const max = term.buffer.active.length - term.rows;
  const room = vbar.clientHeight - vthumb.offsetHeight;
  if (room > 0) term.scrollToLine(Math.max(0, Math.min(max, Math.round(drag.top + ((e.clientY - drag.y) / room) * max))));
});
const endDrag = () => { drag = null; active?.term.focus(); };
vthumb.addEventListener('pointerup', endDrag);
vthumb.addEventListener('pointercancel', endDrag);
vbar.addEventListener('pointerdown', (e) => {
  if (e.target !== vbar || !active) return; // a click on the track pages up or down
  active.term.scrollPages(e.clientY < vthumb.getBoundingClientRect().top ? -1 : 1);
});

function setLayout(mode) {
  layout = mode;
  desk.classList.toggle('lab-desk--min', mode === 'min');
  desk.classList.toggle('lab-desk--max', mode === 'max');
  document.documentElement.classList.toggle('lab-locked', mode === 'max');
  const label = (btn, text) => { btn.title = text; btn.setAttribute('aria-label', text); };
  btnMin.innerHTML = mode === 'min' ? ICON.expand : ICON.min;
  label(btnMin, mode === 'min' ? 'Show the terminal' : 'Minimize the terminal');
  btnMin.setAttribute('aria-expanded', String(mode !== 'min'));
  btnMax.innerHTML = mode === 'max' ? ICON.restore : ICON.max;
  label(btnMax, mode === 'max' ? 'Restore the terminal size' : 'Maximize the terminal');
  // Wait for the new box to lay out, then refit and give the keyboard back to the shell.
  requestAnimationFrame(() => {
    if (!active) return;
    fitTab(active);
    if (mode !== 'min') active.term.focus();
  });
}

btnMin.addEventListener('click', () => setLayout(layout === 'min' ? 'normal' : 'min'));
btnMax.addEventListener('click', () => setLayout(layout === 'max' ? 'normal' : 'max'));
setLayout('normal');

function select(tab) {
  active = tab;
  for (const t of tabs) {
    const on = t === tab;
    t.button.setAttribute('aria-selected', on);
    t.button.tabIndex = on ? 0 : -1;
    t.screen.hidden = !on;
  }
  fitTab(tab);
  tab.term.focus();
}

function close(tab) {
  tab.ws.close();
  tab.term.dispose();
  tab.button.remove();
  tab.screen.remove();
  tabs.splice(tabs.indexOf(tab), 1);
  if (tabs.length) select(tabs[tabs.length - 1]);
  else disconnect('All terminals closed. Connect again to open a new one.');
}

function openTerminal() {
  if (layout === 'min') setLayout('normal');
  const n = ++counter;
  const screen = document.createElement('div');
  screen.className = 'lab-screen';
  screen.id = `lab-screen-${n}`;
  screen.setAttribute('role', 'tabpanel');
  $('lab-screens').append(screen);

  const button = document.createElement('button');
  button.type = 'button';
  button.setAttribute('role', 'tab');
  button.setAttribute('aria-controls', screen.id);
  button.innerHTML = `<span>bash ${n}</span><span class="lab-tab-close" aria-label="Close terminal ${n}" title="Close">×</span>`;
  $('lab-tabs').append(button);

  const term = new Terminal({
    fontFamily: getComputedStyle(document.documentElement).getPropertyValue('--font-mono').trim() || 'monospace',
    fontSize: 13.5,
    lineHeight: 1.15,
    cursorBlink: true,
    scrollback: 5000,
    theme: theme(),
  });
  const fit = new FitAddon.FitAddon();
  term.loadAddon(fit);
  term.loadAddon(new WebLinksAddon.WebLinksAddon());
  term.open(screen);

  const ws = new WebSocket(`ws://127.0.0.1:${port}/term?t=${encodeURIComponent(token)}`);
  ws.binaryType = 'arraybuffer';
  const tab = { n, term, fit, ws, button, screen, fitCols: 80, wantCols: 0 };
  const sendSize = () => {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'resize', cols: term.cols, rows: term.rows }));
  };
  const encoder = new TextEncoder();
  ws.onopen = () => { fitTab(tab); sendSize(); };
  ws.onmessage = (e) => term.write(new Uint8Array(e.data));
  ws.onclose = () => term.write('\r\n\x1b[2m[session ended: the shell exited or the container stopped]\x1b[0m\r\n');
  term.onData((d) => { if (ws.readyState === WebSocket.OPEN) ws.send(encoder.encode(d)); });
  term.onBinary((d) => { if (ws.readyState === WebSocket.OPEN) ws.send(Uint8Array.from(d, (c) => c.charCodeAt(0))); });
  term.onResize(sendSize);
  term.onScroll(() => { if (tab === active) renderBar(); });
  // Once output settles, see whether a line needs a wider terminal.
  let settle;
  term.onWriteParsed(() => {
    clearTimeout(settle);
    settle = setTimeout(() => { evaluateWidth(tab); if (tab === active) renderBar(); }, 120);
  });

  button.addEventListener('click', (e) => {
    if (e.target.closest('.lab-tab-close')) close(tab);
    else select(tab);
  });
  tabs.push(tab);
  select(tab);
}

// Arrow keys move between terminal tabs, as in any tablist.
$('lab-tabs').addEventListener('keydown', (e) => {
  const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
  const i = tabs.indexOf(active);
  if (!step || i < 0) return;
  const next = tabs[(i + step + tabs.length) % tabs.length];
  select(next);
  next.button.focus();
});

new ResizeObserver(() => { if (active) fitTab(active); }).observe($('lab-screens'));

// Follow the site's light/dark toggle and the OS setting.
const retheme = () => { for (const t of tabs) t.term.options.theme = theme(); };
new MutationObserver(retheme).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', retheme);

// ── Connect, export, disconnect ────────────────────────────────────────

async function connect(t) {
  token = t;
  status('Looking for the lab on this machine…', 'busy');
  let res;
  try {
    res = await fetch(`${base()}/ping?t=${encodeURIComponent(token)}`);
  } catch {
    // A refused connection and a refused origin look the same to fetch: both
    // throw. A no-cors probe tells them apart, since it succeeds (opaquely)
    // whenever anything is listening.
    const listening = await fetch(`${base()}/ping`, { mode: 'no-cors' }).then(() => true, () => false);
    status(
      listening
        ? `Something answered on port ${port}, but it refused this page: the container only talks to https://joyenbenitto.com, and this page is ${location.origin}. To preview the site locally, start the container with -e LAB_ALLOW_ORIGIN=${location.origin}`
        : `No lab found on port ${port}. Is the container still running (step 2)? If it is, did you allow this site to access apps on your device?`,
      'error',
    );
    return;
  }
  if (res.status === 401) {
    status('The container is running, but that token is not the one it printed. Copy it again from the terminal where you ran docker.', 'error');
    store.set(null);
    return;
  }
  if (!res.ok) {
    status(`The lab answered with HTTP ${res.status}.`, 'error');
    return;
  }
  const info = await res.json();
  try {
    await loadXterm();
  } catch (e) {
    status(`Could not load the terminal: ${e.message}`, 'error');
    return;
  }
  store.set(token);
  $('lab-setup').hidden = true;
  $('lab-desk').hidden = false;
  const versions = (info.versions || '').trim().split('\n').map((l) => l.trim().replace(/\s+/, ' ')).filter(Boolean);
  status(`Connected to the lab on this machine${versions.length ? ': ' + versions.slice(0, 3).join(' · ') : ''}`, 'ok');
  openTerminal();
}

function disconnect(message) {
  setLayout('normal');
  for (const t of [...tabs]) { t.ws.close(); t.term.dispose(); t.button.remove(); t.screen.remove(); }
  tabs.length = 0;
  active = null;
  renderBar();
  store.set(null);
  token = null;
  $('lab-desk').hidden = true;
  $('lab-setup').hidden = false;
  status(message ?? 'Disconnected. The container keeps running until you stop it with Ctrl-C.');
}

$('lab-new').addEventListener('click', openTerminal);
$('lab-disconnect').addEventListener('click', () => disconnect());

$('lab-export').addEventListener('click', async () => {
  const button = $('lab-export');
  button.disabled = true;
  status('Packing your workspace…', 'busy');
  try {
    const res = await fetch(`${base()}/export?t=${encodeURIComponent(token)}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const blob = await res.blob();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'macro-gen-work.tar.gz';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    status(`Exported macro-gen-work.tar.gz (${(blob.size / 1024).toFixed(0)} KB).`, 'ok');
  } catch (e) {
    status(`Export failed: ${e.message}. Is the container still running?`, 'error');
  } finally {
    button.disabled = false;
  }
});

$('lab-connect').addEventListener('submit', (e) => {
  e.preventDefault();
  const t = parseToken($('lab-token').value);
  if (t) connect(t);
});

// OS tabs in the setup steps.
const osTabs = [...document.querySelectorAll('.lab-os [role=tab]')];
const showOs = (tab) => {
  for (const t of osTabs) {
    const on = t === tab;
    t.setAttribute('aria-selected', on);
    t.tabIndex = on ? 0 : -1;
    $(t.getAttribute('aria-controls')).hidden = !on;
  }
};
for (const t of osTabs) t.addEventListener('click', () => showOs(t));
document.querySelector('.lab-os')?.addEventListener('keydown', (e) => {
  const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
  const i = osTabs.indexOf(document.activeElement);
  if (!step || i < 0) return;
  const next = osTabs[(i + step + osTabs.length) % osTabs.length];
  next.focus();
  showOs(next);
});
const ua = navigator.userAgent;
showOs(osTabs[/Mac/.test(ua) ? 1 : /Win/.test(ua) ? 2 : 0]);

// The link the container prints carries the token in the fragment, which
// never leaves the browser. Take it, then clear it from the address bar.
const fromLink = location.hash.includes('t=') ? parseToken(location.hash) : null;
if (fromLink) {
  history.replaceState(null, '', location.pathname + location.search);
  connect(fromLink);
} else if (store.get()) {
  connect(store.get());
}
