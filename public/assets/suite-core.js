/* UBANI Business Suite: the live layer under the designed screens.
   - talks to the back end (practice mode in this browser, or the real Firebase project),
   - keeps the data each screen needs up to date,
   - draws the screen into <main>, and opens popups, toasts and confirmations.
   The business rules themselves live in rules.js, shared with the server. */
(function () {
  'use strict';
  const R = window.UbaniRules;
  const CFG = Object.assign({ mode: 'practice', api: '/api' }, window.UBANI_SUITE || {});
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const body = document.body;
  const PAGE = body.dataset.page;

  /* ================================================================ formatting */
  const aed = f => (f == null ? '—' : `AED ${(f / 100).toLocaleString('en-US', { minimumFractionDigits: f % 100 ? 2 : 0, maximumFractionDigits: 2 })}`);
  const aedShort = f => (Math.abs(f) >= 1e5 ? `${(f / 1e5).toFixed(f >= 1e6 ? 0 : 1)}k` : String(Math.round(f / 100)));
  const DAY = 864e5;
  const local = ms => new Date(ms + 4 * 3600e3);        // UBANI works in Dubai time
  const hm = ms => local(ms).toISOString().slice(11, 16);
  const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const WDL = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const MONL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const dayKey = ms => R.dayKey(ms);
  function when(ms) {
    if (!ms) return '—';
    const now = Date.now(), d = local(ms), today = dayKey(now), k = dayKey(ms);
    if (k === today) return `Today ${hm(ms)}`;
    if (k === dayKey(now - DAY)) return `Yesterday ${hm(ms)}`;
    if (now - ms < 6 * DAY) return `${WD[d.getUTCDay()]} ${hm(ms)}`;
    return dateShort(ms);
  }
  function dateShort(ms) { const d = local(ms); const y = d.getUTCFullYear() !== local(Date.now()).getUTCFullYear() ? ` ${d.getUTCFullYear()}` : ''; return `${d.getUTCDate()} ${MON[d.getUTCMonth()]}${y}`; }
  const dateLong = ms => { const d = local(ms); return `${WDL[d.getUTCDay()]} ${d.getUTCDate()} ${MONL[d.getUTCMonth()]}`; };
  const keyLabel = k => { const [y, m, d] = k.split('-').map(Number); return `${d} ${MON[m - 1]}`; };
  function ago(ms) {
    const s = Math.max(0, (Date.now() - ms) / 1000);
    if (s < 60) return 'just now'; if (s < 3600) return `${Math.floor(s / 60)} min ago`; if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
    return when(ms);
  }
  const initials = n => (String(n || '?').replace(/^Sir\s+/i, '').split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('') || '?').toUpperCase();
  const plural = (n, one, many) => `${n} ${n === 1 ? one : (many || one + 's')}`;
  const greeting = () => { const h = local(Date.now()).getUTCHours(); return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'; };
  const maskPhone = p => (p ? p.replace(/^(\+\d{3})(\d)(\d+)(\d{2})$/, (m, a, b, c, d) => `${a} ${b}${'•'.repeat(c.length)}${d}`) : '');

  const PAY = {
    paid: ['c-ok', 'Paid'], awaiting: ['c-n', 'Awaiting payment'], failed: ['c-bad', 'Payment failed'], expired: ['c-n', 'Not paid · released'],
    refunded: ['c-info', 'Refunded'], partially_refunded: ['c-info', 'Part refunded'], cancelled: ['c-bad', 'Cancelled'],
  };
  const PAY_METHOD = { card: 'Card via Stripe', cash: 'Cash', card_machine: 'Card machine', store_credit: 'Store credit' };
  function fulLabel(o) {
    const f = o.fulfilment || {};
    return {
      held: ['c-n', 'Bottles held'], to_pack: ['c-warn', 'To pack'], packed: ['c-info', 'Packed'], with_courier: ['c-info', 'With courier'],
      ready: ['c-info', 'Ready for pickup'], cancelled: ['c-bad', 'Cancelled'],
      done: ['c-ok', f.type === 'pickup' ? 'Collected' : f.type === 'counter' ? 'Handed over' : 'Delivered'],
    }[f.status] || ['c-n', f.status || '—'];
  }
  const chip = (cls, text) => `<span class="chip ${cls}">${esc(text)}</span>`;
  const payChip = o => chip(...(PAY[o.paymentStatus] || ['c-n', o.paymentStatus]));
  const fulChip = o => chip(...fulLabel(o));
  const stateChip = p => { const s = R.websiteState(p); return chip({ in_stock: 'c-ok', few_left: 'c-warn', sold_out: 'c-bad', hidden: 'c-n' }[s], R.WEBSITE_LABEL[s]); };

  /* ================================================================ practice back end (this browser only) */
  function practiceDriver() {
    const KEY = 'ubani-suite-practice-v3';
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { saved = null; }
    const db = window.UbaniMemoryDb.create({ initial: saved || {}, onCommit: docs => { try { localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(docs))); } catch (e) { /* full or private */ } } });
    const PEOPLE = [
      { uid: 'p-owner', name: 'Owner', email: 'owner@ubani.example', role: 'owner' },
      { uid: 'p-owner2', name: 'Co-owner', email: 'co-owner@ubani.example', role: 'owner' },
      { uid: 'p-manager', name: 'Shop manager', email: 'manager@ubani.example', role: 'manager' },
      { uid: 'p-aisha', name: 'Aisha', email: 'aisha@ubani.example', role: 'sales' },
      { uid: 'p-stock', name: 'Stock lead', email: 'stock@ubani.example', role: 'stock' },
      { uid: 'p-marketing', name: 'Marketing', email: 'marketing@ubani.example', role: 'marketing' },
    ];
    async function seed() {
      const real = Date.now();
      let t = real - 14 * DAY;
      db.setClock(() => t);
      for (const p of R.starterProducts()) { const { id, ...d } = p; db.put(`products/${id}`, d); }
      db.put('settings/store', Object.assign({}, R.DEFAULT_SETTINGS, { whatsapp: '971500000000', trn: '' }));
      PEOPLE.forEach(p => db.put(`users/${p.uid}`, { name: p.name, email: p.email, role: p.role, active: true, status: p.role === 'marketing' ? 'invited' : 'active', invitedAt: t, addedBy: 'Setup', twoStep: p.role !== 'marketing', lastActive: real - Math.random() * 3 * DAY }));
      const owner = Object.assign({}, PEOPLE[0], { active: true });
      const aisha = Object.assign({}, PEOPLE[3], { active: true });
      const A = R.actions;
      await A.receiveBatch(db, owner, { product: '001', batchNo: '001-B01', qty: 80, madeOn: '2026-11-02', cost: 85 });
      await A.receiveBatch(db, owner, { product: '054', batchNo: '054-B02', qty: 40, madeOn: '2026-11-20' });
      await A.receiveBatch(db, owner, { product: '249', batchNo: '249-B02', qty: 50, madeOn: '2026-11-15' });
      const names = [['Layla Tahir', '0500000101'], ['Mariam Ali', '0500000102'], ['Omar Khalid', '0500000103'], ['Hessa Mohammed', '0500000104'], ['Sara Badr', '0500000105'],
        ['Reem Jamal', '0500000106'], ['Yousef Ahmed', '0500000107'], ['Noura Saeed', '0500000108'], ['Daniel Reyes', '0500000109'], ['Faisal Hamad', '0500000110']];
      const pick = (arr, i) => arr[i % arr.length];
      for (let d = 13; d >= 0; d--) {
        // a shop day: 10:00 Dubai time on that date, sales through the afternoon and evening
        t = d === 0 ? real - 5 * 3600e3 : Date.parse(dayKey(real - d * DAY) + 'T06:00:00Z');
        await A.openRegister(db, aisha, { float: 500 }).catch(() => {});
        const n = 1 + ((d * 7) % 3);
        for (let i = 0; i < n; i++) {
          t += d === 0 ? 3600e3 * (1 + i) : 3600e3 * (2 + 3 * i);
          const [name, phone] = pick(names, d + i);
          const prod = pick(['001', '054', '249', '249', '001'], d * 3 + i);
          if (i % 2 === 0) {
            const o = await R.startCheckout(db, { items: [{ id: prod, qty: 1 + (i % 2) }], delivery: (d + i) % 3 ? 'courier' : 'pickup', terms: { accepted: true, version: 'practice' } });
            t += 60e3;
            await R.paymentSucceeded(db, { eventId: `evt_seed_${o.number}`, order: o.number, customer: { name, phone, email: `${name.split(' ')[0].toLowerCase()}@example.com` }, paymentIntent: `pi_practice_${o.number}` });
            if (d > 1) {
              const f = db.doc(`orders/${o.number}`);
              const chk = f.lines.flatMap(l => Array(l.qty).fill(l.product));
              await A.fulfil(db, aisha, { order: o.number, step: 'packed', checked: chk });
              await A.fulfil(db, aisha, { order: o.number, step: f.fulfilment.type === 'pickup' ? 'ready' : 'with_courier', tracking: f.fulfilment.type === 'pickup' ? '' : `PRAC${o.number.slice(-4)}` });
              if (d > 2) await A.fulfil(db, aisha, { order: o.number, step: 'done' });
            }
          } else {
            await A.posSale(db, aisha, { lines: [{ product: prod, qty: 1 }], payment: i % 3 ? 'card_machine' : 'cash', customer: { name, phone }, consent: { email: d % 2 === 0 } });
          }
        }
        if (d > 0) { t = Date.parse(dayKey(real - d * DAY) + 'T18:00:00Z'); const reg = db.doc(`registers/${dayKey(t)}`); if (reg && reg.status === 'open') await A.closeRegister(db, aisha, { counted: ((reg.float || 0) + reg.cashSales - (reg.cashRefunds || 0)) / 100 }); }
      }
      t = Date.parse(dayKey(real - 3 * DAY) + 'T11:00:00Z');
      const ret = db.all('orders', { where: [['channel', '==', 'website']] }).filter(o => o.paymentStatus === 'paid')[0];
      if (ret) await A.posReturn(db, aisha, { order: ret.id, product: ret.lines[0].product, aboveLine: true, outcome: 'credit', bottleTo: 'tester' });
      await A.addExpense(db, owner, { amount: 1450, category: 'Bottles and packaging', note: 'Gift boxes, first run', date: dayKey(real - 6 * DAY) });
      await A.addExpense(db, owner, { amount: 600, category: 'Marketing', note: 'Instagram boost', date: dayKey(real - 2 * DAY) });
      await R.subscribe(db, { email: 'newsletter.reader@example.com', consent: true });
      db.setClock(() => Date.now());
    }
    let me = null;
    return {
      mode: 'practice',
      people: PEOPLE,
      async start() {
        if (!db.all('products').length) await seed();
        let uid = null; try { uid = sessionStorage.getItem('ubani-practice-user'); } catch (e) { /* */ }
        const u = uid && db.doc(`users/${uid}`);
        me = u && u.active !== false ? { uid, name: u.name, email: u.email, role: u.role, active: true } : null;
        return me;
      },
      async signIn(uid) {
        const u = db.doc(`users/${uid}`);
        if (!u || u.active === false) throw new Error('This login is turned off.');
        try { sessionStorage.setItem('ubani-practice-user', uid); } catch (e) { /* */ }
        db.put(`users/${uid}`, Object.assign({}, u, { lastActive: Date.now(), status: 'active' }));
        me = { uid, name: u.name, email: u.email, role: u.role, active: true };
        return me;
      },
      async signOut() { try { sessionStorage.removeItem('ubani-practice-user'); } catch (e) { /* */ } me = null; },
      watch(key, coll, q, cb) {
        const send = () => cb(coll.includes('/') ? db.doc(coll) : db.all(coll, q));
        send();
        return db.onChange(changed => { if (changed.has('*') || changed.has(coll.split('/')[0])) send(); });
      },
      async get(path) { return db.doc(path); },
      async act(name, bodyIn) {
        const b = Object.assign({}, bodyIn);
        if (name === 'health') return { stripe: 'off', email: 'off', customerEmails: 'on_hold', website: [CFG.websiteUrl || 'https://ubani.ae'], region: 'me-central1 (Doha)', mfa: true, practice: true };
        if (name === 'inviteMember') { const r = await R.actions.inviteMember(db, me, b); return Object.assign(r, { link: '' }); }
        if (!R.actions[name]) throw new Error('Unknown action');
        return R.actions[name](db, me, b);
      },
      // practice only: play the website and Stripe, so fulfilment has something to pack
      async websiteOrder(items, delivery) {
        const o = await R.startCheckout(db, { items, delivery, terms: { accepted: true, version: 'practice' } });
        const people = [['Khalid Nasser', '0500000111'], ['Amal Yousif', '0500000112'], ['Lina Karim', '0500000113']];
        const [name, phone] = people[Math.floor(Math.random() * people.length)];
        await R.paymentSucceeded(db, { eventId: `evt_practice_${o.number}`, order: o.number, customer: { name, phone, email: `${name.split(' ')[0].toLowerCase()}@example.com` }, paymentIntent: `pi_practice_${o.number}` });
        return o.number;
      },
      async reset() { try { localStorage.removeItem(KEY); } catch (e) { /* */ } db.load({}); await seed(); },
    };
  }

  /* ================================================================ state, data and drawing */
  const S = {
    R, CFG, esc, $, $$, aed, aedShort, when, dateShort, dateLong, keyLabel, ago, hm, dayKey, initials, plural, greeting, maskPhone, DAY,
    chip, payChip, fulChip, stateChip, fulLabel, PAY, PAY_METHOD,
    me: null, driver: null, pages: {}, ui: {}, data: {}, watching: new Map(),
  };
  window.Suite = S;

  S.page = (name, def) => { S.pages[name] = def; };
  S.can = module => S.me && R.canOpen(S.me.role, module);
  S.full = module => S.me && (R.ACCESS[S.me.role] || {})[module] === 'full';
  S.allowed = action => S.me && (R.CAN[action] || []).includes(S.me.role);

  // ask for live data; the screen redraws when it changes
  S.need = (key, coll, q) => {
    if (!S.watching.has(key)) {
      S.data[key] = undefined;
      S.watching.set(key, S.driver.watch(key, coll, q || {}, rows => { S.data[key] = rows; S.redraw(); }));
    }
    return S.data[key];
  };
  S.ready = (...keys) => keys.every(k => S.data[k] !== undefined);

  let drawQueued = false;
  S.redraw = () => {
    if (drawQueued) return;
    drawQueued = true;
    requestAnimationFrame(() => { drawQueued = false; draw(); });
  };
  function draw() {
    const main = $('#main');
    if (!main || main.dataset.static || !S.me) return;
    shellCounts();
    const def = S.pages[PAGE];
    if (!def) return;
    if (def.module && !S.can(def.module)) return noAccess(main, def.module);
    // keep what someone is typing: wait until they leave the field
    const active = document.activeElement;
    if (active && main.contains(active) && /INPUT|TEXTAREA|SELECT/.test(active.tagName) && !active.dataset.live && S._typingHold !== false) {
      clearTimeout(S._typingTimer);
      S._typingTimer = setTimeout(() => { S._typingHold = false; draw(); S._typingHold = true; }, 4000);
      if (!S._blurHook) { S._blurHook = true; active.addEventListener('blur', () => { S._blurHook = false; S.redraw(); }, { once: true }); }
      return;
    }
    const focusId = active && main.contains(active) ? active.id || active.dataset.focus : null;
    let html;
    try { html = def.render(); } catch (e) { console.error(e); html = `<div class="bad-box">This screen could not load: ${esc(e.message)}</div>`; }
    const loading = html == null;
    if (loading) html = '<div class="loading"><span class="spin" aria-hidden="true"></span>Loading…</div>';
    main.innerHTML = practiceBar() + html;
    labelCells(main);
    if (loading) { main.setAttribute('aria-busy', 'true'); return; }
    main.removeAttribute('aria-busy');
    if (def.bind) def.bind(main);
    bindPractice(main);
    if (focusId) { const el = document.getElementById(focusId) || $(`[data-focus="${focusId}"]`, main); if (el) el.focus({ preventScroll: true }); }
    if (S.pop && S.pop.render) drawPop();
  }
  S.draw = draw;
  // on a phone, table rows become cards: each cell shows its column name (from the table header)
  function labelCells(root) {
    $$('table.t', root).forEach(t => {
      const heads = $$('thead th', t).map(th => th.textContent.trim());
      $$('tbody tr', t).forEach(tr => Array.from(tr.children).forEach((cell, i) => { if (!cell.dataset.label && heads[i] && i > 0) cell.dataset.label = heads[i]; }));
    });
  }
  function noAccess(main, module) {
    main.innerHTML = `<div class="card pad stack no-access"><h1 class="h1">No access</h1><p class="sub">${esc(R.ROLE_LABEL[S.me.role])} logins cannot open ${esc(R.MODULES[module] || 'this screen')}. Ask an owner if you need it.</p><a class="btn btn-p" href="index.html">Go to the overview</a></div>`;
    main.removeAttribute('aria-busy');
  }
  function practiceBar() {
    if (S.driver.mode !== 'practice') return '';
    return `<div class="practice-bar no-print" role="note"><span>Practice mode · data lives only in this browser · signed in as ${esc(S.me.name)} (${esc(R.ROLE_LABEL[S.me.role])})</span>
      <span class="row" style="gap:16px"><button type="button" data-practice="switch">Switch person</button><button type="button" data-practice="reset">Start over</button></span></div>`;
  }
  function bindPractice(main) {
    const sw = $('[data-practice="switch"]', main), rs = $('[data-practice="reset"]', main);
    if (sw) sw.onclick = async () => { await S.driver.signOut(); location.href = 'SignIn.html'; };
    if (rs) rs.onclick = () => S.confirm({ title: 'Start the practice data over?', body: 'Every practice sale, order and change made in this browser is cleared and the sample data comes back.', ok: 'Start over', danger: true },
      async () => { await S.driver.reset(); location.reload(); });
  }

  /* ================================================================ actions, toasts, popups */
  S.toast = (msg, bad) => {
    const el = $('#toast'); if (!el) return;
    el.textContent = msg; el.className = 'toast' + (bad ? ' bad' : ''); el.hidden = false;
    clearTimeout(S._toastT); S._toastT = setTimeout(() => { el.hidden = true; }, bad ? 6000 : 3200);
  };
  // run a server action: disables the button, shows the answer, returns the result (or null on error)
  S.act = async (name, data, opts = {}) => {
    const btn = opts.btn; const was = btn && btn.innerHTML;
    if (btn) { btn.disabled = true; if (opts.busy) btn.textContent = opts.busy; }
    try {
      const out = await S.driver.act(name, data);
      if (opts.ok) S.toast(typeof opts.ok === 'function' ? opts.ok(out) : opts.ok);
      return out || {};
    } catch (e) {
      const msg = e && e.message ? e.message : 'Something went wrong. Try again.';
      if (opts.errorEl) { opts.errorEl.textContent = msg; opts.errorEl.hidden = false; } else S.toast(msg, true);
      return null;
    } finally {
      if (btn && btn.isConnected) { btn.disabled = false; btn.innerHTML = was; }
    }
  };

  // popups use the designed .pop-bg / .pop markup; on a phone they are sheets you can drag down
  S.pop = null;
  S.open = def => { S.pop = def; drawPop(true); };
  S.close = () => {
    const root = $('#pop-root'); if (root) root.innerHTML = '';
    document.documentElement.style.overflow = '';
    const back = S.pop && S.pop.returnFocus; S.pop = null;
    if (back && back.isConnected) back.focus({ preventScroll: true });
    if (location.hash.length > 1 && S._hashPop) { history.replaceState(null, '', location.pathname + location.search); S._hashPop = false; }
  };
  function drawPop(first) {
    const root = $('#pop-root'); const p = S.pop; if (!root || !p) return;
    const scroll = $('.pop-b', root) ? $('.pop-b', root).scrollTop : 0;
    const active = document.activeElement; const fid = active && root.contains(active) ? active.id || active.dataset.focus : null;
    if (!first && active && root.contains(active) && /INPUT|TEXTAREA|SELECT/.test(active.tagName)) return;   // do not redraw under someone's typing
    const r = p.render();
    if (r === null) return S.close();
    root.innerHTML = `<div class="pop-bg"><div class="pop${p.wide ? ' pop-wide' : ''}" role="dialog" aria-modal="true" aria-labelledby="pop-title">
      <div class="pop-h"><div class="stack" style="gap:8px"><div class="stack" style="gap:2px"><h2 id="pop-title" class="h1 ${p.num ? 'num' : ''}" style="font-size:22px">${r.title}</h2>${r.sub ? `<span class="small">${r.sub}</span>` : ''}</div>${r.chips ? `<div class="row" style="gap:8px;flex-wrap:wrap">${r.chips}</div>` : ''}</div>
      <button class="pop-x" type="button" aria-label="Close"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>
      <div class="pop-b">${r.body}</div>${r.foot ? `<div class="pop-f">${r.foot}</div>` : ''}</div></div>`;
    document.documentElement.style.overflow = 'hidden';
    const bg = $('.pop-bg', root), sheet = $('.pop', root);
    bg.addEventListener('click', e => { if (e.target === bg) S.close(); });
    $('.pop-x', root).onclick = () => S.close();
    labelCells(root);
    if (p.bind) p.bind(root);
    $('.pop-b', root).scrollTop = scroll;
    if (fid) { const el = document.getElementById(fid) || $(`[data-focus="${fid}"]`, root); if (el) el.focus({ preventScroll: true }); }
    else if (first) { const f = $('[autofocus]', root) || $('.pop-x', root); f.focus({ preventScroll: true }); }
    dragToClose($('.pop-h', root), sheet, bg);
  }
  S.drawPop = drawPop;
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && S.pop) S.close(); });
  function dragToClose(head, sheet, bg) {
    const phone = () => matchMedia('(max-width: 760px)').matches;
    const EASE = 'cubic-bezier(.32,.72,0,1)'; let g = null;
    head.addEventListener('pointerdown', e => {
      if (!phone() || e.target.closest('button, a, input, select, textarea')) return;
      g = { id: e.pointerId, y0: e.clientY, y: e.clientY, t: performance.now(), v: 0, dy: 0, h: sheet.getBoundingClientRect().height };
      sheet.style.transition = 'none'; sheet.style.animation = 'none';
      try { head.setPointerCapture(e.pointerId); } catch (err) { /* */ }
    });
    head.addEventListener('pointermove', e => {
      if (!g || e.pointerId !== g.id) return;
      const now = performance.now(), raw = e.clientY - g.y0;
      g.v = (e.clientY - g.y) / Math.max(1, now - g.t); g.y = e.clientY; g.t = now;
      g.dy = raw < 0 ? raw * 0.2 : raw;
      sheet.style.transform = `translateY(${g.dy}px)`;
      bg.style.backgroundColor = `rgba(28,25,23,${(0.48 * (1 - Math.max(0, Math.min(1, g.dy / g.h)))).toFixed(3)})`;
    });
    const end = e => {
      if (!g || e.pointerId !== g.id) return;
      const { dy, v, h } = g; g = null;
      if (dy > h * 0.35 || (v > 0.5 && dy > 16)) {
        const ms = Math.max(160, Math.min(320, (h - dy) / Math.max(v, 1.2)));
        sheet.style.transition = `transform ${ms}ms ${EASE}`; bg.style.transition = `background-color ${ms}ms ease-out`;
        sheet.style.transform = `translateY(${h}px)`; bg.style.backgroundColor = 'rgba(28,25,23,0)';
        setTimeout(S.close, ms);
      } else {
        sheet.style.transition = `transform 300ms ${EASE}`; bg.style.transition = 'background-color 300ms ease-out';
        sheet.style.transform = ''; bg.style.backgroundColor = '';
      }
    };
    head.addEventListener('pointerup', end); head.addEventListener('pointercancel', end);
  }
  // a plain "are you sure" popup
  S.confirm = (o, yes) => S.open({
    returnFocus: document.activeElement,
    render: () => ({ title: esc(o.title), body: `<p class="sub" style="margin:0">${esc(o.body || '')}</p>${o.extra || ''}<p class="err" data-err hidden></p>`,
      foot: `<button class="btn btn-s" type="button" data-no>Cancel</button><button class="btn ${o.danger ? 'btn-p' : 'btn-p'}" type="button" data-yes style="margin-left:auto">${esc(o.ok || 'Confirm')}</button>` }),
    bind: root => {
      $('[data-no]', root).onclick = () => S.close();
      $('[data-yes]', root).onclick = async e => { const b = e.currentTarget; b.disabled = true; const done = await yes(root, b); if (done !== false) S.close(); else b.disabled = false; };
    },
  });
  // read a form's fields by name
  S.form = root => {
    const out = {};
    $$('[name]', root).forEach(el => {
      if (el.type === 'checkbox') out[el.name] = el.checked;
      else if (el.type === 'radio') { if (el.checked) out[el.name] = el.value; }
      else out[el.name] = el.value.trim();
    });
    return out;
  };
  S.download = (name, rows) => {
    const csv = rows.map(r => r.map(v => { const s = String(v == null ? '' : v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }).join(',')).join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }));
    a.download = name; document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  };
  // shared bits of markup
  S.header = (crumb, title, sub, right) => `<header class="top"><div class="stack" style="gap:4px"><span class="crumb">${crumb}</span><h1 class="h1">${title}</h1>${sub ? `<span class="sub num">${sub}</span>` : ''}</div>${right ? `<div class="row" style="flex-wrap:wrap">${right}</div>` : ''}</header>`;
  S.empty = (title, text, action) => `<div class="empty"><b>${esc(title)}</b>${esc(text || '')}${action ? `<div style="margin-top:12px">${action}</div>` : ''}</div>`;
  S.seg = (name, opts, current, label) => `<div class="seg" role="tablist" aria-label="${esc(label || name)}" data-seg="${name}">${opts.map(([v, l, n]) => `<button type="button" role="tab" data-v="${esc(v)}" aria-selected="${v === current}">${l}${n !== undefined ? ` <span class="num">${n}</span>` : ''}</button>`).join('')}</div>`;
  S.bindSeg = (root, name, fn) => $$(`[data-seg="${name}"] button`, root).forEach(b => b.addEventListener('click', () => fn(b.dataset.v)));
  S.loading = () => '<div class="loading"><span class="spin" aria-hidden="true"></span>Loading…</div>';
  S.productLabel = p => `${esc(p.number || p.id)} ${esc(p.name)}`;

  /* ================================================================ the sidebar */
  function applyShell() {
    const me = S.me;
    $$('[data-me="name"]').forEach(el => { el.textContent = me.name; });
    $$('[data-me="role"]').forEach(el => { el.textContent = R.ROLE_LABEL[me.role]; });
    $$('[data-me="initials"]').forEach(el => { el.textContent = initials(me.name); });
    $$('a.nv-i[data-module]').forEach(a => { if (!R.canOpen(me.role, a.dataset.module)) a.hidden = true; });
    // hide a sidebar section when nothing in it is left
    $$('.nv-c').forEach(btn => { const list = btn.nextElementSibling && btn.nextElementSibling.nextElementSibling; const holder = list && list.querySelectorAll ? list : null; if (holder) { const links = $$('a.nv-i', holder); if (links.length && links.every(a => a.hidden)) btn.parentElement.hidden = true; } });
    $$('[data-signout]').forEach(a => a.addEventListener('click', async e => { e.preventDefault(); await S.driver.signOut(); location.href = 'SignIn.html'; }));
    // counts on the sidebar
    S.need('nav:notes', 'notifications', { where: [['roles', 'array-contains', me.role]], orderBy: [['at', 'desc']], limit: 60 });
    if (S.can('fulfilment')) S.need('nav:topack', 'orders', { where: [['fulfilment.status', '==', 'to_pack']] });
    S.need('products', 'products', {});
  }
  function setCount(module, n, label) {
    $$(`a.nv-i[data-module="${module}"]`).forEach(a => {
      let c = $('.nv-count', a);
      if (!n) { if (c) c.remove(); return; }
      if (!c) { c = document.createElement('span'); c.className = 'nv-count num nv-wide'; a.append(c); }
      c.textContent = n; a.setAttribute('aria-label', `${a.title}, ${n} ${label}`);
    });
  }
  function shellCounts() {
    if (!S.me) return;
    const notes = (S.data['nav:notes'] || []).filter(n => !(n.readBy || {})[S.me.uid]);
    setCount('notifications', notes.length, 'unread');
    $$('[data-count="notifications"]').forEach(b => { b.textContent = notes.length; b.hidden = !notes.length; });
    setCount('fulfilment', (S.data['nav:topack'] || []).length, 'to pack');
    const low = (S.data.products || []).filter(p => p.active && (p.type || 'bottle') === 'bottle' && R.availableOf(p) <= (p.reorderLevel || 0)).length;
    if (S.can('inventory')) setCount('inventory', low, 'running low');
  }

  /* ================================================================ sign-in screen */
  function signInScreen(main) {
    const d = S.driver;
    if (d.mode === 'practice') {
      main.innerHTML = `<div class="stack" style="width:100%;max-width:420px;gap:24px">
        <div class="stack" style="gap:2px;align-items:center;text-align:center"><span class="serif" style="font-size:30px;color:var(--ink)">UBANI</span><span style="font-size:13px;color:var(--muted)">Business Suite</span></div>
        <section class="card stack" style="gap:20px"><div class="stack" style="gap:4px"><h1 class="h1" style="font-size:24px">Practice sign-in</h1>
        <span class="sub">Pick who you want to be. Each role sees only its own screens. Practice data stays in this browser.</span></div>
        <div class="who-pick">${d.people.map(p => `<button class="btn btn-s btn-lg" type="button" data-uid="${p.uid}"><span><b>${esc(p.name)}</b></span><span class="small">${esc(R.ROLE_LABEL[p.role])}</span></button>`).join('')}</div></section></div>`;
      $$('[data-uid]', main).forEach(b => b.onclick = async () => { await d.signIn(b.dataset.uid); location.href = 'index.html'; });
    } else d.signInScreen(main);
    main.removeAttribute('aria-busy');
  }

  /* ================================================================ start */
  async function boot() {
    // popups and toasts live inside the app frame, so they get its fonts, buttons and dark mode
    const app = $('.app'); if (app) ['#pop-root', '#toast'].forEach(id => { const el = $(id); if (el) app.append(el); });
    try {
      if (CFG.mode === 'firebase') {
        if (!window.UbaniFirebaseDriver) await new Promise((ok, no) => { const s = document.createElement('script'); s.type = 'module'; s.src = 'assets/firebase-driver.js?v=31'; s.onload = ok; s.onerror = () => no(new Error('The Firebase connection could not load.')); document.head.append(s); });
        S.driver = await window.UbaniFirebaseDriver(CFG, S);
      } else S.driver = practiceDriver();
      S.me = await S.driver.start();
    } catch (e) {
      const main = $('#main'); if (main) main.innerHTML = `<div class="bad-box" style="margin:24px">The Suite could not start: ${esc(e.message)}</div>`;
      console.error(e); return;
    }
    const main = $('#main');
    if (PAGE === 'signin') { if (S.me) { location.href = 'index.html'; return; } return signInScreen(main); }
    if (!S.me) { location.href = 'SignIn.html'; return; }
    applyShell();
    draw();
    // a link like Orders.html#UB-1046 opens that record
    const def = S.pages[PAGE];
    if (def && def.openHash && location.hash.length > 1) { S._hashPop = true; setTimeout(() => def.openHash(decodeURIComponent(location.hash.slice(1))), 60); }
    setInterval(() => { if (!S.pop) S.redraw(); }, 60e3);   // times like "5 min ago" stay true
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => setTimeout(boot)); else setTimeout(boot);
})();
