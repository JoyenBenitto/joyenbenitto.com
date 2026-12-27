/* Gallery: the full-screen viewer.  Arrows or swipe step through every
   photograph; each one has its own link (gallery.html#DSCF0946) that opens
   it here.  Without this file each photo simply links to its full-size image. */
(function () {
  var root = document.querySelector('[data-gallery]');
  if (!root) return;
  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var tiles = Array.prototype.slice.call(root.querySelectorAll('.tile'));
  if (!tiles.length) return;

  var dlg = document.createElement('dialog');
  dlg.className = 'lightbox';
  dlg.setAttribute('aria-label', 'Photograph viewer');
  dlg.innerHTML =
    '<button class="lb-btn lb-close" type="button" aria-label="Close">×</button>' +
    '<button class="lb-btn lb-prev" type="button" aria-label="Previous photograph">‹</button>' +
    '<button class="lb-btn lb-next" type="button" aria-label="Next photograph">›</button>' +
    '<div class="lightbox-stage"><img alt=""></div>' +
    '<div class="lightbox-bar"><div class="lb-head"><span class="lb-title"></span><span class="lb-count"></span></div>' +
    '<div class="lb-sheet"></div></div>';
  document.body.appendChild(dlg);
  var img = dlg.querySelector('img'), idx = -1;
  var single = tiles.length < 2;
  if (single) { dlg.querySelector('.lb-prev').hidden = true; dlg.querySelector('.lb-next').hidden = true; }

  function text(el, sel) { var n = el.querySelector(sel); return n ? n.textContent : ''; }
  function fill(i) {
    idx = (i + tiles.length) % tiles.length;
    var t = tiles[idx], a = t.querySelector('.frame-link'), thumb = t.querySelector('img');
    img.removeAttribute('src');
    img.srcset = a.getAttribute('data-srcset') || '';
    img.sizes = '100vw';
    img.src = a.getAttribute('href');
    img.alt = thumb.alt;
    dlg.querySelector('.lb-title').textContent = text(t, '.tile-title');
    dlg.querySelector('.lb-count').textContent =
      [text(t, '.tile-date'), (idx + 1) + ' / ' + tiles.length].filter(Boolean).join('  ·  ');
    var sheet = t.querySelector('.sheet');
    dlg.querySelector('.lb-sheet').innerHTML = sheet ? sheet.innerHTML : '';
    if (history.replaceState) history.replaceState(null, '', '#' + t.id);
    // warm the next one
    var n = tiles[(idx + 1) % tiles.length].querySelector('.frame-link');
    if (n) { var pre = new Image(); pre.srcset = n.getAttribute('data-srcset') || ''; pre.sizes = '100vw'; pre.src = n.getAttribute('href'); }
  }
  function open(i, from) {
    var show = function () { fill(i); if (!dlg.open) dlg.showModal(); };
    if (document.startViewTransition && !reduce && from) {
      from.style.viewTransitionName = 'photo';
      var vt = document.startViewTransition(function () { from.style.viewTransitionName = ''; show(); img.style.viewTransitionName = 'photo'; });
      vt.finished.finally(function () { img.style.viewTransitionName = ''; });
    } else show();
  }
  function close() { dlg.close(); }
  dlg.addEventListener('close', function () {
    var t = tiles[idx];
    if (history.replaceState) history.replaceState(null, '', location.pathname + location.search);
    if (t) { t.scrollIntoView({ block: 'nearest' }); var a = t.querySelector('.frame-link'); if (a) a.focus({ preventScroll: true }); }
  });

  root.addEventListener('click', function (e) {
    var a = e.target.closest('.tile .frame-link'); if (!a) return;
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button === 1) return;  // let "open in new tab" work
    e.preventDefault();
    open(tiles.indexOf(a.closest('.tile')), a.querySelector('img'));
  });
  dlg.querySelector('.lb-close').addEventListener('click', close);
  dlg.querySelector('.lb-prev').addEventListener('click', function () { fill(idx - 1); });
  dlg.querySelector('.lb-next').addEventListener('click', function () { fill(idx + 1); });
  dlg.addEventListener('click', function (e) { if (e.target === dlg || e.target.classList.contains('lightbox-stage')) close(); });
  dlg.addEventListener('keydown', function (e) {
    if (single) return;
    if (e.key === 'ArrowRight') { e.preventDefault(); fill(idx + 1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); fill(idx - 1); }
  });
  var x0 = null, y0 = null;
  dlg.addEventListener('touchstart', function (e) { x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; }, { passive: true });
  dlg.addEventListener('touchend', function (e) {
    if (x0 === null) return;
    var dx = e.changedTouches[0].clientX - x0, dy = e.changedTouches[0].clientY - y0; x0 = null;
    if (!single && Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) fill(idx + (dx < 0 ? 1 : -1));
    else if (dy > 90 && Math.abs(dy) > Math.abs(dx)) close();  // swipe down to close
  });

  // gallery.html#DSCF0946 opens that photograph
  var hit = location.hash.length > 1 && document.getElementById(decodeURIComponent(location.hash.slice(1)));
  if (hit && tiles.indexOf(hit) >= 0) open(tiles.indexOf(hit), null);
})();
