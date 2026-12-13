/* Business Suite screens: Finance, Reports, Team, Roles, Audit logs, Integrations, Settings. */
(function () {
  'use strict';
  const S = window.Suite, R = S.R, { esc, $, $$, aed, when } = S;
  const sum = (rows, f) => rows.reduce((a, r) => a + (typeof f === 'function' ? f(r) : (r[f] || 0)), 0);
  const monthRange = (offset = 0) => {
    const d = new Date(Date.now() + 4 * 3600e3); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + offset);
    const start = d.toISOString().slice(0, 10); d.setUTCMonth(d.getUTCMonth() + 1);
    return [start, new Date(d.getTime() - S.DAY).toISOString().slice(0, 10)];
  };
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

  /* ================================================================ Finance */
  S.page('finance', {
    module: 'finance',
    render() {
      const [from] = monthRange(-2);
      const daily = S.need('dailyFin', 'dailyTotals', { where: [['date', '>=', from]], orderBy: [['date', 'asc']] });
      const expenses = S.need('expenses', 'expenses', { where: [['date', '>=', from]], orderBy: [['date', 'desc']] });
      if (!daily || !expenses) return null;
      const m = S.ui.finMonth || 0;
      const [a, b] = monthRange(m);
      const rows = daily.filter(d => d.date >= a && d.date <= b), ex = expenses.filter(e => e.date >= a && e.date <= b);
      const gross = sum(rows, 'gross'), disc = sum(rows, 'discounts'), del = sum(rows, 'delivery'), refunds = sum(rows, 'refunds'), vat = sum(rows, 'vat');
      const net = gross - disc + del - refunds - vat, cogs = sum(rows, 'cogs'), noCost = sum(rows, 'bottlesNoCost'), exp = sum(ex, 'amount');
      const gp = net - cogs - del;
      const label = MONTHS[Number(a.slice(5, 7)) - 1];
      const line = (l, v, strong, sub) => `<div class="sumrow num${strong ? ' total' : ''}"><span>${l}${sub ? ` <span class="small">${sub}</span>` : ''}</span><span>${v}</span></div>`;
      const byPay = [['Card via Stripe', sum(rows, 'online')], ['Card machine', sum(rows, 'cardMachine')], ['Cash', sum(rows, 'cash')], ['Store credit used', sum(rows, 'creditUsed')]];
      const cats = {}; ex.forEach(e => { cats[e.category] = (cats[e.category] || 0) + e.amount; });
      const canAdd = S.allowed('addExpense'), canDel = S.allowed('deleteExpense');
      return `${S.header('Finance &amp; Analytics', 'Finance', 'Estimated until Stripe fees and payouts confirm them', S.seg('finMonth', [[-2, MONTHS[Number(monthRange(-2)[0].slice(5, 7)) - 1]], [-1, MONTHS[Number(monthRange(-1)[0].slice(5, 7)) - 1]], [0, `${label} so far`]].map(([v, l]) => [String(v), l]), String(m), 'Month'))}
        <div class="split"><section class="card pad stack" style="flex:2 1 460px;gap:10px"><div class="between"><h2 class="h2">Profit and loss · ${esc(label)}</h2>${S.chip('c-warn', 'Estimated')}</div>
          ${line('Sales before discounts', aed(gross))}${line('Discounts', `− ${aed(disc)}`)}${line('Delivery charged', aed(del))}${line('Refunds', `− ${aed(refunds)}`)}${line('VAT included in sales', `− ${aed(vat)}`, false, 'paid to the FTA')}
          ${line('Net sales', aed(net), true)}
          ${line('Cost of bottles sold', noCost ? `${aed(cogs)} + ${noCost} without cost` : `− ${aed(cogs)}`, false, noCost ? '<a href="Inventory.html">add batch costs</a>' : '')}
          ${line('Gross profit', noCost ? '—' : aed(gp), true)}${line('Operating expenses', `− ${aed(exp)}`)}${line('Stripe fees', '—', false, 'arrive with Stripe')}
          ${line('Net profit', noCost ? '—' : aed(gp - exp), true)}
          <p class="small" style="margin:0">Store credit given this month: ${aed(sum(rows, 'creditGiven'))}. It becomes a sale when it is spent.</p></section>
          <section class="card pad stack" style="flex:1 1 300px;gap:12px"><h2 class="h2">By payment method</h2>${byPay.map(([l, v]) => line(l, aed(v))).join('')}
            <div class="divider" style="padding-top:12px"><h2 class="h2">Stripe payouts</h2><p class="sub" style="margin:4px 0 0">Payouts and fees appear here once UBANI’s Stripe account is connected.</p></div></section></div>
        <div class="split"><section class="card stack" style="flex:2 1 460px;gap:0;min-width:0"><div class="pad between"><h2 class="h2">Operating expenses</h2><span class="num small">${aed(exp)} · ${S.plural(ex.length, 'entry', 'entries')}</span></div>
          ${ex.length ? `<div class="tbox"><table class="t"><thead><tr><th scope="col">Date</th><th scope="col">Category</th><th scope="col">Note</th><th scope="col" class="r">Amount</th>${canDel ? '<th scope="col"><span class="sr">Delete</span></th>' : ''}</tr></thead><tbody>
            ${ex.map(e => `<tr><td class="num">${S.keyLabel(e.date)}</td><td>${esc(e.category)}</td><td>${esc(e.note || '')}<br><span class="small">${esc(e.by)}</span></td><td class="r num">${aed(e.amount)}</td>${canDel ? `<td class="r"><button class="btn btn-d btn-sm" type="button" data-delexp="${esc(e.id)}" aria-label="Delete ${esc(e.category)} ${aed(e.amount)}">Delete</button></td>` : ''}</tr>`).join('')}</tbody></table></div>` : `<div class="pad">${S.empty('No expenses this month', '')}</div>`}</section>
          ${canAdd ? `<section class="card pad stack" style="flex:1 1 300px;gap:12px"><h2 class="h2">Add an expense</h2>
            <label class="lab">Amount (AED)<input class="fld num" name="amount" type="number" min="0" step="0.01"></label>
            <label class="lab">Category<select class="fld" name="category">${R.EXPENSE_CATEGORIES.map(c => `<option>${c}</option>`).join('')}</select></label>
            <label class="lab">Date<input class="fld num" name="date" type="date" value="${S.dayKey(Date.now())}"></label>
            <label class="lab">Note<input class="fld" name="note" placeholder="What it was for"></label>
            <p class="err" data-err hidden></p><button class="btn btn-p" type="button" data-addexp>Save expense</button></section>` : ''}
          ${Object.keys(cats).length ? `<section class="card pad stack" style="flex:1 1 260px;gap:10px"><h2 class="h2">By category</h2>${Object.entries(cats).sort((x, y) => y[1] - x[1]).map(([c, v]) => line(esc(c), aed(v))).join('')}</section>` : ''}</div>`;
    },
    bind(root) {
      S.bindSeg(root, 'finMonth', v => { S.ui.finMonth = Number(v); S.redraw(); });
      const add = $('[data-addexp]', root);
      if (add) add.onclick = async e => { const sec = add.closest('section'); const out = await S.act('addExpense', S.form(sec), { btn: e.currentTarget, errorEl: $('[data-err]', sec), ok: 'Expense saved' }); if (out) { S._typingHold = false; S.draw(); S._typingHold = true; } };
      $$('[data-delexp]', root).forEach(b => b.onclick = () => S.confirm({ title: 'Delete this expense?', body: 'It is removed from the totals. The audit log keeps a record.', ok: 'Delete', danger: true }, async (r, btn) => !!(await S.act('deleteExpense', { id: b.dataset.delexp }, { btn, ok: 'Deleted' }))));
    },
  });

  /* ================================================================ Reports */
  S.page('reports', {
    module: 'reports',
    render() {
      const daily = S.need('daily90', 'dailyTotals', { where: [['date', '>=', S.dayKey(Date.now() - 89 * S.DAY)]], orderBy: [['date', 'asc']] });
      const orders = S.can('orders') ? S.need('orders', 'orders', { orderBy: [['createdAt', 'desc']], limit: 400 }) : [];
      if (!daily || orders === undefined) return null;
      const span = Number(S.ui.repSpan || 30);
      const fromK = S.dayKey(Date.now() - (span - 1) * S.DAY);
      const rows = daily.filter(d => d.date >= fromK);
      const sales = sum(rows, d => d.gross - d.discounts + d.delivery), n = sum(rows, 'orders');
      // weeks
      const weeks = []; for (let i = 0; i < Math.ceil(span / 7); i++) { const end = Date.now() - i * 7 * S.DAY, start = end - 6 * S.DAY; const ks = S.dayKey(start), ke = S.dayKey(end); const w = rows.filter(d => d.date >= ks && d.date <= ke); weeks.unshift({ label: S.keyLabel(ks), v: sum(w, d => d.gross - d.discounts + d.delivery), o: sum(w, 'orders'), b: sum(w, 'bottles') }); }
      const max = Math.max(1, ...weeks.map(w => w.v));
      const paid = (orders || []).filter(o => o.paymentStatus === 'paid' && S.dayKey(o.paidAt || o.createdAt) >= fromK);
      const byP = {}; paid.forEach(o => o.lines.forEach(l => { const x = byP[l.product] = byP[l.product] || { name: `${l.number} ${l.name}`, q: 0, v: 0, web: 0, pos: 0 }; x.q += l.qty; x.v += l.qty * l.price; x[o.channel === 'pos' ? 'pos' : 'web'] += l.qty; }));
      const hours = Array(24).fill(0); paid.forEach(o => { hours[new Date((o.paidAt || o.createdAt) + 4 * 3600e3).getUTCHours()]++; });
      const busiest = hours.indexOf(Math.max(...hours));
      return `${S.header('Finance &amp; Analytics', 'Reports', `Last ${span} days`, `${S.seg('repSpan', [['7', '7 days'], ['30', '30 days'], ['90', '90 days']], String(span), 'Period')}<button class="btn btn-s" type="button" data-csv>Download CSV</button>`)}
        <div class="stats">${[['Sales', aed(sales), 'VAT incl., after discounts'], ['Orders', n, `${sum(rows, 'website')} website · ${sum(rows, 'pos')} POS`], ['Bottles', sum(rows, 'bottles'), n ? `${(sum(rows, 'bottles') / n).toFixed(1)} per order` : '—'], ['New customers', sum(rows, 'newCustomers'), paid.length ? `Busiest hour ${String(busiest).padStart(2, '0')}:00` : '']].map(([l, v, s]) => `<div><span class="kpi-l">${l}</span><span class="kpi-v num">${v}</span><span class="kpi-s">${s}</span></div>`).join('')}</div>
        <section class="card pad stack"><h2 class="h2">Sales by week</h2><div class="bar-chart" role="img" aria-label="Sales by week">${weeks.map(w => `<div class="bar" title="Week of ${w.label}: ${aed(w.v)} · ${w.o} orders" style="height:${Math.max(2, Math.round(w.v / max * 178))}px"></div>`).join('')}</div>
          <div class="num small" style="display:flex;justify-content:space-between">${weeks.map(w => `<span>${w.label}</span>`).join('')}</div></section>
        ${S.can('orders') ? `<section class="card stack" style="gap:0"><div class="pad"><h2 class="h2">By product</h2></div><div class="tbox"><table class="t"><thead><tr><th scope="col">Product</th><th scope="col" class="r">Bottles</th><th scope="col" class="r">Website</th><th scope="col" class="r">POS</th><th scope="col" class="r">Sales</th></tr></thead><tbody>
          ${Object.values(byP).sort((x, y) => y.q - x.q).map(x => `<tr><th scope="row">${esc(x.name)}</th><td class="r num">${x.q}</td><td class="r num">${x.web}</td><td class="r num">${x.pos}</td><td class="r num">${aed(x.v)}</td></tr>`).join('') || '<tr><td colspan="5">No sales in this period.</td></tr>'}</tbody></table></div></section>` : ''}`;
    },
    bind(root) {
      S.bindSeg(root, 'repSpan', v => { S.ui.repSpan = v; S.redraw(); });
      $('[data-csv]', root).onclick = () => S.download(`ubani-daily-${S.dayKey(Date.now())}.csv`, [['Date', 'Orders', 'Website', 'POS', 'Bottles', 'Gross', 'Discounts', 'Delivery', 'Refunds', 'VAT', 'Expenses', 'New customers']]
        .concat((S.data.daily90 || []).map(d => [d.date, d.orders, d.website, d.pos, d.bottles, d.gross / 100, d.discounts / 100, d.delivery / 100, d.refunds / 100, d.vat / 100, (d.expenses || 0) / 100, d.newCustomers])));
    },
  });

  /* ================================================================ Team */
  function memberPop(uid) {
    const isNew = !uid;
    S.open({
      returnFocus: document.activeElement,
      render() {
        const u = isNew ? { name: '', email: '', role: 'sales', phone: '' } : (S.data.users || []).find(x => x.id === uid);
        if (!u) return null;
        return {
          title: isNew ? 'Invite someone' : esc(u.name), sub: isNew ? 'They get their own login with two-step sign-in' : esc(u.email),
          chips: isNew ? '' : (u.active === false ? S.chip('c-bad', 'Login off') : u.status === 'invited' ? S.chip('c-warn', 'Invited') : S.chip('c-ok', 'Active')),
          body: `<div class="form-grid">${isNew ? `<label class="lab">Name<input class="fld" name="name" autofocus></label><label class="lab">Email<input class="fld" name="email" type="email" autocomplete="off"></label>` : ''}
            <label class="lab">Role<select class="fld" name="role">${R.ROLES.map(r => `<option value="${r}" ${u.role === r ? 'selected' : ''}>${R.ROLE_LABEL[r]}</option>`).join('')}</select><span class="hint" data-rolenote>${esc(R.ROLE_NOTE[u.role])}</span></label>
            <label class="lab">Phone<input class="fld num" name="phone" type="tel" value="${esc(u.phone || '')}"></label></div>
            ${isNew ? '' : `<dl class="kv" style="margin:0"><div><dt>Last active</dt><dd style="margin:0">${u.lastActive ? S.ago(u.lastActive) : 'Not yet'}</dd></div><div><dt>Added by</dt><dd style="margin:0">${esc(u.addedBy || '')}</dd></div></dl>
              <div class="pop-sec divider" style="padding-top:16px"><span class="lab-t">Sign-in</span><div class="row" style="flex-wrap:wrap;gap:8px">
              <button class="btn btn-sm ${u.active === false ? 'btn-s' : 'btn-d'}" type="button" data-toggle>${u.active === false ? 'Turn login on' : 'Turn login off'}</button></div>
              <span class="small">Turning a login off ends their sessions at once. Password and two-step resets are done from the sign-in page.</span></div>`}
            <p class="err" data-err hidden></p><div data-link></div>`,
          foot: `<button class="btn btn-s" type="button" data-cancel>Cancel</button><button class="btn btn-p" type="button" data-save style="margin-left:auto">${isNew ? 'Send invite' : 'Save changes'}</button>`,
        };
      },
      bind(root) {
        $('[data-cancel]', root).onclick = S.close;
        const sel = $('select[name="role"]', root); sel.onchange = () => { $('[data-rolenote]', root).textContent = R.ROLE_NOTE[sel.value]; };
        $('[data-save]', root).onclick = async e => {
          const f = S.form($('.pop-b', root));
          const out = isNew ? await S.act('inviteMember', f, { btn: e.currentTarget, errorEl: $('[data-err]', root) }) : await S.act('setRole', Object.assign({ uid }, f), { btn: e.currentTarget, errorEl: $('[data-err]', root), ok: 'Saved' });
          if (!out) return;
          if (isNew && out.link) { $('[data-link]', root).innerHTML = `<div class="ok-box">Invite ready. Send ${esc(f.name)} this link to set a password (it works once):<br><input class="fld num" readonly value="${esc(out.link)}" style="margin-top:8px;width:100%"></div>`; return; }
          if (isNew) S.toast(S.driver.mode === 'practice' ? `${f.name} added (practice: no email is sent)` : `${f.name} invited`);
          S.close();
        };
        const tg = $('[data-toggle]', root);
        if (tg) tg.onclick = e => { const u = (S.data.users || []).find(x => x.id === uid); S.act('disableMember', { uid, active: u.active === false }, { btn: e.currentTarget, ok: u.active === false ? 'Login turned on' : 'Login turned off' }); };
      },
    });
  }
  S.page('team', {
    module: 'team',
    render() {
      const users = S.need('users', 'users', {});
      if (!users) return null;
      const list = users.slice().sort((a, b) => R.ROLES.indexOf(a.role) - R.ROLES.indexOf(b.role) || a.name.localeCompare(b.name));
      return `${S.header('Administration', 'Team management', '', S.full('team') ? '<button class="btn btn-p" type="button" data-invite>Invite someone</button>' : '')}
        <div class="stats stats-3"><div><span class="kpi-l">People</span><span class="kpi-v num">${list.filter(u => u.active !== false).length}</span><span class="kpi-s">With a login</span></div>
          <div><span class="kpi-l">Waiting</span><span class="kpi-v num">${list.filter(u => u.status === 'invited').length}</span><span class="kpi-s">Invite not used yet</span></div>
          <div><span class="kpi-l">Logins off</span><span class="kpi-v num">${list.filter(u => u.active === false).length}</span><span class="kpi-s">Kept for the records</span></div></div>
        <div class="team-grid">${list.map(u => `<button class="card pad stack team-card lift" type="button" data-user="${esc(u.id)}" style="text-align:left;font:inherit;color:inherit;cursor:pointer">
            <span class="row" style="gap:12px"><span class="avatar">${esc(S.initials(u.name))}</span><span class="stack" style="gap:0;min-width:0"><b>${esc(u.name)}</b><span class="small">${esc(u.email)}</span></span></span>
            <span class="row" style="gap:8px;flex-wrap:wrap">${S.chip('c-n', R.ROLE_LABEL[u.role])}${u.active === false ? S.chip('c-bad', 'Login off') : u.status === 'invited' ? S.chip('c-warn', 'Invited') : S.chip('c-ok', 'Active')}</span>
            <span class="small">Last active · ${u.lastActive ? S.ago(u.lastActive) : 'not yet'}</span></button>`).join('')}</div>`;
    },
    bind(root) {
      const inv = $('[data-invite]', root); if (inv) inv.onclick = () => memberPop(null);
      $$('[data-user]', root).forEach(b => b.onclick = () => { if (S.full('team')) memberPop(b.dataset.user); });
    },
  });

  /* ================================================================ Roles & permissions */
  S.page('roles', {
    module: 'roles',
    render() {
      const role = S.ui.role || 'sales';
      const groups = [['Workspace', ['overview', 'notifications']], ['Sales &amp; Commerce', ['pos', 'orders', 'returns', 'availability', 'promotions']], ['Customers (CRM)', ['customers', 'marketing']], ['Operations (ERP)', ['products', 'inventory', 'fulfilment']], ['Finance &amp; Analytics', ['finance', 'reports']], ['Administration', ['team', 'roles', 'audit', 'integrations', 'settings']]];
      const acc = R.ACCESS[role];
      const yes = (r, cond) => cond ? '✓' : '—';
      return `${S.header('Administration', 'Roles &amp; permissions', 'The server enforces these on every action; the screens follow them.')}
        ${S.seg('role', R.ROLES.map(r => [r, R.ROLE_LABEL[r]]), role, 'Role')}
        <p class="sub"><b>${esc(R.ROLE_LABEL[role])}:</b> ${esc(R.ROLE_NOTE[role])}</p>
        <div class="split">${groups.map(([g, mods]) => `<section class="card pad stack" style="flex:1 1 260px;gap:8px"><h2 class="h2">${g}</h2>${mods.map(m => `<div class="between"><span>${esc(R.MODULES[m])}</span>${acc[m] === 'full' ? S.chip('c-ok', 'Full') : acc[m] === 'view' ? S.chip('c-info', 'View') : S.chip('c-n', 'No access')}</div>`).join('')}</section>`).join('')}</div>
        <section class="card stack" style="gap:0"><div class="pad"><h2 class="h2">Sensitive actions</h2></div><div class="tbox"><table class="t"><thead><tr><th scope="col">Action</th>${R.ROLES.map(r => `<th scope="col">${R.ROLE_LABEL[r]}</th>`).join('')}</tr></thead><tbody>
          <tr><th scope="row">In-store discount</th>${R.ROLES.map(r => `<td>${R.DISCOUNT_LIMIT[r] === 100 ? 'Any' : R.DISCOUNT_LIMIT[r] ? `Up to ${R.DISCOUNT_LIMIT[r]}%` : '—'}</td>`).join('')}</tr>
          <tr><th scope="row">Money back (cash, card)</th>${R.ROLES.map(r => `<td>${['owner', 'manager'].includes(r) ? 'Yes' : r === 'sales' ? 'Asks a manager' : '—'}</td>`).join('')}</tr>
          <tr><th scope="row">Store credit below the line</th>${R.ROLES.map(r => `<td>${yes(r, ['owner', 'manager'].includes(r))}</td>`).join('')}</tr>
          <tr><th scope="row">Change a price</th>${R.ROLES.map(r => `<td>${yes(r, R.CAN.upsertProduct.includes(r))}</td>`).join('')}</tr>
          <tr><th scope="row">See costs and profit</th>${R.ROLES.map(r => `<td>${yes(r, R.seesCost(r))}</td>`).join('')}</tr>
          <tr><th scope="row">Adjust stock</th>${R.ROLES.map(r => `<td>${yes(r, R.CAN.adjustStock.includes(r))}</td>`).join('')}</tr>
          <tr><th scope="row">Cancel an order</th>${R.ROLES.map(r => `<td>${yes(r, R.CAN.cancelOrder.includes(r))}</td>`).join('')}</tr>
          <tr><th scope="row">Export customer list</th>${R.ROLES.map(r => `<td>${['owner', 'manager'].includes(r) ? 'Yes' : r === 'marketing' ? 'Agreed only' : '—'}</td>`).join('')}</tr>
          <tr><th scope="row">Team, roles and settings</th>${R.ROLES.map(r => `<td>${yes(r, r === 'owner')}</td>`).join('')}</tr></tbody></table></div></section>`;
    },
    bind(root) { S.bindSeg(root, 'role', v => { S.ui.role = v; S.redraw(); }); },
  });

  /* ================================================================ Audit logs */
  S.page('audit', {
    module: 'audit',
    render() {
      const list = S.need('audit', 'auditLog', { orderBy: [['at', 'desc']], limit: 300 });
      if (!list) return null;
      const q = (S.ui.auditQ || '').toLowerCase();
      const rows = q ? list.filter(a => [a.who, a.action, a.target, a.summary].join(' ').toLowerCase().includes(q)) : list;
      return `${S.header('Administration', 'Audit logs', 'Every change, by whom and when. Entries cannot be edited.', '<button class="btn btn-s" type="button" data-csv>Export CSV</button>')}
        <label><span class="sr">Search the log</span><input class="fld" type="search" id="audit-q" placeholder="Person, action, order or batch" value="${esc(S.ui.auditQ || '')}" data-live="1" style="max-width:420px;width:100%"></label>
        <section class="card">${rows.length ? `<div class="tbox"><table class="t t-dense"><thead><tr><th scope="col">When</th><th scope="col">Who</th><th scope="col">Action</th><th scope="col">On</th><th scope="col">What changed</th></tr></thead><tbody>
          ${rows.map(a => `<tr><td class="num" data-label="When">${when(a.at)}</td><td data-label="Who">${esc(a.who)}<br><span class="small">${esc(R.ROLE_LABEL[a.role] || a.role)}</span></td><td class="num" data-label="Action">${esc(a.action)}</td><td class="num" data-label="On">${esc(a.target)}</td><td data-label="What">${esc(a.summary)}</td></tr>`).join('')}</tbody></table></div>` : `<div class="pad">${S.empty('Nothing logged yet', '')}</div>`}</section>`;
    },
    bind(root) {
      const q = $('#audit-q', root);
      q.oninput = () => { S.ui.auditQ = q.value; clearTimeout(S._qT); S._qT = setTimeout(() => { S._typingHold = false; S.draw(); S._typingHold = true; const f = $('#audit-q'); if (f) { f.focus(); f.setSelectionRange(f.value.length, f.value.length); } }, 250); };
      $('[data-csv]', root).onclick = () => S.download(`ubani-audit-${S.dayKey(Date.now())}.csv`, [['When', 'Who', 'Role', 'Action', 'On', 'Summary']].concat((S.data.audit || []).map(a => [new Date(a.at).toISOString(), a.who, a.role, a.action, a.target, a.summary])));
    },
  });

  /* ================================================================ Integrations */
  S.page('integrations', {
    module: 'integrations',
    render() {
      const settings = S.need('settings', 'settings/store');
      if (settings === undefined) return null;
      if (!S.ui.health && !S.ui.healthAsked) { S.ui.healthAsked = true; S.driver.act('health', {}).then(h => { S.ui.health = h; S.redraw(); }).catch(e => { S.ui.health = { error: e.message }; S.redraw(); }); }
      const h = S.ui.health;
      const card = (name, state, cls, text) => `<section class="card pad stack" style="flex:1 1 300px;gap:8px"><div class="between"><h2 class="h2">${name}</h2>${S.chip(cls, state)}</div><p class="sub" style="margin:0">${text}</p></section>`;
      if (!h) return S.header('Administration', 'Integrations', '') + S.loading();
      return `${S.header('Administration', 'Integrations', 'Keys are kept in Firebase Secret Manager, never in the database or this page.')}
        <div class="split">
          ${card('Firebase', S.driver.mode === 'practice' ? 'Practice' : 'Connected', S.driver.mode === 'practice' ? 'c-info' : 'c-ok', S.driver.mode === 'practice' ? 'Practice mode: everything runs in this browser. Set mode to firebase in assets/config.js to use the real database.' : `Database, sign-in and functions in ${esc(h.region || 'me-central1')} (Doha). Two-step sign-in ${h.mfa ? 'required' : 'not required'}.`)}
          ${card('UBANI website', (h.website || []).length ? 'Allowed' : 'Not set', (h.website || []).length ? 'c-ok' : 'c-warn', `The website reads prices and stock from <code>/api/catalog</code> and starts checkout. Allowed address: ${esc((h.website || []).join(', ') || 'none')}.`)}
          ${card('Stripe', h.stripe === 'live' ? 'Live' : h.stripe === 'test' ? 'Test mode' : 'Not connected', h.stripe === 'live' ? 'c-ok' : h.stripe === 'test' ? 'c-warn' : 'c-n', 'Card and Apple Pay checkout, refunds and promotion codes. Needs the secret key and the webhook signing secret.')}
          ${card('Tabby and Tamara', 'Waiting', 'c-n', 'Pay in 4 at checkout once their applications are approved.')}
          ${card('Courier', 'Manual', 'c-n', 'Tracking numbers are typed in Fulfilment. An automatic link can come later if the courier has an API.')}
          ${card('WhatsApp Business', settings && settings.whatsapp ? 'Number set' : 'Not set', settings && settings.whatsapp ? 'c-ok' : 'c-warn', `The website’s WhatsApp buttons use ${settings && settings.whatsapp ? `+${esc(settings.whatsapp)}` : 'the number in Settings'}. Automatic order messages are on hold.`)}
          ${card('Email sender', h.email === 'on' ? (h.customerEmails === 'on' ? 'Sending' : 'Ready · on hold') : 'Not set', h.email === 'on' ? 'c-info' : 'c-n', 'Order confirmations by email (Resend). Stripe also emails its own receipts.')}
        </div>`;
    },
  });

  /* ================================================================ Settings */
  S.page('settings', {
    module: 'settings',
    render() {
      const s = S.need('settings', 'settings/store');
      if (s === undefined) return null;
      const v = Object.assign({}, R.DEFAULT_SETTINGS, s || {});
      const edit = S.allowed('updateSettings'), dis = edit ? '' : 'disabled';
      const roleBoxes = (kind) => R.ROLES.map(r => `<label class="check" style="min-height:32px"><input type="checkbox" data-notify="${kind}" value="${r}" ${(v.notifyRoles[kind] || []).includes(r) ? 'checked' : ''} ${dis}>${R.ROLE_LABEL[r]}</label>`).join('');
      return `${S.header('Administration', 'Settings', '', edit ? '<button class="btn btn-p" type="button" data-save>Save settings</button>' : '')}
        <p class="err" data-err hidden></p>
        <div class="split"><section class="card pad stack" style="flex:1 1 360px;gap:16px"><h2 class="h2">Business</h2>
          <label class="lab">Trading name<input class="fld" name="tradingName" value="${esc(v.tradingName)}" ${dis}></label>
          <label class="lab">WhatsApp number<input class="fld num" name="whatsapp" value="${v.whatsapp ? '+' + esc(v.whatsapp) : ''}" placeholder="+971 50 000 0000" ${dis}><span class="hint">The website’s WhatsApp buttons use this number.</span></label>
          <label class="lab">Courier fee (AED)<input class="fld num" name="courierFee" type="number" min="0" step="1" value="${v.courierFee / 100}" ${dis}><span class="hint">Shown in the website bag and charged at checkout.</span></label>
          <div class="kv"><div><dt>Currency</dt><dd style="margin:0">AED, UAE dirham</dd></div><div><dt>Time zone</dt><dd style="margin:0">Asia/Dubai (UTC+4)</dd></div><div><dt>Order numbers</dt><dd style="margin:0" class="num">${esc(v.orderPrefix)}1001 · ${esc(v.posPrefix)}0001</dd></div></div></section>
        <section class="card pad stack" style="flex:1 1 360px;gap:16px"><div class="between"><h2 class="h2">Tax and invoices</h2>${S.chip('c-warn', 'To verify')}</div>
          <label class="lab">VAT rate (%)<input class="fld num" name="vatRate" type="number" min="0" max="20" value="${v.vatRate}" ${dis}></label>
          <label class="lab">TRN on receipts<input class="fld num" name="trn" inputmode="numeric" value="${esc(v.trn || '')}" placeholder="15 digits" ${dis}><span class="hint">With a TRN, receipts print as tax invoices. Check the wording with UBANI’s accountant.</span></label>
          <h2 class="h2" style="margin-top:8px">SKU and barcodes</h2><div class="kv"><div><dt>SKU pattern</dt><dd style="margin:0" class="num">${esc(v.skuPattern)}</dd></div><div><dt>Barcode</dt><dd style="margin:0">EAN-13</dd></div></div>
          <label class="lab">GS1 company prefix<input class="fld num" name="gs1Prefix" value="${esc(v.gs1Prefix || '')}" placeholder="Not registered yet" ${dis}></label></section></div>
        <div class="split"><section class="card pad stack" style="flex:1 1 360px;gap:12px"><h2 class="h2">Staff alerts</h2>
          <label class="check"><input type="checkbox" name="lowStock" ${v.alerts.lowStock ? 'checked' : ''} ${dis}>Low stock</label>
          <label class="check"><input type="checkbox" name="nightlySummary" ${v.alerts.nightlySummary ? 'checked' : ''} ${dis}>Nightly check at 22:30</label>
          <label class="lab">Alert when an order is not packed after (hours)<input class="fld num" name="lateHours" type="number" min="1" max="168" value="${v.alerts.lateHours}" ${dis}></label>
          ${[['newOrder', 'New paid order'], ['lowStock', 'Low stock'], ['payment', 'Payment failed'], ['late', 'Order waiting too long'], ['refund', 'Refund or credit given']].map(([k, l]) => `<div class="stack" style="gap:2px"><span class="h3">${l} goes to</span><div class="row" style="flex-wrap:wrap;gap:4px 16px">${roleBoxes(k)}</div></div>`).join('')}</section>
        <section class="card pad stack" style="flex:1 1 360px;gap:12px"><div class="between"><h2 class="h2">Customer notifications</h2>${S.chip('c-n', 'On hold')}</div>
          <p class="sub" style="margin:0">Order confirmed, packed, with courier, ready for pickup and delivered messages are written and switched off for launch. They start when the WhatsApp sender and email domain are approved.</p></section></div>`;
    },
    bind(root) {
      const save = $('[data-save]', root);
      if (save) save.onclick = async e => {
        const f = S.form(root);
        const notifyRoles = {}; $$('[data-notify]', root).forEach(cb => { (notifyRoles[cb.dataset.notify] = notifyRoles[cb.dataset.notify] || []); if (cb.checked) notifyRoles[cb.dataset.notify].push(cb.value); });
        const out = await S.act('updateSettings', { tradingName: f.tradingName, whatsapp: f.whatsapp, courierFee: f.courierFee, vatRate: f.vatRate, trn: f.trn, gs1Prefix: f.gs1Prefix, alerts: { lowStock: f.lowStock, nightlySummary: f.nightlySummary, lateHours: f.lateHours }, notifyRoles },
          { btn: e.currentTarget, errorEl: $('[data-err]', root), ok: 'Settings saved · the website picks them up within a minute' });
        if (out) { S._typingHold = false; S.draw(); S._typingHold = true; }
      };
    },
  });
})();
