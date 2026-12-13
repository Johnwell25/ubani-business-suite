// UBANI Business Suite prototype: small interactions for the static pages.
// Sample data only. Every screen is a snapshot; these handlers bring back taps, menus and popups.
(function () {
  'use strict';
  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };
  var store = {
    get: function (k) { try { return sessionStorage.getItem(k); } catch (e) { return null; } },
    set: function (k, v) { try { sessionStorage.setItem(k, v); } catch (e) {} }
  };
  var phone = function () { return window.matchMedia('(max-width: 760px)').matches; };

  // Sidebar: keep its scroll position between pages
  var shell = $('.shell-nav');
  if (shell) {
    var y = Number(store.get('ubani-nav-y') || 0);
    if (y) shell.scrollTop = y;
    shell.addEventListener('scroll', function () { store.set('ubani-nav-y', String(shell.scrollTop)); }, { passive: true });
  }

  // Phone header: menu and search buttons open the menu
  var nav = $('.nv');
  if (nav) {
    var menuBtn = $('.nv-menu', nav);
    var setOpen = function (open) {
      nav.setAttribute('data-open', open ? 'true' : 'false');
      if (menuBtn) menuBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    };
    if (menuBtn) menuBtn.addEventListener('click', function () { setOpen(nav.getAttribute('data-open') !== 'true'); });
    var searchBtn = $('.nv-acts button[aria-label="Search"]', nav);
    if (searchBtn) searchBtn.addEventListener('click', function () {
      setOpen(true);
      var f = $('input[type="search"], input', $('.nv-body', nav) || nav);
      if (f) setTimeout(function () { f.focus(); }, 50);
    });

    // Sidebar section headers fold their list
    $$('.nv-c', nav).forEach(function (btn) {
      btn.addEventListener('click', function () {
        var list = btn.nextElementSibling;
        if (!list) return;
        var shut = list.style.display === 'none';
        list.style.display = shut ? '' : 'none';
        var chev = $('svg', btn);
        if (chev) { chev.style.transition = 'transform 160ms ease'; chev.style.transform = shut ? 'rotate(0deg)' : 'rotate(-90deg)'; }
        btn.setAttribute('aria-expanded', shut ? 'true' : 'false');
      });
    });

    // Dark mode switch
    $$('button', nav).forEach(function (btn) {
      if (!/Dark mode|Light mode/.test(btn.textContent)) return;
      var apply = function (t) {
        $$('[data-theme]').forEach(function (el) { el.setAttribute('data-theme', t); });
        $$('span', btn).forEach(function (s) { if (/Dark mode|Light mode/.test(s.textContent)) s.textContent = t === 'dark' ? 'Light mode' : 'Dark mode'; });
      };
      var saved = store.get('ubani-theme');
      if (saved) apply(saved);
      btn.addEventListener('click', function () {
        var next = (($('.app') || nav).getAttribute('data-theme') === 'dark') ? 'light' : 'dark';
        store.set('ubani-theme', next); apply(next);
      });
    });
  }

  // Segmented tabs and option pills show the new selection
  document.addEventListener('click', function (e) {
    var b = e.target.closest('.seg button, [role="radiogroup"] button');
    if (!b) return;
    $$('button', b.parentElement).forEach(function (o) {
      if (o.hasAttribute('aria-selected')) o.setAttribute('aria-selected', o === b ? 'true' : 'false');
      if (o.hasAttribute('aria-pressed')) o.setAttribute('aria-pressed', o === b ? 'true' : 'false');
      if (o.hasAttribute('aria-checked')) o.setAttribute('aria-checked', o === b ? 'true' : 'false');
    });
  });

  // Popups: rows and cards open the sample popup on this page
  var bg = $('.pop-bg');
  if (bg) {
    var sheet = $('.pop', bg);
    var open = function () { bg.hidden = false; sheet.style.transform = ''; bg.style.backgroundColor = ''; document.documentElement.style.overflow = 'hidden'; };
    var close = function () { bg.hidden = true; document.documentElement.style.overflow = ''; };
    document.addEventListener('click', function (e) {
      if (!bg.hidden) return;
      var t = e.target.closest('.t tr.tap, .ff-card, .team-card, .cust, .linkbtn');
      if (t) { e.preventDefault(); open(); }
    });
    bg.addEventListener('click', function (e) {
      if (e.target === bg) return close();
      var x = e.target.closest('.pop-x');
      if (x) return close();
      var f = e.target.closest('.pop-f button');
      if (f && /Cancel|Save/.test(f.textContent)) close();
    });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !bg.hidden) close(); });

    // Phone: drag the sheet header down to dismiss. Tracks 1:1, releases with velocity.
    var EASE = 'cubic-bezier(.32,.72,0,1)', g = null;
    var head = $('.pop-h', sheet);
    if (head) {
      head.addEventListener('pointerdown', function (e) {
        if (!phone() || e.target.closest('button, a, input, select, textarea')) return;
        g = { id: e.pointerId, y0: e.clientY, y: e.clientY, t: performance.now(), v: 0, dy: 0, h: sheet.getBoundingClientRect().height };
        sheet.style.transition = 'none'; sheet.style.animation = 'none';
        try { head.setPointerCapture(e.pointerId); } catch (err) {}
      });
      head.addEventListener('pointermove', function (e) {
        if (!g || e.pointerId !== g.id) return;
        var now = performance.now(), raw = e.clientY - g.y0;
        g.v = (e.clientY - g.y) / Math.max(1, now - g.t); g.y = e.clientY; g.t = now;
        g.dy = raw < 0 ? raw * 0.2 : raw;
        sheet.style.transform = 'translateY(' + g.dy + 'px)';
        var p = Math.max(0, Math.min(1, g.dy / g.h));
        bg.style.backgroundColor = 'rgba(28,25,23,' + (0.48 * (1 - p)).toFixed(3) + ')';
      });
      var end = function (e) {
        if (!g || e.pointerId !== g.id) return;
        var dy = g.dy, v = g.v, h = g.h; g = null;
        if (dy > h * 0.35 || (v > 0.5 && dy > 16)) {
          var ms = Math.max(160, Math.min(320, (h - dy) / Math.max(v, 1.2)));
          sheet.style.transition = 'transform ' + ms + 'ms ' + EASE;
          bg.style.transition = 'background-color ' + ms + 'ms ease-out';
          sheet.style.transform = 'translateY(' + h + 'px)';
          bg.style.backgroundColor = 'rgba(28,25,23,0)';
          setTimeout(function () { close(); sheet.style.transition = ''; bg.style.transition = ''; }, ms);
        } else {
          sheet.style.transition = 'transform 300ms ' + EASE;
          bg.style.transition = 'background-color 300ms ease-out';
          sheet.style.transform = ''; bg.style.backgroundColor = '';
        }
      };
      head.addEventListener('pointerup', end);
      head.addEventListener('pointercancel', end);
    }
  }

  // Fulfilment: tap each bottle; the main action unlocks when all are checked
  $$('.ff-line').forEach(function (line) {
    line.addEventListener('click', function () {
      line.setAttribute('aria-pressed', 'true'); line.disabled = true;
      var tick = $('.ff-tick', line); if (tick) tick.textContent = '✓';
      var all = $$('.ff-line'), done = all.filter(function (l) { return l.getAttribute('aria-pressed') === 'true'; }).length;
      var count = $$('.pop-sec .between .num')[0]; if (count) count.textContent = done + ' of ' + all.length + ' checked';
      if (done === all.length) { var go = $('.pop-f .btn-p'); if (go) go.disabled = false; }
    });
  });

  // Sign-in: Continue goes to the overview
  if (!nav && /Sign in/.test(document.body.textContent)) {
    $$('button.btn-p').forEach(function (b) { b.addEventListener('click', function () { location.href = 'index.html'; }); });
  }
})();
