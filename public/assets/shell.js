// UBANI Business Suite: the sidebar (menu, folding sections, dark mode) and the look of tabs and option buttons.
// The live screens themselves are drawn by suite-*.js.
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

})();
