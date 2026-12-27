// Site search: press / (or Ctrl/⌘ K) anywhere, or use the nav button.
// The index (search-index.json, written by the builder) is fetched on first
// open. Every query word must match somewhere; titles weigh most, then tags,
// headings, description, and body text.

(() => {
  const openBtn = document.querySelector('.search-open');
  if (!openBtn || !window.HTMLDialogElement) return;
  const extraOpeners = document.querySelectorAll('.search-open-inline');

  const root = document.querySelector('meta[name="giggle-root"]')?.content || '';
  const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
  openBtn.hidden = false;

  const dialog = document.createElement('dialog');
  dialog.className = 'search-dialog';
  dialog.setAttribute('aria-label', 'Search the site');
  dialog.innerHTML = `
    <form class="search-form" method="dialog" role="search">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/></svg>
      <input class="search-input" type="search" placeholder="Search notes, writing, tags…"
             autocomplete="off" spellcheck="false" aria-label="Search"
             role="combobox" aria-expanded="true" aria-controls="search-results" aria-autocomplete="list">
      <button class="search-close" type="button" aria-label="Close search"><kbd>esc</kbd></button>
    </form>
    <ul class="search-results" id="search-results" role="listbox" aria-label="Results"></ul>
    <p class="search-foot"><kbd>↑</kbd><kbd>↓</kbd> to move · <kbd>↵</kbd> to open · <kbd>${isMac ? '⌘' : 'Ctrl'} K</kbd> or <kbd>/</kbd> anywhere</p>`;
  document.body.appendChild(dialog);

  const input = dialog.querySelector('.search-input');
  const list = dialog.querySelector('.search-results');
  let docs = null, results = [], active = 0;

  const load = async () => {
    if (docs) return docs;
    try {
      const res = await fetch(root + 'search-index.json');
      docs = await res.json();
    } catch {
      docs = [];
    }
    docs.forEach((d) => {
      d._title = d.title.toLowerCase();
      d._tags = d.tags.join(' ').toLowerCase();
      d._head = d.headings.join(' ').toLowerCase();
      d._desc = d.description.toLowerCase();
      d._text = d.text.toLowerCase();
    });
    return docs;
  };

  const escapeHtml = (s) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const mark = (s, terms) => {
    let out = escapeHtml(s);
    terms.forEach((t) => {
      out = out.replace(new RegExp(`(^|[^\\p{L}\\p{N}])(${escapeRe(escapeHtml(t))})`, 'giu'), '$1<mark>$2</mark>');
    });
    return out;
  };

  // A term matches only at the start of a word, so "noc" finds "NoC"
  // but not "innocent". Hyphens and underscores split words too.
  const startsWord = (t) => new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRe(t)}`, 'u');
  const score = (d, terms) => {
    let total = 0;
    for (const t of terms) {
      const re = startsWord(t);
      let s = 0;
      if (re.test(d._title)) s += 12;
      if (re.test(d._tags)) s += 6;
      if (re.test(d._head)) s += 4;
      if (re.test(d._desc)) s += 3;
      if (re.test(d._text)) s += 1;
      if (!s) return 0;      // every word has to match somewhere
      total += s;
    }
    return total + (d.kind === 'Tag' ? -2 : 0);
  };

  const snippet = (d, terms) => {
    if (!terms.length) return d.description;
    const i = Math.min(...terms.map((t) => d._text.search(startsWord(t))).filter((i) => i >= 0));
    if (!isFinite(i) || d._desc.includes(terms[0])) return d.description || d.text.slice(0, 140);
    const start = Math.max(0, i - 50);
    return (start ? '…' : '') + d.text.slice(start, start + 150) + '…';
  };

  const render = () => {
    const q = input.value.trim().toLowerCase();
    const terms = q.split(/\s+/).filter(Boolean);
    if (!terms.length) {
      results = docs.filter((d) => d.date).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 6);
    } else {
      results = docs.map((d) => [score(d, terms), d]).filter(([s]) => s > 0)
        .sort((a, b) => b[0] - a[0]).slice(0, 12).map(([, d]) => d);
    }
    active = 0;
    if (!results.length) {
      list.innerHTML = `<li class="search-empty">Nothing matches “${escapeHtml(input.value.trim())}”. Try a tag, like <em>noc</em> or <em>scheduling</em>.</li>`;
      input.removeAttribute('aria-activedescendant');
      return;
    }
    list.innerHTML = (terms.length ? '' : '<li class="search-hint" role="presentation">Recent</li>') + results.map((d, i) => `
      <li role="option" id="sr-${i}" aria-selected="${i === 0}">
        <a href="${root}${d.url}">
          <span class="search-title">${mark(d.title, terms)}</span>
          <span class="search-kind">${escapeHtml(d.kind)}</span>
          <span class="search-snippet">${mark(snippet(d, terms) || '', terms)}</span>
        </a>
      </li>`).join('');
    input.setAttribute('aria-activedescendant', 'sr-0');
  };

  const move = (delta) => {
    if (!results.length) return;
    list.querySelector(`#sr-${active}`)?.setAttribute('aria-selected', 'false');
    active = (active + delta + results.length) % results.length;
    const el = list.querySelector(`#sr-${active}`);
    el.setAttribute('aria-selected', 'true');
    el.scrollIntoView({ block: 'nearest' });
    input.setAttribute('aria-activedescendant', el.id);
  };

  const open = async () => {
    if (dialog.open) return;
    dialog.showModal();
    input.select();
    await load();
    render();
  };

  input.addEventListener('input', () => docs && render());
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); dialog.close(); }   // one press, even with text typed
    else if (e.key === 'ArrowDown') { e.preventDefault(); move(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
    else if (e.key === 'Enter') {
      e.preventDefault();
      const a = list.querySelector(`#sr-${active} a`);
      if (a) window.location.href = a.href;
    }
  });
  dialog.querySelector('.search-close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); });   // backdrop
  openBtn.addEventListener('click', open);
  extraOpeners.forEach((b) => b.addEventListener('click', open));

  document.addEventListener('keydown', (e) => {
    // A region marked data-raw-keys (the lab's terminal) owns every key,
    // Ctrl-K included: in a shell that deletes to the end of the line.
    if (e.target instanceof Element && e.target.closest('[data-raw-keys]')) return;
    const typing = e.target instanceof Element && e.target.closest('input, textarea, select, [contenteditable="true"]');
    if ((e.key === 'k' && (e.metaKey || e.ctrlKey)) || (e.key === '/' && !typing && !e.metaKey && !e.ctrlKey)) {
      e.preventDefault();
      open();
    }
  });
})();
