// giggle — small progressive enhancements. Every page works without this file.

(() => {
  const wide = window.matchMedia('(min-width: 1240px)');

  // ── Mobile navigation ─────────────────────────────────────
  const toggle = document.querySelector('.nav-toggle');
  const links = document.querySelector('.nav-links');
  if (toggle && links) {
    toggle.addEventListener('click', () => {
      const open = links.classList.toggle('open');
      toggle.setAttribute('aria-expanded', open);
      toggle.setAttribute('aria-label', open ? 'Close navigation' : 'Open navigation');
    });
  }

  const quietTransition = (vt) => [vt.ready, vt.finished].forEach((p) => p.catch(() => {}));

  // ── Theme toggle: light ⇄ night paper; remembers an explicit choice ──
  const themeBtn = document.querySelector('.theme-toggle');
  if (themeBtn) {
    const root = document.documentElement;
    // Dark unless the reader chose light (the template sets data-theme="dark").
    const current = () => root.dataset.theme || 'dark';
    const label = () => {
      themeBtn.setAttribute('aria-label', current() === 'dark' ? 'Switch to light theme' : 'Switch to dark theme');
    };
    themeBtn.addEventListener('click', () => {
      const next = current() === 'dark' ? 'light' : 'dark';
      const apply = () => { root.dataset.theme = next; label(); };
      try { localStorage.setItem('theme', next); } catch (e) {}
      if (document.startViewTransition && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        quietTransition(document.startViewTransition(apply));
      } else {
        apply();
      }
    });
    label();
  }

  // ── Card titles morph into the next page's title ──────────
  document.addEventListener('click', (e) => {
    const a = e.target.closest('.blog-card-title, .recent-list a, .related-list a, .pager-title');
    if (a) a.style.viewTransitionName = 'page-title';
  });
  // A skipped transition (fast navigation, hidden tab) is expected, not an error.
  const quiet = (vt) => vt && [vt.ready, vt.finished, vt.updateCallbackDone].forEach((p) => p?.catch(() => {}));
  window.addEventListener('pagereveal', (e) => quiet(e.viewTransition));
  window.addEventListener('pageswap', (e) => quiet(e.viewTransition));
  window.addEventListener('pageshow', () => {
    document.querySelectorAll('[style*="view-transition-name"]').forEach((el) => { el.style.viewTransitionName = ''; });
  });

  // ── Section anchors: hover a heading to get its link ──────
  document.querySelectorAll('.post-body :is(h2, h3, h4)[id]').forEach((h) => {
    const a = document.createElement('a');
    a.className = 'heading-anchor';
    a.href = '#' + h.id;
    a.setAttribute('aria-label', 'Link to this section');
    a.textContent = '#';
    h.appendChild(a);
  });

  // ── Copy buttons on code blocks ───────────────────────────
  if (navigator.clipboard) {
    document.querySelectorAll('.prose div.sourceCode, .prose > pre').forEach((block) => {
      const pre = block.matches('pre') ? block : block.querySelector('pre');
      if (!pre) return;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'copy-button';
      btn.textContent = 'Copy';
      btn.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(pre.innerText.replace(/\n$/, ''));
          btn.textContent = 'Copied';
        } catch {
          btn.textContent = 'Failed';
        }
        setTimeout(() => { btn.textContent = 'Copy'; }, 1600);
      });
      block.classList.add('has-copy');
      block.appendChild(btn);
    });
  }

  // ── Wide content: keyboard-scrollable, with an edge cue ───
  const scrollables = [...document.querySelectorAll('.prose pre, .table-scroll')];
  const cue = (el) => {
    const more = el.scrollWidth - el.clientWidth - el.scrollLeft > 2;
    el.classList.toggle('more-right', more);
    el.classList.toggle('more-left', el.scrollLeft > 2);
  };
  scrollables.forEach((el) => {
    if (el.scrollWidth <= el.clientWidth + 1) return;
    if (el.matches('pre')) {
      el.tabIndex = 0;   // pandoc renders tabindex=-1; keyboard users must be able to scroll
      el.setAttribute('aria-label', 'Code (scrolls sideways)');
      el.closest('div.sourceCode, .has-copy')?.classList.add('is-wide');
    }
    cue(el);
    el.addEventListener('scroll', () => cue(el), { passive: true });
  });

  // ── Table of contents: open in the side rail, track the section in view ──
  const toc = document.querySelector('.toc-details');
  if (toc) {
    const sync = () => { toc.open = wide.matches; };
    sync();
    wide.addEventListener('change', sync);

    const tocLinks = new Map();
    toc.querySelectorAll('a[href^="#"]').forEach((a) => {
      tocLinks.set(decodeURIComponent(a.hash.slice(1)), a);
    });
    const headings = [...document.querySelectorAll('.post-body :is(h2, h3, h4)[id]')]
      .filter((h) => tocLinks.has(h.id));

    let current = null;
    const mark = (id) => {
      if (id === current) return;
      if (current) tocLinks.get(current)?.removeAttribute('aria-current');
      current = id;
      if (id) tocLinks.get(id)?.setAttribute('aria-current', 'true');
    };
    const update = () => {
      // the last heading that has scrolled past the top third of the viewport;
      // at the very bottom of the page, the last section is the one being read
      const line = window.innerHeight * 0.33;
      let id = null;
      for (const h of headings) {
        if (h.getBoundingClientRect().top <= line) id = h.id; else break;
      }
      const atEnd = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4;
      if (atEnd && headings.length) id = headings[headings.length - 1].id;
      mark(id);
    };
    let ticking = false;
    window.addEventListener('scroll', () => {
      if (!ticking) {
        ticking = true;
        requestAnimationFrame(() => { update(); ticking = false; });
      }
    }, { passive: true });
    window.addEventListener('scrollend', update);   // settle on the final position
    update();
  }
})();
