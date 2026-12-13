/* Business Suite screens: Overview, Notifications, Point of Sale, Cash register, Orders, Returns,
   Online store availability, Promotions. Each draws from live data and sends actions to the rules. */
(function () {
  'use strict';
  const S = window.Suite, R = S.R, { esc, $, $$, aed, when } = S;
  const recentOrders = () => S.need('orders', 'orders', { orderBy: [['createdAt', 'desc']], limit: 400 });
  const days = n => S.need(`daily${n}`, 'dailyTotals', { where: [['date', '>=', S.dayKey(Date.now() - (n - 1) * S.DAY)]], orderBy: [['date', 'asc']] });
  const bottles = () => (S.data.products || []).filter(p => (p.type || 'bottle') === 'bottle').sort((a, b) => a.id.localeCompare(b.id));
  const sum = (rows, f) => rows.reduce((a, r) => a + (typeof f === 'function' ? f(r) : (r[f] || 0)), 0);
  const lineText = o => o.lines.map(l => `${l.qty} × ${esc(l.number)} ${esc(l.name)}`).join(', ');

  /* ================================================================ Overview */
  S.page('overview', {
    module: 'overview',
    render() {
      const me = S.me, money = S.can('finance') || me.role === 'marketing';
      const products = S.data.products;
      const period = S.ui.period || 'month';
      const daily = money ? days(62) : [];
      const orders = S.can('orders') || S.can('fulfilment') ? recentOrders() : [];
      if (!products || (money && !daily) || orders === undefined) return null;
      const now = Date.now(), today = S.dayKey(now), monthStart = today.slice(0, 8) + '01';
      const from = period === 'today' ? today : period === '7' ? S.dayKey(now - 6 * S.DAY) : monthStart;
      const inP = (daily || []).filter(d => d.date >= from);
      const head = S.header('Overview', `${S.greeting()}, ${esc(me.name.replace(/^Sir\s+/, 'Sir ').split(' ')[0] === 'Sir' ? me.name : me.name.split(' ')[0])}`,
        `${S.dateLong(now)} · here is how UBANI is doing`,
        `${money ? S.seg('period', [['today', 'Today'], ['7', '7 days'], ['month', S.dateLong(now).split(' ').pop()]], period, 'Period') : ''}${S.can('pos') ? '<a class="btn btn-p" href="Pos.html">Open POS</a>' : ''}`);
      const toPack = (orders || []).filter(o => o.fulfilment && o.fulfilment.status === 'to_pack');
      const ready = (orders || []).filter(o => o.fulfilment && o.fulfilment.status === 'ready');
      const low = bottles().filter(p => p.active && R.availableOf(p) <= (p.reorderLevel || 0));
      let kpis;
      if (money) {
        const sales = sum(inP, d => d.gross - d.discounts + d.delivery), bottlesN = sum(inP, 'bottles'), n = sum(inP, 'orders');
        const cogsKnown = sum(inP, 'bottlesNoCost') === 0, gross = sales - sum(inP, 'delivery') - sum(inP, 'refunds') - sum(inP, 'vat') - sum(inP, 'cogs');
        const k = (href, label, value, sub, tag) => `<a class="card kpi lift" href="${href}" style="text-decoration:none"><span class="between"><span class="kpi-l">${label}</span>${tag || ''}</span><span class="kpi-v num">${value}</span><span class="kpi-s">${sub}</span></a>`;
        kpis = [
          k(S.can('finance') ? 'Money.html' : 'Reports.html', 'Revenue', aed(sales), `${S.plural(bottlesN, 'bottle')} · VAT incl.`, '<span class="chip plain c-warn">Estimated</span>'),
          k('Orders.html', 'Orders', n, `${sum(inP, 'website')} website · ${sum(inP, 'pos')} POS`),
          k('Money.html', 'Expenses', aed(sum(inP, 'expenses')), 'Entered in Finance'),
          k('Money.html', 'Gross profit', cogsKnown && n ? aed(gross) : '—', cogsKnown ? 'After VAT, refunds and bottle costs' : 'Add batch costs to see this'),
          k('Money.html', 'Net profit', '—', 'Needs bottle costs and Stripe fees'),
          k('Customers.html', 'New customers', sum(inP, 'newCustomers'), 'First purchase in this period'),
          k('Reports.html', 'Average order', n ? aed(Math.round(sales / n)) : '—', 'Per paid order'),
          k('Returns.html', 'Refunds', aed(sum(inP, 'refunds')), `Store credit given: ${aed(sum(inP, 'creditGiven'))}`),
        ].join('');
      } else {
        const todaySales = (orders || []).filter(o => o.channel === 'pos' && S.dayKey(o.createdAt) === today && o.paymentStatus === 'paid');
        const k = (href, label, value, sub) => `<a class="card kpi lift" href="${href}" style="text-decoration:none"><span class="kpi-l">${label}</span><span class="kpi-v num">${value}</span><span class="kpi-s">${sub}</span></a>`;
        kpis = [
          S.can('fulfilment') ? k('Fulfil.html', 'To pack', toPack.length, toPack.length ? `Oldest paid ${when(Math.min(...toPack.map(o => o.paidAt)))}` : 'Nothing waiting') : '',
          S.can('fulfilment') ? k('Fulfil.html', 'Ready for pickup', ready.length, 'Waiting at the boutique') : '',
          S.can('pos') ? k('PosClose.html', 'Counter sales today', todaySales.length, aed(sum(todaySales, 'total'))) : '',
          k(S.can('inventory') ? 'Inventory.html' : 'index.html', 'Running low', low.length, low.length ? low.map(p => p.number).join(', ') : 'Every bottle above its reorder level'),
        ].filter(Boolean).join('');
      }
      // revenue by day, last 14 days
      let chart = '';
      if (money) {
        const list = [];
        for (let i = 13; i >= 0; i--) { const key = S.dayKey(now - i * S.DAY); const d = (daily || []).find(x => x.date === key); list.push({ key, v: d ? d.gross - d.discounts + d.delivery : 0, b: d ? d.bottles : 0 }); }
        const max = Math.max(1, ...list.map(x => x.v)), total = sum(list, 'v');
        chart = `<section class="card pad stack" style="flex:2 1 520px;min-width:0">
          <div class="between"><h2 class="h2">Revenue by day</h2><span class="small num">${S.plural(sum(list, 'b'), 'bottle')} · ${aed(total)} incl. VAT · last 14 days</span></div>
          <div class="row" style="align-items:stretch;gap:12px"><div class="num small" aria-hidden="true" style="display:flex;flex-direction:column;justify-content:space-between;height:180px;text-align:right;width:44px"><span>${S.aedShort(max)}</span><span>${S.aedShort(max / 2)}</span><span>0</span></div>
          <div class="bar-chart" role="img" aria-label="Revenue per day for the last 14 days, ${aed(total)} in total">${list.map((x, i) => `<div class="bar${i === 13 ? ' today' : ''}" title="${i === 13 ? 'Today' : S.keyLabel(x.key)}: ${aed(x.v)} · ${S.plural(x.b, 'bottle')}" style="height:${Math.max(2, Math.round(x.v / max * 178))}px"></div>`).join('')}</div></div>
          <div class="num small" aria-hidden="true" style="display:flex;justify-content:space-between;padding-left:56px"><span>${S.keyLabel(list[0].key)}</span><span>${S.keyLabel(list[7].key)}</span><span>Today</span></div></section>`;
      }
      // needs attention
      const att = [];
      if (S.can('fulfilment') && toPack.length) {
        const oldest = Math.min(...toPack.map(o => o.paidAt || o.createdAt)), hrs = Math.floor((now - oldest) / 3600e3);
        att.push(`<a href="Fulfil.html" class="attn-i lift"><span class="between"><b>${S.plural(toPack.length, 'paid order')} to pack</b><span class="chip ${hrs >= 24 ? 'c-bad' : 'c-warn'}">Oldest ${hrs} h</span></span><span class="small">${toPack.filter(o => o.fulfilment.type === 'courier').length} courier · ${toPack.filter(o => o.fulfilment.type === 'pickup').length} boutique pickup</span></a>`);
      }
      if (S.can('fulfilment') && ready.length) att.push(`<a href="Fulfil.html" class="attn-i lift"><span class="between"><b>${S.plural(ready.length, 'order')} waiting for pickup</b><span class="chip c-info">Boutique</span></span><span class="small">Collected orders are marked done in Fulfilment</span></a>`);
      const pace = paceByProduct(orders || []);
      low.forEach(p => { const a = R.availableOf(p), per = pace[p.id] || 0; att.push(`<a href="${S.can('inventory') ? 'Inventory.html' : 'index.html'}" class="attn-i lift"><span class="between"><b>${S.productLabel(p)} is running low</b><span class="chip c-bad">${a} left</span></span><span class="small">${per ? `About ${Math.max(1, Math.round(a / per))} days at the current pace` : `Reorder level is ${p.reorderLevel}`}</span></a>`); });
      if (S.driver.mode === 'practice' && (me.role === 'owner' || me.role === 'manager')) att.push(`<a href="Integrations.html" class="attn-i lift"><span class="between"><b>Stripe not connected yet</b><span class="chip c-n">Waiting</span></span><span class="small">Card checkout and payouts start once UBANI's Stripe keys are in</span></a>`);
      const attention = `<section class="card pad stack" style="flex:1 1 320px;min-width:0"><div class="between"><h2 class="h2">Needs attention</h2><a href="Notifications.html" style="font-size:13px;font-weight:600">All notifications</a></div>
        <div class="attn">${att.join('') || '<div class="ok-box">Nothing needs attention right now.</div>'}</div></section>`;
      // best sellers and stock
      const inPeriod = (orders || []).filter(o => o.paymentStatus === 'paid' && S.dayKey(o.paidAt || o.createdAt) >= from);
      const sold = {}; inPeriod.forEach(o => o.lines.forEach(l => { sold[l.product] = sold[l.product] || { q: 0, v: 0 }; sold[l.product].q += l.qty; sold[l.product].v += l.qty * l.price; }));
      const best = bottles().map(p => Object.assign({ p }, sold[p.id] || { q: 0, v: 0 })).sort((a, b) => b.q - a.q);
      const maxQ = Math.max(1, ...best.map(b => b.q));
      const bestCard = (S.can('orders') || S.can('fulfilment')) ? `<section class="card pad stack" style="flex:1 1 380px;min-width:0"><div class="between"><h2 class="h2">Best-selling products</h2>${S.can('reports') ? '<a href="Reports.html" style="font-size:13px;font-weight:600">Reports</a>' : ''}</div>
        <div class="stack" style="gap:14px">${best.map(b => `<div class="stack" style="gap:6px"><div class="between"><span><b>${S.productLabel(b.p)}</b></span><span class="num small">${S.plural(b.q, 'bottle')}${S.can('finance') ? ` · ${aed(b.v)}` : ''}</span></div><div class="meter"><span style="width:${Math.round(b.q / maxQ * 100)}%"></span></div></div>`).join('')}</div></section>` : '';
      const stockCard = `<section class="card pad stack" style="flex:1 1 380px;min-width:0"><div class="between"><h2 class="h2">Inventory performance</h2>${S.can('inventory') ? '<a href="Inventory.html" style="font-size:13px;font-weight:600">Inventory</a>' : ''}</div>
        <div class="tbox"><table class="t t-dense"><thead><tr><th scope="col">Product</th><th scope="col" class="r">Can sell</th><th scope="col" class="r">Sold / day</th><th scope="col">Website</th></tr></thead><tbody>
        ${bottles().map(p => `<tr><th scope="row">${S.productLabel(p)}</th><td class="r num" data-label="Can sell">${R.availableOf(p)}</td><td class="r num" data-label="Sold / day">${(pace[p.id] || 0).toFixed(1)}</td><td data-label="Website">${S.stateChip(p)}</td></tr>`).join('')}</tbody></table></div></section>`;
      return `${head}<section class="kpis" aria-label="How UBANI is doing">${kpis}</section>
        <div class="split">${chart}${attention}</div><div class="split">${bestCard}${stockCard}</div>`;
    },
    bind(root) { S.bindSeg(root, 'period', v => { S.ui.period = v; S.redraw(); }); },
  });
  function paceByProduct(orders) {
    const since = Date.now() - 14 * S.DAY, out = {};
    orders.filter(o => o.paymentStatus === 'paid' && (o.paidAt || o.createdAt) >= since).forEach(o => o.lines.forEach(l => { out[l.product] = (out[l.product] || 0) + l.qty / 14; }));
    return out;
  }

  /* ================================================================ Notifications */
  S.page('notifications', {
    module: 'notifications',
    render() {
      const list = S.data['nav:notes'];
      if (!list) return null;
      const tab = S.ui.noteTab || 'all';
      const unread = list.filter(n => !(n.readBy || {})[S.me.uid]);
      const rows = tab === 'unread' ? unread : list;
      const icon = { newOrder: 'c-ok', lowStock: 'c-bad', payment: 'c-warn', refund: 'c-info', late: 'c-warn' };
      const label = { newOrder: 'Order', lowStock: 'Stock', payment: 'Payment', refund: 'Refund or credit', late: 'Waiting' };
      return `${S.header('Workspace', 'Notifications', `${unread.length} unread · sent to ${esc(R.ROLE_LABEL[S.me.role])}`, unread.length ? '<button class="btn btn-s" type="button" data-readall>Mark all as read</button>' : '')}
        ${S.seg('noteTab', [['all', 'All', list.length], ['unread', 'Unread', unread.length]], tab, 'Show')}
        <section class="card" aria-label="Notifications">${rows.length ? rows.map(n => {
          const isNew = !(n.readBy || {})[S.me.uid];
          return `<a class="rowlink" href="${esc(n.link || '#')}" data-note="${esc(n.id)}" style="text-decoration:none">
            <span class="stack" style="gap:2px;flex:1;min-width:0"><span class="row" style="gap:8px;flex-wrap:wrap"><b>${esc(n.title)}</b>${isNew ? '<span class="chip c-warn">New</span>' : ''}</span><span class="small">${esc(n.body)}</span></span>
            <span class="stack" style="gap:4px;align-items:flex-end"><span class="chip ${icon[n.kind] || 'c-n'}">${label[n.kind] || 'Alert'}</span><span class="small num">${S.ago(n.at)}</span></span></a>`;
        }).join('') : S.empty('All caught up', 'New orders, low stock, payments and refunds show here for your role.')}</section>
        <p class="small">Who gets which alert is set in Settings. Customer messages (WhatsApp, email) are on hold for launch.</p>`;
    },
    bind(root) {
      S.bindSeg(root, 'noteTab', v => { S.ui.noteTab = v; S.redraw(); });
      const all = $('[data-readall]', root); if (all) all.onclick = e => S.act('markRead', {}, { btn: e.currentTarget, ok: 'All marked as read' });
      $$('[data-note]', root).forEach(a => a.addEventListener('click', () => { S.driver.act('markRead', { id: a.dataset.note }).catch(() => {}); }));
    },
  });

  /* ================================================================ Point of Sale */
  const ticket = () => (S.ui.ticket = S.ui.ticket || { lines: {}, pct: 0, reason: '', payment: 'card_machine', phone: '', name: '', consent: false, found: undefined, last: '' });
  S.page('pos', {
    module: 'pos',
    render() {
      const products = S.data.products;
      const reg = S.need('register', `registers/${S.dayKey(Date.now())}`);
      if (!products || reg === undefined) return null;
      const t = ticket();
      const settings = S.need('settings', 'settings/store');
      const rate = (settings && settings.vatRate) || 5;
      const list = bottles().filter(p => p.active);
      const lines = Object.entries(t.lines).filter(([, q]) => q > 0).map(([id, q]) => ({ p: list.find(x => x.id === id), q })).filter(l => l.p);
      const sub = lines.reduce((a, l) => a + l.p.price * l.q, 0);
      const disc = Math.round(sub * t.pct / 100), total = sub - disc;
      const limit = R.DISCOUNT_LIMIT[S.me.role] || 0;
      const regLine = !reg ? 'Register not opened yet today' : reg.status === 'closed' ? `Register closed by ${esc(reg.closedBy)}` : `register open since ${S.hm(reg.openedAt)} · today ${S.plural((reg.sales || []).length, 'sale')}, ${aed((reg.cashSales || 0) + (reg.cardSales || 0) + (reg.creditUsed || 0))}`;
      const found = t.found;
      const credit = found && found.credit ? found.credit : 0;
      return `${S.header('Sales &amp; Commerce', 'Point of Sale', `${esc(S.me.name)} · ${regLine}`, `<a class="btn btn-s" href="Returns.html">Refund or exchange</a><a class="btn btn-s" href="PosClose.html">Cash register</a>`)}
        ${reg && reg.status === 'closed' ? `<div class="warn-box">The register is closed for today. <a href="PosClose.html">Open it again</a> to keep selling.</div>` : ''}
        ${!reg ? `<div class="warn-box">Count the drawer and <a href="PosClose.html">open the register</a> first. Sales still work; the float is then counted as not entered.</div>` : ''}
        <div class="split">
          <section class="stack" aria-label="Add bottles" style="flex:3 1 520px;min-width:0;gap:16px">
            <div class="card pad stack" style="gap:12px;border-color:var(--accent)">
              <label class="lab" style="color:var(--accent-text)">Type the SKU or product number
                <span class="row"><input class="fld num" id="pos-sku" placeholder="054 or UB-054-EDP" autocomplete="off" autocapitalize="characters" autocorrect="off" spellcheck="false" enterkeyhint="done" style="flex:1"><button class="btn btn-p" type="button" data-addsku style="height:44px">Add</button></span></label>
              <span role="status" class="small" data-skumsg style="font-weight:600;color:var(--ok)">${esc(t.last)}</span>
            </div>
            <span class="h3">Or tap a product</span>
            <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:12px">
              ${list.map(p => { const a = R.availableOf(p), q = t.lines[p.id] || 0; return `<div class="card" style="padding:16px;display:flex;flex-direction:column;gap:12px;${q ? 'border-color:var(--accent);' : ''}">
                <div class="between" style="align-items:flex-start"><span class="serif" style="font-size:44px;line-height:1;color:var(--accent-text)">${esc(p.number)}</span><span class="chip plain ${a <= (p.reorderLevel || 0) ? 'c-bad' : 'c-n'}">${a} left</span></div>
                <div class="stack" style="gap:3px"><b style="font-size:17px">${esc(p.name)}</b><span class="small num">${esc(p.sku)}${p.ean ? ` · ${esc(p.ean)}` : ''}</span><span class="small num">${aed(p.price)}</span></div>
                <div class="row"><button class="btn btn-s btn-sq" type="button" data-dec="${p.id}" aria-label="Remove one ${esc(p.sku)}" ${q ? '' : 'disabled'}>−</button>
                <span class="num" aria-live="polite" style="min-width:28px;text-align:center;font-size:18px;font-weight:600">${q}</span>
                <button class="btn btn-p btn-sq" type="button" data-inc="${p.id}" aria-label="Add one ${esc(p.sku)}" ${q >= a ? 'disabled' : ''}>+</button></div></div>`; }).join('')}
            </div>
            <div class="card pad form-grid">
              <label class="lab">Customer phone (optional)<input class="fld num" id="pos-phone" type="tel" inputmode="tel" autocomplete="off" value="${esc(t.phone)}" placeholder="050 123 4567"></label>
              <div class="lab">${found ? 'Found in customers' : 'Name (for a new customer)'}
                ${found ? `<a href="Customers.html#${esc(found.id)}" class="found"><b>${esc(found.name || 'No name yet')}</b><span class="small">${S.plural(found.orders || 0, 'order')}${credit ? ` · ${aed(credit)} credit` : ''}</span></a>`
                  : `<input class="fld" id="pos-name" autocomplete="off" value="${esc(t.name)}" placeholder="${t.phone ? 'New customer' : 'Optional'}">`}</div>
              <label class="check full"><input type="checkbox" id="pos-consent" ${t.consent ? 'checked' : ''} ${t.phone ? '' : 'disabled'}>${found && found.consents && found.consents.email && found.consents.email.agreed ? 'Already agreed to UBANI emails' : 'They agreed to get UBANI emails'}</label>
            </div>
          </section>
          <aside class="card pad stack side-sticky" aria-label="Ticket" style="flex:2 1 340px;min-width:0;gap:16px">
            <h2 class="h2">Ticket</h2>
            ${lines.length ? lines.map(l => `<div class="between num" style="font-size:15px;align-items:flex-start"><span class="stack" style="gap:2px"><span>${l.q} × ${S.productLabel(l.p)}</span><span class="small">${esc(l.p.sku)}</span></span><b>${aed(l.p.price * l.q)}</b></div>`).join('') : '<p class="small" style="margin:0">Add bottles to start a sale.</p>'}
            <div class="stack" style="gap:8px"><span class="h3">In-store discount (needs a reason)</span><div class="row" style="flex-wrap:wrap">
              ${[0, 5, 10, 15, 20].filter(p => p <= Math.max(limit, 0) || p === 0).map(p => `<button class="opt" type="button" data-pct="${p}" aria-pressed="${t.pct === p}">${p ? p + '%' : 'None'}</button>`).join('')}</div>
              ${t.pct ? `<input class="fld" id="pos-reason" placeholder="Reason, e.g. launch week, regular customer" value="${esc(t.reason)}">` : ''}
              <span class="small">${esc(R.ROLE_LABEL[S.me.role])} can give up to ${limit}%.</span></div>
            <div class="stack" style="gap:8px"><span class="h3">Paid with</span><div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px">
              ${[['cash', 'Cash'], ['card_machine', 'Card machine'], ['store_credit', 'Store credit']].map(([v, l]) => `<button class="opt" type="button" data-pay="${v}" aria-pressed="${t.payment === v}" ${v === 'store_credit' && credit < total ? 'disabled' : ''}>${l}</button>`).join('')}</div>
              ${t.payment === 'store_credit' ? `<span class="small">${aed(credit)} credit available</span>` : ''}</div>
            <div class="stack num divider" style="gap:8px;padding-top:12px;color:var(--muted)">
              <div class="between"><span>Subtotal</span><span>${aed(sub)}</span></div>
              <div class="between"><span>Discount</span><span>${disc ? '− ' : ''}${aed(disc)}</span></div>
              <div class="between"><span>VAT included (${rate}%)</span><span>${aed(R.vatIn(total, rate))}</span></div>
              <div class="between" style="font-size:26px;font-weight:600;color:var(--ink)"><span>Total</span><span>${aed(total)}</span></div></div>
            <p class="err" data-poserr hidden></p>
            <button class="btn btn-p btn-lg" type="button" data-sell ${lines.length && !(reg && reg.status === 'closed') ? '' : 'disabled'}>Complete sale · ${aed(total)}</button>
            ${lines.length ? '<button class="btn btn-g" type="button" data-clear>Clear the ticket</button>' : ''}
          </aside></div>`;
    },
    bind(root) {
      const t = ticket();
      const findSku = v => { const s = v.trim().toUpperCase(); return bottles().find(p => p.id === s || p.number === s || (p.sku || '').toUpperCase() === s || p.ean === s); };
      const add = (id, n) => { const p = bottles().find(x => x.id === id); if (!p) return; const q = Math.max(0, Math.min(R.availableOf(p), (t.lines[id] || 0) + n)); t.lines[id] = q; if (n > 0) t.last = `Last added: ${p.number} ${p.name}`; S.draw(); };
      $$('[data-inc]', root).forEach(b => b.onclick = () => add(b.dataset.inc, 1));
      $$('[data-dec]', root).forEach(b => b.onclick = () => add(b.dataset.dec, -1));
      const sku = $('#pos-sku', root);
      const addSku = () => { const p = findSku(sku.value); if (!p) { $('[data-skumsg]', root).textContent = `No product matches “${sku.value}”.`; $('[data-skumsg]', root).style.color = 'var(--bad)'; return; } sku.value = ''; add(p.id, 1); setTimeout(() => { const f = $('#pos-sku'); if (f) f.focus(); }); };
      sku.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); addSku(); } });
      $('[data-addsku]', root).onclick = addSku;
      $$('[data-pct]', root).forEach(b => b.onclick = () => { t.pct = Number(b.dataset.pct); S.draw(); if (t.pct) setTimeout(() => { const r = $('#pos-reason'); if (r) r.focus(); }); });
      $$('[data-pay]', root).forEach(b => b.onclick = () => { t.payment = b.dataset.pay; S.draw(); });
      const reason = $('#pos-reason', root); if (reason) reason.oninput = () => { t.reason = reason.value; };
      const name = $('#pos-name', root); if (name) name.oninput = () => { t.name = name.value; };
      $('#pos-consent', root).onchange = e => { t.consent = e.target.checked; };
      const phone = $('#pos-phone', root);
      phone.addEventListener('change', async () => {
        t.phone = phone.value.trim(); t.found = undefined;
        if (t.phone) { try { const key = R.customerKey({ phone: R.cleanPhone(t.phone) }); t.found = await S.driver.get(`customers/${key}`); if (t.found && t.found.consents && t.found.consents.email) t.consent = !!t.found.consents.email.agreed; } catch (e) { S.toast(e.message, true); } }
        S._typingHold = false; S.draw(); S._typingHold = true;
      });
      const clear = $('[data-clear]', root); if (clear) clear.onclick = () => { S.ui.ticket = null; S.draw(); };
      $('[data-sell]', root).onclick = async e => {
        const err = $('[data-poserr]', root); err.hidden = true;
        const out = await S.act('posSale', {
          lines: Object.entries(t.lines).filter(([, q]) => q > 0).map(([product, qty]) => ({ product, qty })),
          payment: t.payment, discountPct: t.pct, discountReason: t.reason,
          customer: t.phone ? { phone: t.phone, name: t.name } : null, consent: t.phone ? { email: t.consent } : null,
        }, { btn: e.currentTarget, busy: 'Saving the sale…', errorEl: err });
        if (out) { S.ui.ticket = null; S.ui.lastSale = out; S.toast(`Sale ${out.id || out.number} saved · ${aed(out.total)}`); S.draw(); }
      };
    },
  });

  /* ================================================================ Cash register */
  S.page('posclose', {
    module: 'pos',
    render() {
      const today = S.dayKey(Date.now());
      const reg = S.need('register', `registers/${today}`);
      const past = S.need('registers', 'registers', { orderBy: [['date', 'desc']], limit: 8 });
      if (reg === undefined || !past) return null;
      const head = S.header('Sales &amp; Commerce · Point of Sale', 'Cash register', S.dateLong(Date.now()), '<a class="btn btn-s" href="Pos.html">Back to sale</a>');
      const lastCloses = past.filter(r => r.status === 'closed').slice(0, 6);
      const closesTable = `<section class="card stack" style="gap:0"><div class="pad"><h2 class="h2">Last closes</h2></div>${lastCloses.length ? `<div class="tbox"><table class="t"><thead><tr><th scope="col">Day</th><th scope="col">Closed by</th><th scope="col" class="r">Expected cash</th><th scope="col" class="r">Counted</th><th scope="col" class="r">Difference</th></tr></thead><tbody>
        ${lastCloses.map(r => `<tr><th scope="row" class="num">${S.keyLabel(r.date)}</th><td>${esc(r.closedBy)}</td><td class="r num">${aed(r.expected)}</td><td class="r num">${aed(r.counted)}</td><td class="r num">${r.difference ? `${r.difference > 0 ? '+' : '−'} ${aed(Math.abs(r.difference))}${r.note ? ` · <span title="${esc(r.note)}">note</span>` : ''}` : '0'}</td></tr>`).join('')}</tbody></table></div>` : `<div class="pad">${S.empty('No closes yet', 'Each evening, count the drawer and close the register here.')}</div>`}</section>`;
      if (!reg || (reg.status === 'open' && reg.float == null) || reg.status === 'closed') {
        return `${head}<div class="split"><section class="card pad stack" style="flex:1 1 360px;gap:16px"><h2 class="h2">${reg && reg.status === 'closed' ? 'Open the register again' : 'Open the register'}</h2>
          <p class="sub" style="margin:0">${reg && reg.status === 'closed' ? `Closed by ${esc(reg.closedBy)} at ${S.hm(reg.closedAt)}. Opening again keeps today’s sales and adds a new count.` : 'Count the cash in the drawer before the first sale.'}</p>
          <label class="lab">Opening float (AED)<input class="fld num" id="float" type="number" inputmode="decimal" min="0" step="1" value="${reg && reg.float != null ? reg.float / 100 : 500}"></label>
          <p class="err" data-err hidden></p><button class="btn btn-p" type="button" data-open>Open the register</button></section>
          ${reg ? summary(reg) : ''}</div>${closesTable}`;
      }
      const expected = (reg.float || 0) + (reg.cashSales || 0) - (reg.cashRefunds || 0);
      return `${head}<div class="stats">${[['Opening float', aed(reg.float), `Counted ${S.hm(reg.openedAt)} by ${esc(reg.openedBy)}`],
        ['Cash sales', aed(reg.cashSales), S.plural((reg.sales || []).filter(s => s.payment === 'cash').length, 'sale')],
        ['Card machine', aed(reg.cardSales), S.plural((reg.sales || []).filter(s => s.payment === 'card_machine').length, 'sale')],
        ['Cash refunds', aed(reg.cashRefunds || 0), `Store credit used: ${aed(reg.creditUsed || 0)}`]].map(([l, v, s]) => `<div><span class="kpi-l">${l}</span><span class="kpi-v num">${v}</span><span class="kpi-s">${s}</span></div>`).join('')}</div>
        <div class="split">${summary(reg)}
          <section class="card pad stack" style="flex:1 1 320px;gap:16px"><h2 class="h2">Count the drawer</h2>
            <div class="between num"><span>Float + cash sales − cash refunds</span><b>${aed(expected)}</b></div>
            <label class="lab">Cash counted (AED)<input class="fld num" id="counted" type="number" inputmode="decimal" min="0" step="0.5" data-live="1"></label>
            <div data-match class="small"></div>
            <label class="lab" data-notewrap hidden>Note on the difference<textarea class="fld" id="note" placeholder="What happened?"></textarea></label>
            <p class="err" data-err hidden></p><button class="btn btn-p" type="button" data-close>Close the register</button></section></div>${closesTable}`;
      function summary(r) {
        return `<section class="card stack" style="flex:2 1 480px;min-width:0;gap:0"><div class="pad"><h2 class="h2">Today’s counter sales</h2></div>${(r.sales || []).length ? `<div class="tbox"><table class="t"><thead><tr><th scope="col">Sale</th><th scope="col">Time</th><th scope="col">Products</th><th scope="col">Paid with</th><th scope="col" class="r">Total</th></tr></thead><tbody>
          ${r.sales.slice().reverse().map(s => `<tr><th scope="row" class="num"><a href="Orders.html#${esc(s.number)}">${esc(s.number)}</a></th><td class="num">${S.hm(s.at)}</td><td class="num small">${s.lines.map(l => `${l.qty} × ${esc(l.sku)}${l.batches.length ? ` · ${esc(l.batches.join(', '))}` : ''}`).join('<br>')}</td><td>${S.PAY_METHOD[s.payment]}</td><td class="r num">${aed(s.total)}</td></tr>`).join('')}</tbody></table></div>` : `<div class="pad">${S.empty('No counter sales yet today', '')}</div>`}</section>`;
      }
    },
    bind(root) {
      const open = $('[data-open]', root);
      if (open) open.onclick = async e => { const out = await S.act('openRegister', { float: $('#float', root).value }, { btn: e.currentTarget, errorEl: $('[data-err]', root), ok: 'Register open' }); if (out) S.draw(); };
      const counted = $('#counted', root);
      if (counted) {
        const reg = S.data.register, expected = (reg.float || 0) + (reg.cashSales || 0) - (reg.cashRefunds || 0);
        counted.oninput = () => {
          const v = Math.round(Number(counted.value) * 100), d = v - expected;
          $('[data-match]', root).innerHTML = counted.value === '' ? '' : d === 0 ? '<span class="ok-box" style="display:block">Matches, nothing missing</span>' : `<span class="warn-box" style="display:block">${d > 0 ? 'Over' : 'Short'} by ${aed(Math.abs(d))}. Add a note.</span>`;
          $('[data-notewrap]', root).hidden = counted.value === '' || d === 0;
        };
        $('[data-close]', root).onclick = e => S.confirm({ title: 'Close the register for today?', body: 'Counter sales stop until it is opened again.', ok: 'Close the register' },
          async () => !!(await S.act('closeRegister', { counted: counted.value, note: ($('#note', root) || {}).value || '' }, { btn: e.currentTarget, errorEl: $('[data-err]', root), ok: 'Register closed' })));
      }
    },
  });

  /* ================================================================ Orders */
  function orderPop(number) {
    S.open({
      num: true, wide: true, returnFocus: document.activeElement,
      render() {
        const o = (S.data.orders || []).find(x => x.id === number) || (S.data[`order:${number}`]);
        if (!o) { S.need(`order:${number}`, `orders/${number}`); return { title: esc(number), body: S.loading() }; }
        const rate = 5;
        const cust = o.customer;
        const canCancel = S.allowed('cancelOrder') && !['with_courier', 'done', 'cancelled'].includes(o.fulfilment.status) && ['paid', 'awaiting'].includes(o.paymentStatus);
        return {
          title: esc(o.id),
          sub: `${o.channel === 'pos' ? 'Counter' : 'Website'} · ${when(o.createdAt)}${o.by ? ` · ${esc(o.by)}` : ''}`,
          chips: S.payChip(o) + S.fulChip(o) + (o.oversold ? S.chip('c-bad', 'Stock ran short') : ''),
          body: `<div class="pop-sec"><span class="lab-t">Products</span><div class="lines">
              ${o.lines.map(l => `<div><span class="stack" style="gap:2px;min-width:0"><b>${l.qty} × ${esc(l.number)} ${esc(l.name)}</b><span class="small num">${esc(l.sku)}${(l.batches || []).length ? ` · batch ${l.batches.map(b => esc(b.batchNo) + (b.qty !== l.qty ? ` (${b.qty})` : '')).join(', ')}` : ''}${(o.returned || {})[l.product] ? ` · ${o.returned[l.product]} returned` : ''}</span></span><span class="num" style="font-weight:600;white-space:nowrap">${aed(l.price * l.qty)}</span></div>`).join('')}</div>
              <div class="stack" style="gap:6px;padding:4px 4px 0">
                ${o.discount ? `<div class="sumrow num"><span>Discount${o.discountPct ? ` ${o.discountPct}%` : ''}${o.promoCode ? ` · ${esc(o.promoCode)}` : ''}${o.discountReason ? ` · ${esc(o.discountReason)}` : ''}</span><span>− ${aed(o.discount)}</span></div>` : ''}
                ${o.channel === 'website' ? `<div class="sumrow num"><span>Delivery</span><span>${o.deliveryFee ? aed(o.deliveryFee) : 'Free'}</span></div>` : ''}
                <div class="sumrow num"><span>VAT ${rate}% included</span><span>${aed(o.vat)}</span></div>
                ${o.refunded ? `<div class="sumrow num"><span>Refunded</span><span>− ${aed(o.refunded)}</span></div>` : ''}
                <div class="sumrow total num"><span>Total</span><span>${aed(o.total)}</span></div></div></div>
            <dl class="kv" style="margin:0">
              <div><dt>Customer</dt><dd style="margin:0">${cust ? `${S.can('customers') ? `<a href="Customers.html#${esc(cust.id)}">${esc(cust.name || 'No name')}</a>` : esc(cust.name || 'No name')}<br><span class="small num">${esc(S.maskPhone(cust.phone) || cust.email || '')}</span>` : 'Walk-in'}</dd></div>
              <div><dt>Delivery</dt><dd style="margin:0">${o.fulfilment.type === 'pickup' ? 'Boutique pickup' : o.fulfilment.type === 'courier' ? `Courier${o.fulfilment.tracking ? `<br><span class="small num">Tracking ${esc(o.fulfilment.tracking)}</span>` : ''}${o.shipping && o.shipping.address ? `<br><span class="small">${esc([o.shipping.address.line1, o.shipping.address.city].filter(Boolean).join(', '))}</span>` : ''}` : 'Handed over at the counter'}</dd></div>
              <div><dt>Payment</dt><dd style="margin:0">${esc(S.PAY_METHOD[o.paymentMethod] || (o.paymentStatus === 'awaiting' ? 'Waiting for Stripe' : '—'))}${o.paymentIntent ? `<br><span class="small num">${esc(o.paymentIntent.slice(0, 7))}•••• (Stripe)</span>` : ''}</dd></div>
              ${o.gift && o.gift.is ? `<div><dt>Gift</dt><dd style="margin:0">${esc(o.gift.message || 'Gift, no message')}</dd></div>` : ''}
              <div style="grid-column:1/-1"><dt>History</dt><dd class="stack" style="margin:0">${o.history.map(h => `<span class="num" style="font-size:13px"><span class="small">${when(h.at)}</span> · ${esc(h.what)}${h.by ? ` <span class="small">· ${esc(h.by)}</span>` : ''}</span>`).join('')}</dd></div>
            </dl>
            ${canCancel ? `<div class="pop-sec divider" style="padding-top:16px"><span class="lab-t">Cancel</span><div class="row" style="flex-wrap:wrap;gap:8px"><button class="btn btn-sm btn-d" type="button" data-cancel>Cancel order${o.paymentStatus === 'paid' ? ' and refund' : ''}</button>${o.channel === 'website' && o.paymentStatus === 'paid' ? '<span class="small">Card payments are refunded in Stripe automatically.</span>' : ''}</div></div>` : ''}`,
          foot: `<button class="btn btn-s" type="button" data-print>Print receipt</button>
            ${o.paymentStatus === 'paid' && S.can('returns') ? `<a class="btn btn-s" href="Returns.html#${esc(o.id)}">Start a return</a>` : ''}
            ${o.channel === 'website' && S.can('fulfilment') && !['done', 'cancelled', 'held'].includes(o.fulfilment.status) ? `<a class="btn btn-p" href="Fulfil.html#${esc(o.id)}" style="margin-left:auto">Open in fulfilment</a>` : ''}`,
        };
      },
      bind(root) {
        const c = $('[data-cancel]', root);
        if (c) c.onclick = () => S.confirm({ title: `Cancel ${number}?`, body: 'The bottles go back into their batches. A paid card order is refunded in full.', ok: 'Cancel the order', danger: true,
          extra: '<label class="lab" style="margin-top:12px">Reason<input class="fld" id="cancel-reason" autofocus placeholder="e.g. customer asked, wrong address"></label>' },
          async (r, b) => !!(await S.act('cancelOrder', { order: number, reason: $('#cancel-reason', r).value }, { btn: b, errorEl: $('[data-err]', r), ok: `${number} cancelled` })));
        $('[data-print]', root).onclick = () => receipt(number);
      },
    });
  }
  S.orderPop = orderPop;
  function receipt(number) {
    const o = (S.data.orders || []).find(x => x.id === number) || S.data[`order:${number}`];
    const set = S.data.settings || {};
    const w = window.open('', '_blank', 'width=420,height=640');
    if (!w) return S.toast('Allow pop-ups to print the receipt.', true);
    w.document.write(`<!doctype html><title>${esc(o.id)}</title><body style="font:14px/1.5 system-ui;padding:24px;max-width:360px">
      <div style="text-align:center;letter-spacing:.3em;font-size:18px">UBANI</div><p style="text-align:center;margin:4px 0 16px;font-size:12px">${esc(set.tradingName || 'UBANI')}${set.trn ? ` · TRN ${esc(set.trn)}` : ''}<br>Flamingo Mall, Al Zorah, Ajman</p>
      <p><b>${set.trn ? 'Tax invoice' : 'Receipt'} ${esc(o.id)}</b><br>${new Date(o.createdAt).toLocaleString('en-GB', { timeZone: 'Asia/Dubai' })}</p>
      <table style="width:100%;border-collapse:collapse">${o.lines.map(l => `<tr><td>${l.qty} × ${esc(l.number)} ${esc(l.name)}<br><small>${esc(l.sku)}</small></td><td style="text-align:right">${aed(l.price * l.qty)}</td></tr>`).join('')}
      ${o.discount ? `<tr><td>Discount</td><td style="text-align:right">− ${aed(o.discount)}</td></tr>` : ''}${o.deliveryFee ? `<tr><td>Delivery</td><td style="text-align:right">${aed(o.deliveryFee)}</td></tr>` : ''}
      <tr><td><b>Total</b></td><td style="text-align:right"><b>${aed(o.total)}</b></td></tr><tr><td>VAT ${set.vatRate || 5}% included</td><td style="text-align:right">${aed(o.vat)}</td></tr></table>
      <p>Paid: ${esc(S.PAY_METHOD[o.paymentMethod] || '')}</p><p style="font-size:12px">Not for you? Bring it back while the scent is still above the line for full store credit.</p>
      <script>print()<\/script></body>`);
    w.document.close();
  }
  S.page('orders', {
    module: 'orders',
    openHash: id => orderPop(id),
    render() {
      const orders = recentOrders();
      if (!orders) return null;
      S.need('settings', 'settings/store');
      const tab = S.ui.orderTab || 'all', q = (S.ui.orderQ || '').toLowerCase();
      const visible = orders.filter(o => o.paymentStatus !== 'expired' || tab === 'look');
      const look = o => o.oversold || o.paymentStatus === 'failed' || (o.fulfilment.status === 'to_pack' && Date.now() - (o.paidAt || 0) > 24 * 3600e3);
      const counts = { all: visible.length, website: visible.filter(o => o.channel === 'website').length, pos: visible.filter(o => o.channel === 'pos').length, look: orders.filter(look).length };
      let rows = tab === 'website' ? visible.filter(o => o.channel === 'website') : tab === 'pos' ? visible.filter(o => o.channel === 'pos') : tab === 'look' ? orders.filter(look) : visible;
      if (q) rows = rows.filter(o => [o.id, o.customer && o.customer.name, o.customer && o.customer.phone, o.customer && o.customer.email, ...o.lines.map(l => l.sku + ' ' + l.number)].join(' ').toLowerCase().includes(q));
      return `${S.header('Sales &amp; Commerce', 'Orders', `${orders.length} most recent`, `<button class="btn btn-s" type="button" data-csv>Export CSV</button>${S.driver.mode === 'practice' ? '<button class="btn btn-s" type="button" data-sim>Practice: website order</button>' : ''}${S.can('pos') ? '<a class="btn btn-p" href="Pos.html">New POS sale</a>' : ''}`)}
        <div class="between">${S.seg('orderTab', [['all', 'All', counts.all], ['website', 'Website', counts.website], ['pos', 'POS', counts.pos], ['look', 'Needs a look', counts.look]], tab, 'Channel')}
          <label><span class="sr">Search orders</span><input class="fld" type="search" id="order-q" enterkeyhint="search" placeholder="Order no., name, phone, SKU" value="${esc(S.ui.orderQ || '')}" data-live="1"></label></div>
        <section class="card" aria-label="Orders">${rows.length ? `<div class="tbox"><table class="t"><thead><tr><th scope="col">Order</th><th scope="col">Customer</th><th scope="col">Channel</th><th scope="col">Payment</th><th scope="col">Fulfilment</th><th scope="col" class="r">Total</th></tr></thead><tbody>
          ${rows.slice(0, 200).map(o => `<tr class="tap" data-order="${esc(o.id)}"><th scope="row" class="num" data-label="Order"><button class="linkbtn" type="button">${esc(o.id)}</button></th>
            <td data-label="Customer">${esc((o.customer && R.shortName(o.customer.name)) || (o.channel === 'pos' ? 'Walk-in' : 'Waiting for payment'))}<br><span class="small num">${when(o.createdAt)}</span></td>
            <td class="m-hide" data-label="Channel">${o.channel === 'pos' ? 'POS' : 'Website'}</td><td data-label="Payment">${S.payChip(o)}</td><td data-label="Fulfilment">${S.fulChip(o)}</td>
            <td class="r num" data-label="Total" style="font-weight:600">${aed(o.total)}</td></tr>`).join('')}</tbody></table></div>`
          : `<div class="pad">${S.empty(q ? 'No orders match' : 'No orders yet', q ? 'Try a different name, phone or order number.' : 'Website orders arrive here once paid; counter sales are added from the POS.')}</div>`}</section>`;
    },
    bind(root) {
      S.bindSeg(root, 'orderTab', v => { S.ui.orderTab = v; S.redraw(); });
      const q = $('#order-q', root);
      q.oninput = () => { S.ui.orderQ = q.value; clearTimeout(S._qT); S._qT = setTimeout(() => { S._typingHold = false; S.draw(); S._typingHold = true; const f = $('#order-q'); if (f) { f.focus(); f.setSelectionRange(f.value.length, f.value.length); } }, 250); };
      $$('[data-order]', root).forEach(tr => tr.onclick = () => orderPop(tr.dataset.order));
      $('[data-csv]', root).onclick = () => S.download(`ubani-orders-${S.dayKey(Date.now())}.csv`, [['Order', 'Date', 'Channel', 'Customer', 'Products', 'Payment', 'Fulfilment', 'Discount', 'Delivery', 'VAT', 'Total']]
        .concat((S.data.orders || []).map(o => [o.id, new Date(o.createdAt).toISOString(), o.channel, o.customer ? o.customer.name : '', o.lines.map(l => `${l.qty}x ${l.sku}`).join(' '), o.paymentStatus, o.fulfilment.status, (o.discount || 0) / 100, (o.deliveryFee || 0) / 100, (o.vat || 0) / 100, o.total / 100])));
      const sim = $('[data-sim]', root);
      if (sim) sim.onclick = async () => {
        const avail = bottles().filter(p => R.availableOf(p) > 0); if (!avail.length) return S.toast('Nothing in stock to sell.', true);
        const p = avail[Math.floor(Math.random() * avail.length)];
        const n = await S.driver.websiteOrder([{ id: p.id, qty: 1 }], Math.random() < .5 ? 'pickup' : 'courier').catch(e => { S.toast(e.message, true); return null; });
        if (n) S.toast(`Practice website order ${n} paid · it is waiting in Fulfilment`);
      };
    },
  });

  /* ================================================================ Returns and store credit */
  S.page('returns', {
    module: 'returns',
    openHash: id => { S.ui.ret = { order: id }; S.redraw(); },
    render() {
      const list = S.need('returns', 'returns', { orderBy: [['at', 'desc']], limit: 60 });
      const orders = recentOrders();
      if (!list || !orders) return null;
      const r = S.ui.ret = S.ui.ret || {};
      const o = r.order ? orders.find(x => x.id === r.order.toUpperCase()) : null;
      const boss = S.me.role === 'owner' || S.me.role === 'manager';
      const line = o && r.product ? o.lines.find(l => l.product === r.product) : null;
      const share = o && o.subtotal ? (o.subtotal - (o.discount || 0)) / o.subtotal : 1;
      const amount = line ? Math.round(line.price * share) : 0;
      const creditOut = list.filter(x => x.outcome === 'credit').reduce((a, x) => a + x.amount, 0);
      const steps = `<section class="card pad stack" style="flex:3 1 520px;min-width:0;gap:20px"><h2 class="h2">New return</h2>
        <label class="lab">Step 1 · Which order<span class="row"><input class="fld num" id="ret-order" placeholder="UB-1046 or C-0318" value="${esc(r.order || '')}" style="flex:1" autocapitalize="characters"><button class="btn btn-s" type="button" data-find>Find</button></span>
          ${r.order && !o ? '<span class="err">No paid order with that number in the last 400 orders.</span>' : ''}</label>
        ${o ? `<div class="stack" style="gap:8px"><span class="h3">Which bottle</span>${o.lines.map(l => { const back = (o.returned || {})[l.product] || 0; return `<button class="pick" type="button" data-prod="${esc(l.product)}" aria-pressed="${r.product === l.product}" ${back >= l.qty ? 'disabled' : ''}>
            <span class="between" style="width:100%"><b><span class="serif" style="font-size:22px">${esc(l.number)}</span> ${esc(l.name)}</b><span class="num">${aed(Math.round(l.price * share))}</span></span>
            <span class="small">${o.id} · ${esc((o.customer && R.shortName(o.customer.name)) || 'Walk-in')} · bought ${S.dateShort(o.createdAt)} · ${esc(l.sku)}${(l.batches || [])[0] ? ` · batch ${esc(l.batches[0].batchNo)}` : ''}${back ? ` · ${back} of ${l.qty} already back` : ''}</span></button>`; }).join('')}</div>` : ''}
        ${line ? `<div class="stack" style="gap:8px"><span class="h3">Step 2 · Hold it up to the light. Is the perfume still above the first line?</span>
          <div class="row" style="flex-wrap:wrap"><button class="opt" type="button" data-above="1" aria-pressed="${r.above === true}">Yes, above the line</button><button class="opt" type="button" data-above="0" aria-pressed="${r.above === false}">No, below the line</button></div></div>` : ''}
        ${line && r.above !== undefined ? `<div class="stack" style="gap:12px"><span class="h3">Step 3 · What they get</span>
          ${r.above ? (o.customer ? `<div class="ok-box">Full store credit to ${esc(o.customer.name || 'this customer')}, saved on their phone number. Use at the counter.</div>` : '<div class="warn-box">This sale has no customer. Store credit needs a phone number on the order.</div>')
            : `<div class="warn-box">Below the line the bottle is not eligible for credit${boss ? ', unless you decide otherwise as a manager' : '. A manager can still decide otherwise'}.</div>`}
          <div class="row" style="flex-wrap:wrap">
            <button class="opt" type="button" data-out="credit" aria-pressed="${r.outcome === 'credit'}" ${(!r.above && !boss) || !o.customer ? 'disabled' : ''}>Store credit ${aed(amount)}</button>
            <button class="opt" type="button" data-out="refund" aria-pressed="${r.outcome === 'refund'}" ${boss ? '' : 'disabled'}>Money back${boss ? '' : ' · manager'}</button>
            <button class="opt" type="button" data-out="none" aria-pressed="${r.outcome === 'none'}">No credit</button></div>
          ${r.outcome === 'refund' ? `<div class="row" style="flex-wrap:wrap">${(o.channel === 'website' ? [['original', 'To their card (Stripe)'], ['cash', 'Cash']] : [['cash', 'Cash'], ['card_machine', 'Card machine']]).map(([v, l]) => `<button class="opt" type="button" data-method="${v}" aria-pressed="${(r.method || (o.channel === 'website' ? 'original' : 'cash')) === v}">${l}</button>`).join('')}</div>` : ''}
          <span class="h3">The returned bottle goes to</span><div class="row" style="flex-wrap:wrap"><button class="opt" type="button" data-to="tester" aria-pressed="${(r.to || 'tester') === 'tester'}">Boutique tester</button><button class="opt" type="button" data-to="damaged" aria-pressed="${r.to === 'damaged'}">Write off as damaged</button></div>
          <p class="err" data-err hidden></p>
          <button class="btn btn-p btn-lg" type="button" data-save ${r.outcome ? '' : 'disabled'}>${r.outcome === 'credit' ? `Give ${aed(amount)} store credit` : r.outcome === 'refund' ? `Refund ${aed(amount)}` : r.outcome === 'none' ? 'Record the return, no credit' : 'Choose what they get'}</button></div>` : ''}
      </section>`;
      const side = `<aside class="stack" style="flex:2 1 300px;gap:16px"><div class="stats" style="grid-template-columns:1fr 1fr">
          <div><span class="kpi-l">Credit given (recent)</span><span class="kpi-v num">${aed(creditOut)}</span><span class="kpi-s">${S.plural(list.filter(x => x.outcome === 'credit').length, 'return')}</span></div>
          <div><span class="kpi-l">Returns</span><span class="kpi-v num">${list.length}</span><span class="kpi-s">Last 60 recorded</span></div></div>
          <div class="card pad stack"><span class="h3">The rule</span><p class="sub" style="margin:0">Above the first line: full store credit, any time. Below it: no credit, unless a manager decides. Faulty or wrong bottles are replaced or refunded.</p></div></aside>`;
      return `${S.header('Sales &amp; Commerce · Orders', 'Returns &amp; store credit', '', '<a class="btn btn-s" href="Orders.html">Back to orders</a>')}
        <div class="split">${steps}${side}</div>
        <section class="card stack" style="gap:0"><div class="pad"><h2 class="h2">Recent returns</h2></div>${list.length ? `<div class="tbox"><table class="t"><thead><tr><th scope="col">Return</th><th scope="col">Customer</th><th scope="col">SKU</th><th scope="col">Line</th><th scope="col" class="r">Outcome</th></tr></thead><tbody>
          ${list.map(x => `<tr><th scope="row" class="num">${esc(x.number || x.id)}<br><span class="small">${when(x.at)} · ${esc(x.by)}</span></th><td>${esc((x.customer && R.shortName(x.customer.name)) || 'Walk-in')}<br><span class="small num">${esc(x.order)}</span></td><td class="num">${esc(x.sku)}</td><td>${x.aboveLine ? 'Above' : 'Below'}</td>
            <td class="r num">${x.outcome === 'credit' ? `${aed(x.amount)} credit` : x.outcome === 'refund' ? `${aed(x.amount)} refunded` : 'Not eligible'}</td></tr>`).join('')}</tbody></table></div>` : `<div class="pad">${S.empty('No returns yet', '')}</div>`}</section>`;
    },
    bind(root) {
      const r = S.ui.ret;
      const find = () => { S.ui.ret = { order: $('#ret-order', root).value.trim().toUpperCase() }; S._typingHold = false; S.draw(); S._typingHold = true; };
      $('[data-find]', root).onclick = find;
      $('#ret-order', root).addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); find(); } });
      $$('[data-prod]', root).forEach(b => b.onclick = () => { Object.assign(r, { product: b.dataset.prod, above: undefined, outcome: undefined }); S.draw(); });
      $$('[data-above]', root).forEach(b => b.onclick = () => { r.above = b.dataset.above === '1'; r.outcome = r.above ? 'credit' : 'none'; S.draw(); });
      $$('[data-out]', root).forEach(b => b.onclick = () => { r.outcome = b.dataset.out; S.draw(); });
      $$('[data-method]', root).forEach(b => b.onclick = () => { r.method = b.dataset.method; S.draw(); });
      $$('[data-to]', root).forEach(b => b.onclick = () => { r.to = b.dataset.to; S.draw(); });
      const save = $('[data-save]', root);
      if (save) save.onclick = async e => {
        const o = (S.data.orders || []).find(x => x.id === r.order);
        const out = await S.act('posReturn', { order: r.order, product: r.product, aboveLine: r.above, outcome: r.outcome, bottleTo: r.to || 'tester', refundMethod: r.method || (o && o.channel === 'website' ? 'original' : 'cash') },
          { btn: e.currentTarget, busy: 'Saving…', errorEl: $('[data-err]', root) });
        if (out) { S.toast(`${out.number} saved${out.amount ? ` · ${aed(out.amount)} ${out.outcome === 'credit' ? 'store credit' : 'refunded'}` : ''}`); S.ui.ret = {}; S.draw(); }
      };
    },
  });

  /* ================================================================ Online store availability */
  S.page('availability', {
    module: 'availability',
    render() {
      const products = S.data.products;
      const changes = S.can('audit') ? S.need('availAudit', 'auditLog', { where: [['action', '==', 'availability']], orderBy: [['at', 'desc']], limit: 10 }) : [];
      if (!products || changes === undefined) return null;
      const edit = S.full('availability');
      return `${S.header('Sales &amp; Commerce', 'Online store availability', 'The website reads this live: price, sold out and “Few left” follow stock unless you choose otherwise.')}
        <section class="card"><div class="tbox"><table class="t"><thead><tr><th scope="col">Product</th><th scope="col" class="r">On hand</th><th scope="col" class="r">Held</th><th scope="col" class="r">Can sell online</th><th scope="col">Website shows</th><th scope="col">Setting</th></tr></thead><tbody>
          ${bottles().map(p => `<tr><th scope="row">${S.productLabel(p)}<br><span class="small num">${esc(p.sku)} · ${aed(p.price)}</span></th><td class="r num" data-label="On hand">${p.onHand || 0}</td><td class="r num" data-label="Held">${p.reserved || 0}</td><td class="r num" data-label="Can sell" style="font-weight:600">${R.availableOf(p)}</td>
            <td data-label="Website shows">${S.stateChip(p)}</td><td data-label="Setting"><div class="seg seg-sm" role="radiogroup" aria-label="Website setting for ${esc(p.number)}">${[['auto', 'Automatic'], ['hidden', 'Hide'], ['soldout', 'Sold out']].map(([v, l]) => `<button type="button" role="radio" aria-checked="${(p.websiteMode || 'auto') === v}" data-mode="${v}" data-p="${p.id}" ${edit ? '' : 'disabled'}>${l}</button>`).join('')}</div></td></tr>`).join('')}
        </tbody></table></div></section>
        <p class="small">“Few left” shows when what can be sold reaches the reorder level. Bottles in a checkout that is not paid yet are held for ${R.HOLD_MINUTES} minutes.</p>
        ${changes.length ? `<section class="card pad stack"><h2 class="h2">Recent changes</h2>${changes.map(a => `<div class="between"><span>${esc(a.summary)}</span><span class="small num">${when(a.at)} · ${esc(a.who)}</span></div>`).join('')}</section>` : ''}`;
    },
    bind(root) { $$('[data-mode]', root).forEach(b => b.onclick = () => S.act('setAvailability', { product: b.dataset.p, mode: b.dataset.mode }, { ok: 'The website is updated' })); },
  });

  /* ================================================================ Promotions (starts with Stripe) */
  S.page('promotions', {
    module: 'promotions',
    render() {
      const orders = S.can('orders') ? recentOrders() : [];
      if (orders === undefined) return null;
      const used = (orders || []).filter(o => o.promoCode);
      const byCode = {}; used.forEach(o => { const c = byCode[o.promoCode] = byCode[o.promoCode] || { n: 0, d: 0, v: 0 }; c.n++; c.d += o.discount || 0; c.v += o.total; });
      return `${S.header('Sales &amp; Commerce', 'Promotions &amp; analytics', 'Online discount codes are made in Stripe. UBANI records each order that used one.', '<a class="btn btn-s" href="https://dashboard.stripe.com/coupons" target="_blank" rel="noopener">Open Stripe coupons ↗</a>')}
        <div class="warn-box">This module starts once UBANI’s Stripe account is live. Codes like WELCOME10 are created in Stripe, and every paid order that used one shows below. In-store discounts stay in the POS, with a reason.</div>
        <section class="card stack" style="gap:0"><div class="pad"><h2 class="h2">Codes used on website orders</h2></div>${Object.keys(byCode).length ? `<div class="tbox"><table class="t"><thead><tr><th scope="col">Code</th><th scope="col" class="r">Orders</th><th scope="col" class="r">Discount given</th><th scope="col" class="r">Paid after discount</th></tr></thead><tbody>
          ${Object.entries(byCode).map(([c, x]) => `<tr><th scope="row" class="num">${esc(c)}</th><td class="r num">${x.n}</td><td class="r num">${aed(x.d)}</td><td class="r num">${aed(x.v)}</td></tr>`).join('')}</tbody></table></div>` : `<div class="pad">${S.empty('No codes used yet', 'They appear here after the first paid order with a Stripe code.')}</div>`}</section>`;
    },
  });
})();
