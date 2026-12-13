/* Business Suite screens: Customers, Marketing, Products, Inventory, Fulfilment. */
(function () {
  'use strict';
  const S = window.Suite, R = S.R, { esc, $, $$, aed, when } = S;
  const bottles = () => (S.data.products || []).filter(p => (p.type || 'bottle') === 'bottle').sort((a, b) => a.id.localeCompare(b.id));
  const allProducts = () => (S.data.products || []).slice().sort((a, b) => a.id.localeCompare(b.id));
  const customers = () => S.need('customers', 'customers', { orderBy: [['lastPurchase', 'desc']], limit: 1000 });
  const agreed = (c, ch) => !!(c.consents && c.consents[ch] && c.consents[ch].agreed);

  /* ================================================================ Customers */
  function customerPop(id) {
    S.open({
      wide: true, returnFocus: document.activeElement,
      render() {
        const c = (S.data.customers || []).find(x => x.id === id) || S.data[`cust:${id}`];
        if (!c) { S.need(`cust:${id}`, `customers/${id}`); return { title: 'Customer', body: S.loading() }; }
        const ledger = S.need(`ledger:${id}`, 'creditLedger', { where: [['customer', '==', id]], orderBy: [['at', 'desc']], limit: 20 }) || [];
        const orders = S.can('orders') ? (S.need('orders', 'orders', { orderBy: [['createdAt', 'desc']], limit: 400 }) || []).filter(o => o.customer && o.customer.id === id) : [];
        const fav = Object.entries(c.products || {}).sort((a, b) => b[1] - a[1]).map(([p, n]) => `${p} × ${n}`).join(', ');
        const canNote = S.allowed('addCustomerNote'), canConsent = S.allowed('setConsent');
        return {
          title: esc(c.name || c.email || c.phone || 'Customer'),
          sub: `${c.source ? `First seen: ${esc(c.source)} · ` : ''}${c.firstPurchase ? `customer since ${S.dateShort(c.firstPurchase)}` : 'no purchase yet'}`,
          chips: (c.credit ? S.chip('c-info', `${aed(c.credit)} store credit`) : '') + (agreed(c, 'email') ? S.chip('c-ok', 'Emails: yes') : S.chip('c-n', 'Emails: no')),
          body: `<div class="stats" style="grid-template-columns:repeat(3,1fr)"><div><span class="kpi-l">Orders</span><span class="kpi-v num">${c.orders || 0}</span></div><div><span class="kpi-l">Spent</span><span class="kpi-v num">${aed(c.spend || 0)}</span></div><div><span class="kpi-l">Last purchase</span><span class="kpi-v num" style="font-size:18px">${c.lastPurchase ? when(c.lastPurchase) : '—'}</span></div></div>
            <dl class="kv" style="margin:0"><div><dt>Phone</dt><dd style="margin:0" class="num">${esc(c.phone || '—')}</dd></div><div><dt>Email</dt><dd style="margin:0">${esc(c.email || '—')}</dd></div>
              <div><dt>Bought</dt><dd style="margin:0" class="num">${esc(fav || '—')}</dd></div><div><dt>Marketing</dt><dd style="margin:0">${['email', 'whatsapp'].map(ch => `<label class="check" style="min-height:32px"><input type="checkbox" data-consent="${ch}" ${agreed(c, ch) ? 'checked' : ''} ${canConsent ? '' : 'disabled'}>${ch === 'email' ? 'Email' : 'WhatsApp'}${c.consents && c.consents[ch] ? ` <span class="small">· ${esc(c.consents[ch].source || '')} ${S.dateShort(c.consents[ch].at)}</span>` : ''}</label>`).join('')}</dd></div></dl>
            ${orders.length ? `<div class="pop-sec"><span class="lab-t">Orders</span><div class="lines">${orders.slice(0, 8).map(o => `<div><a href="Orders.html#${esc(o.id)}" class="num"><b>${esc(o.id)}</b></a><span class="small">${when(o.createdAt)} · ${o.lines.map(l => `${l.qty} × ${esc(l.number)}`).join(', ')}</span><span class="num">${aed(o.total)}</span></div>`).join('')}</div></div>` : ''}
            ${ledger.length ? `<div class="pop-sec"><span class="lab-t">Store credit</span><div class="lines">${ledger.map(l => `<div><span class="small">${when(l.at)} · ${esc(l.reason)}</span><span class="num" style="font-weight:600">${l.change > 0 ? '+' : '−'} ${aed(Math.abs(l.change))}</span></div>`).join('')}</div></div>` : ''}
            <div class="pop-sec"><span class="lab-t">Notes</span>${(c.notes || []).slice().reverse().map(n => `<p class="note">${esc(n.text)}<br><span class="small">${esc(n.by)} · ${when(n.at)}</span></p>`).join('') || '<span class="small">No notes yet.</span>'}
              ${canNote ? `<label class="lab"><span class="sr">New note</span><textarea class="fld" id="cust-note" placeholder="Prefers 249 · birthday in March · asked for gift wrap"></textarea></label><button class="btn btn-s btn-sm" type="button" data-addnote>Add note</button>` : ''}</div>`,
        };
      },
      bind(root) {
        const add = $('[data-addnote]', root);
        if (add) add.onclick = async e => { const v = $('#cust-note', root).value; const out = await S.act('addCustomerNote', { customer: id, note: v }, { btn: e.currentTarget, ok: 'Note saved' }); if (out) { $('#cust-note', root).value = ''; S.drawPop(); } };
        $$('[data-consent]', root).forEach(cb => cb.onchange = () => S.act('setConsent', { customer: id, channel: cb.dataset.consent, agreed: cb.checked }, { ok: 'Saved' }));
      },
    });
  }
  S.page('customers', {
    module: 'customers',
    openHash: id => customerPop(id),
    render() {
      const list = customers();
      if (!list) return null;
      const q = (S.ui.custQ || '').toLowerCase(), tab = S.ui.custTab || 'all';
      let rows = list;
      if (tab === 'credit') rows = rows.filter(c => c.credit > 0);
      if (tab === 'email') rows = rows.filter(c => agreed(c, 'email'));
      if (tab === 'repeat') rows = rows.filter(c => (c.orders || 0) > 1);
      if (q) rows = rows.filter(c => [c.name, c.phone, c.email].join(' ').toLowerCase().includes(q));
      const credit = list.reduce((a, c) => a + (c.credit || 0), 0);
      return `${S.header('Customers (CRM)', 'Customers', `${S.plural(list.length, 'customer')} · ${aed(credit)} store credit not yet used`, S.allowed('setConsent') && (S.me.role !== 'sales') ? '<button class="btn btn-s" type="button" data-csv>Export (agreed to emails)</button>' : '')}
        <div class="between">${S.seg('custTab', [['all', 'All', list.length], ['repeat', 'Came back', list.filter(c => (c.orders || 0) > 1).length], ['credit', 'Has credit', list.filter(c => c.credit > 0).length], ['email', 'Agreed to emails', list.filter(c => agreed(c, 'email')).length]], tab, 'Show')}
          <label><span class="sr">Search customers</span><input class="fld" type="search" id="cust-q" placeholder="Name, phone or email" value="${esc(S.ui.custQ || '')}" data-live="1"></label></div>
        <section class="card">${rows.length ? `<div class="tbox"><table class="t"><thead><tr><th scope="col">Customer</th><th scope="col" class="r">Orders</th><th scope="col" class="r">Spent</th><th scope="col">Last purchase</th><th scope="col" class="r">Credit</th><th scope="col">Emails</th></tr></thead><tbody>
          ${rows.slice(0, 300).map(c => `<tr class="tap" data-cust="${esc(c.id)}"><th scope="row" data-label="Customer"><button class="cust" type="button"><span class="avatar">${esc(S.initials(c.name || c.email))}</span><span class="stack" style="gap:0"><b>${esc(c.name || '—')}</b><span class="small num">${esc(S.maskPhone(c.phone) || c.email || '')}</span></span></button></th>
            <td class="r num" data-label="Orders">${c.orders || 0}</td><td class="r num" data-label="Spent">${aed(c.spend || 0)}</td><td class="num" data-label="Last">${c.lastPurchase ? when(c.lastPurchase) : '—'}</td><td class="r num" data-label="Credit">${c.credit ? aed(c.credit) : '—'}</td><td data-label="Emails">${agreed(c, 'email') ? S.chip('c-ok', 'Yes') : S.chip('c-n', 'No')}</td></tr>`).join('')}</tbody></table></div>`
          : `<div class="pad">${S.empty(q ? 'Nobody matches' : 'No customers yet', 'Every paid order and counter sale with a phone number makes or updates a customer.')}</div>`}</section>`;
    },
    bind(root) {
      S.bindSeg(root, 'custTab', v => { S.ui.custTab = v; S.redraw(); });
      const q = $('#cust-q', root);
      q.oninput = () => { S.ui.custQ = q.value; clearTimeout(S._qT); S._qT = setTimeout(() => { S._typingHold = false; S.draw(); S._typingHold = true; const f = $('#cust-q'); if (f) { f.focus(); f.setSelectionRange(f.value.length, f.value.length); } }, 250); };
      $$('[data-cust]', root).forEach(tr => tr.onclick = () => customerPop(tr.dataset.cust));
      const csv = $('[data-csv]', root);
      if (csv) csv.onclick = () => S.download(`ubani-customers-emails-${S.dayKey(Date.now())}.csv`, [['Name', 'Email', 'Agreed on', 'Source', 'Orders', 'Spent (AED)']]
        .concat((S.data.customers || []).filter(c => agreed(c, 'email') && c.email).map(c => [c.name, c.email, new Date(c.consents.email.at).toISOString().slice(0, 10), c.consents.email.source, c.orders || 0, (c.spend || 0) / 100])));
    },
  });

  /* ================================================================ Marketing (segments, consent) */
  S.page('marketing', {
    module: 'marketing',
    render() {
      const list = customers();
      if (!list) return null;
      const yes = list.filter(c => agreed(c, 'email') && c.email);
      const now = Date.now();
      const segs = [
        ['all', 'Everyone who agreed to emails', yes],
        ['new', 'First purchase in the last 30 days', yes.filter(c => c.firstPurchase && now - c.firstPurchase < 30 * S.DAY)],
        ['repeat', 'Bought more than once', yes.filter(c => (c.orders || 0) > 1)],
        ['lapsed', 'No purchase for 60 days', yes.filter(c => c.lastPurchase && now - c.lastPurchase > 60 * S.DAY)],
        ['credit', 'Has unused store credit', yes.filter(c => c.credit > 0)],
        ['newsletter', 'Signed up on the website, not bought yet', yes.filter(c => !c.orders)],
        ...bottles().map(p => [`p${p.id}`, `Bought ${p.number} ${p.name}`, yes.filter(c => (c.products || {})[p.id])]),
      ];
      return `${S.header('Customers (CRM)', 'Marketing', `${S.plural(yes.length, 'person', 'people')} agreed to UBANI emails out of ${list.length} customers`)}
        <section class="card stack" style="gap:0"><div class="pad stack" style="gap:4px"><h2 class="h2">Segments</h2><span class="sub">Each download holds only people who agreed to emails, with where and when they agreed.</span></div>
          <div class="tbox"><table class="t"><thead><tr><th scope="col">Segment</th><th scope="col" class="r">People</th><th scope="col" class="r">Download</th></tr></thead><tbody>
          ${segs.map(([k, label, rows]) => `<tr><th scope="row">${esc(label)}</th><td class="r num">${rows.length}</td><td class="r"><button class="btn btn-s btn-sm" type="button" data-seg-dl="${k}" ${rows.length ? '' : 'disabled'}>CSV</button></td></tr>`).join('')}</tbody></table></div></section>
        <section class="card pad stack"><div class="between"><h2 class="h2">Automated follow-ups</h2>${S.chip('c-n', 'On hold')}</div>
          <p class="sub" style="margin:0">Thank-you, check-in and come-back messages are built but switched off for launch. They start once the WhatsApp sender and the email domain are approved.</p></section>`;
    },
    bind(root) {
      $$('[data-seg-dl]', root).forEach(b => b.onclick = () => {
        const list = S.data.customers || [], now = Date.now(), k = b.dataset.segDl;
        const yes = list.filter(c => agreed(c, 'email') && c.email);
        const pick = { all: yes, new: yes.filter(c => c.firstPurchase && now - c.firstPurchase < 30 * S.DAY), repeat: yes.filter(c => (c.orders || 0) > 1), lapsed: yes.filter(c => c.lastPurchase && now - c.lastPurchase > 60 * S.DAY), credit: yes.filter(c => c.credit > 0), newsletter: yes.filter(c => !c.orders) }[k]
          || yes.filter(c => (c.products || {})[k.slice(1)]);
        S.download(`ubani-segment-${k}-${S.dayKey(now)}.csv`, [['Name', 'Email', 'Agreed on', 'Where', 'Orders', 'Last purchase']].concat(pick.map(c => [c.name, c.email, new Date(c.consents.email.at).toISOString().slice(0, 10), c.consents.email.source, c.orders || 0, c.lastPurchase ? new Date(c.lastPurchase).toISOString().slice(0, 10) : ''])));
      });
    },
  });

  /* ================================================================ Products */
  function productPop(id) {
    const isNew = !id;
    S.open({
      returnFocus: document.activeElement,
      render() {
        const p = isNew ? { id: '', number: '', name: '', family: '', sku: '', ean: '', size: '100 ml', type: 'bottle', price: 29900, reorderLevel: 20, active: true } : allProducts().find(x => x.id === id);
        if (!p) return null;
        const edit = S.allowed('upsertProduct');
        const dis = edit ? '' : 'disabled';
        return {
          title: isNew ? 'Add a product' : `${esc(p.number)} ${esc(p.name)}`,
          sub: isNew ? 'Bottle, tester or gift set' : `${esc(p.sku)} · ${p.onHand || 0} on hand · ${p.sold || 0} sold`,
          body: `<div class="form-grid">
            ${isNew ? '<label class="lab">Product code<input class="fld num" name="id" placeholder="e.g. 112 or 054-T" autocapitalize="characters" autofocus><span class="hint">Short and permanent; used in links and SKUs.</span></label>' : ''}
            <label class="lab">Number on the bottle<input class="fld num" name="number" value="${esc(p.number)}" ${dis}></label>
            <label class="lab">Name<input class="fld" name="name" value="${esc(p.name)}" ${dis}></label>
            <label class="lab">Family<input class="fld" name="family" value="${esc(p.family || '')}" ${dis}></label>
            <label class="lab">Type<select class="fld" name="type" ${dis}>${[['bottle', 'Bottle (sold online and in store)'], ['tester', 'Tester'], ['gift', 'Gift set']].map(([v, l]) => `<option value="${v}" ${p.type === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
            <label class="lab">SKU<input class="fld num" name="sku" value="${esc(p.sku)}" placeholder="UB-054-EDP" ${dis}></label>
            <label class="lab">Barcode (EAN-13)<input class="fld num" name="ean" inputmode="numeric" value="${esc(p.ean || '')}" ${dis}><span class="hint">13 digits. The last digit is checked.</span></label>
            <label class="lab">Size<input class="fld" name="size" value="${esc(p.size || '')}" ${dis}></label>
            <label class="lab">Selling price (AED, VAT incl.)<input class="fld num" name="price" type="number" inputmode="decimal" min="1" step="1" value="${p.price / 100}" ${dis}><span class="hint">The website and the POS both use this price.</span></label>
            <label class="lab">Reorder level<input class="fld num" name="reorderLevel" type="number" min="0" step="1" value="${p.reorderLevel || 0}" ${dis}><span class="hint">At or below this, the alert goes out and the website shows “Few left”.</span></label>
            <label class="check full"><input type="checkbox" name="active" ${p.active !== false ? 'checked' : ''} ${dis}>On sale (website and POS)</label></div><p class="err" data-err hidden></p>`,
          foot: edit ? `<button class="btn btn-s" type="button" data-cancel>Cancel</button><button class="btn btn-p" type="button" data-save style="margin-left:auto">${isNew ? 'Add product' : 'Save changes'}</button>` : '',
        };
      },
      bind(root) {
        const c = $('[data-cancel]', root); if (c) c.onclick = S.close;
        const s = $('[data-save]', root);
        if (s) s.onclick = async e => {
          const f = S.form($('.pop-b', root));
          const out = await S.act('upsertProduct', Object.assign({ id: isNew ? f.id : id }, f), { btn: e.currentTarget, errorEl: $('[data-err]', root), ok: isNew ? 'Product added' : 'Saved · the website shows the new details within a minute' });
          if (out) S.close();
        };
      },
    });
  }
  S.page('products', {
    module: 'products',
    render() {
      const products = S.data.products;
      if (!products) return null;
      const tab = S.ui.prodTab || 'bottle';
      const rows = allProducts().filter(p => (p.type || 'bottle') === tab);
      return `${S.header('Operations (ERP)', 'Products', 'One record per product: SKU, barcode, price and reorder level', S.allowed('upsertProduct') ? '<button class="btn btn-p" type="button" data-add>Add product</button>' : '')}
        ${S.seg('prodTab', [['bottle', 'Bottles'], ['tester', 'Testers'], ['gift', 'Gift sets']], tab, 'Type')}
        <section class="card">${rows.length ? `<div class="tbox"><table class="t"><thead><tr><th scope="col">Product</th><th scope="col">SKU</th><th scope="col">Barcode</th><th scope="col">Size</th><th scope="col" class="r">Price</th><th scope="col" class="r">On hand</th><th scope="col">Sold</th></tr></thead><tbody>
          ${rows.map(p => `<tr class="tap" data-prod="${esc(p.id)}"><th scope="row"><button class="linkbtn" type="button">${S.productLabel(p)}</button>${p.active === false ? ' ' + S.chip('c-n', 'Not on sale') : ''}</th><td class="num" data-label="SKU">${esc(p.sku)}</td><td class="num" data-label="Barcode">${esc(p.ean || 'Not set')}</td><td data-label="Size">${esc(p.size || '')}</td>
            <td class="r num" data-label="Price">${aed(p.price)}</td><td class="r num" data-label="On hand">${p.onHand || 0}</td><td data-label="Sold">${p.type === 'bottle' || !p.type ? (p.websiteMode === 'hidden' ? 'POS only' : 'Online + POS') : 'In store'}</td></tr>`).join('')}</tbody></table></div>`
          : `<div class="pad">${S.empty(`No ${tab === 'tester' ? 'testers' : 'gift sets'} yet`, 'Add one with “Add product”.')}</div>`}</section>
        <section class="card pad stack"><div class="between"><h2 class="h2">Print labels</h2><span class="small">Barcode labels for a batch</span></div>
          <div class="form-grid"><label class="lab">Product<select class="fld" id="lab-p">${bottles().map(p => `<option value="${p.id}">${S.productLabel(p)}</option>`).join('')}</select></label>
          <label class="lab">How many<input class="fld num" id="lab-n" type="number" min="1" max="200" value="10"></label></div>
          <button class="btn btn-s" type="button" data-labels>Print labels</button></section>`;
    },
    bind(root) {
      S.bindSeg(root, 'prodTab', v => { S.ui.prodTab = v; S.redraw(); });
      $$('[data-prod]', root).forEach(tr => tr.onclick = () => productPop(tr.dataset.prod));
      const add = $('[data-add]', root); if (add) add.onclick = () => productPop(null);
      $('[data-labels]', root).onclick = () => printLabels($('#lab-p', root).value, Number($('#lab-n', root).value) || 1);
    },
  });
  function printLabels(id, n, batchNo) {
    const p = allProducts().find(x => x.id === id); if (!p) return;
    const w = window.open('', '_blank', 'width=700,height=800');
    if (!w) return S.toast('Allow pop-ups to print labels.', true);
    const one = `<div style="border:1px dashed #bbb;width:50mm;height:30mm;box-sizing:border-box;padding:2mm 3mm;display:inline-flex;flex-direction:column;justify-content:space-between;margin:1mm;font:9px system-ui">
      <div style="display:flex;justify-content:space-between;align-items:baseline"><b style="letter-spacing:.25em">UBANI</b><b style="font-size:14px">${esc(p.number)}</b></div>
      <div>${esc(p.name)} · Eau de parfum ${esc(p.size || '')}</div><div style="font:600 10px monospace;letter-spacing:.08em">${esc(p.ean || '')}</div><div>${esc(p.sku)}${batchNo ? ` · ${esc(batchNo)}` : ''}</div></div>`;
    w.document.write(`<!doctype html><title>Labels ${esc(p.sku)}</title><body style="margin:8mm">${Array(Math.min(200, n)).fill(one).join('')}<script>print()<\/script></body>`);
    w.document.close();
  }

  /* ================================================================ Inventory */
  const REASONS = R.ADJUST_REASONS;
  S.page('inventory', {
    module: 'inventory',
    render() {
      const products = S.data.products;
      const batches = S.need('batches', 'batches', { orderBy: [['receivedAt', 'desc']], limit: 300 });
      const moves = S.need('moves', 'stockMovements', { orderBy: [['at', 'desc']], limit: 30 });
      const costs = R.seesCost(S.me.role) ? S.need('costs', 'batchCosts', {}) : [];
      if (!products || !batches || !moves || costs === undefined) return null;
      const costOf = Object.fromEntries((costs || []).map(c => [c.id, c.cost]));
      const list = bottles();
      const sum = (k) => list.reduce((a, p) => a + (p[k] || 0), 0);
      const tab = S.ui.invTab || 'receive';
      const edit = S.full('inventory');
      const statusChip = b => b.left <= 0 ? S.chip('c-n', 'Empty') : b.status === 'selling' ? S.chip('c-warn', 'Selling now') : S.chip('c-info', 'Next in line');
      const form = !edit ? '' : `<section class="card pad stack side-sticky" style="flex:2 1 320px;gap:16px">${S.seg('invTab', [['receive', 'Receive'], ['adjust', 'Adjust'], ['reorder', 'Reorder']], tab, 'Stock action')}
        ${tab === 'receive' ? `<h2 class="h2">Receive a batch</h2>
          <label class="lab">Product<select class="fld" name="product">${list.map(p => `<option value="${p.id}">${S.productLabel(p)} · ${esc(p.sku)}</option>`).join('')}</select></label>
          <div class="form-grid"><label class="lab">Batch number<input class="fld num" name="batchNo" placeholder="054-B03" autocapitalize="characters"></label><label class="lab">Bottles<input class="fld num" name="qty" type="number" min="1" step="1"></label>
          <label class="lab">Made on<input class="fld num" name="madeOn" type="date" value="${S.dayKey(Date.now())}"></label>
          ${R.seesCost(S.me.role) ? '<label class="lab">Cost per bottle (AED)<input class="fld num" name="cost" type="number" min="0" step="0.01" placeholder="Optional"></label>' : ''}</div>
          <p class="err" data-err hidden></p><button class="btn btn-p" type="button" data-receive>Add the batch</button>`
        : tab === 'adjust' ? `<h2 class="h2">Adjust a batch</h2>
          <label class="lab">Batch<select class="fld" name="batch">${batches.filter(b => b.left > 0 || b.status !== 'empty').map(b => `<option value="${b.id}">${esc(b.batchNo)} · ${b.left} left</option>`).join('')}</select></label>
          <div class="form-grid"><label class="lab">Change<input class="fld num" name="change" type="number" step="1" placeholder="−1 or +2"></label>
          <label class="lab">Reason<select class="fld" name="reason">${Object.entries(REASONS).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></label>
          <label class="lab full">Note<input class="fld" name="note" placeholder="Required for Other"></label></div>
          <p class="err" data-err hidden></p><button class="btn btn-p" type="button" data-adjust>Save the change</button>`
        : `<h2 class="h2">Reorder levels</h2><p class="sub" style="margin:0">At or below the level, Stock and the Owner get an alert and the website shows “Few left”.</p>
          ${list.map(p => `<label class="lab">${S.productLabel(p)}<input class="fld num" type="number" min="0" step="1" data-reorder="${p.id}" value="${p.reorderLevel || 0}" ${S.allowed('upsertProduct') ? '' : 'disabled'}></label>`).join('')}
          ${S.allowed('upsertProduct') ? '<button class="btn btn-p" type="button" data-savereorder>Save levels</button>' : '<span class="small">Only an owner or manager can change these.</span>'}`}</section>`;
      return `${S.header('Operations (ERP)', 'Inventory', 'Every change is a movement with a time, a reason and a person', `<button class="btn btn-s" type="button" data-csv>Export stock (CSV)</button>`)}
        <section class="kpis"><div class="card kpi"><span class="kpi-l">On hand</span><span class="kpi-v num">${sum('onHand')}</span><span class="kpi-s">Bottles for sale, all batches</span></div>
          <div class="card kpi"><span class="kpi-l">Held</span><span class="kpi-v num">${sum('reserved')}</span><span class="kpi-s">In checkouts not paid yet</span></div>
          <div class="card kpi"><span class="kpi-l">Available</span><span class="kpi-v num">${list.reduce((a, p) => a + R.availableOf(p), 0)}</span><span class="kpi-s">What POS and website can sell</span></div>
          <div class="card kpi"><span class="kpi-l">Running low</span><span class="kpi-v num">${list.filter(p => R.availableOf(p) <= (p.reorderLevel || 0)).length}</span><span class="kpi-s">At or below reorder level</span></div></section>
        <div class="split"><div class="stack" style="flex:3 1 520px;min-width:0;gap:20px">
          <section class="card stack" style="gap:0"><div class="pad"><h2 class="h2">Stock by product</h2></div><div class="tbox"><table class="t"><thead><tr><th scope="col">Product</th><th scope="col" class="r">On hand</th><th scope="col" class="r">Held</th><th scope="col" class="r">Available</th><th scope="col" class="r">Reorder at</th><th scope="col">Status</th></tr></thead><tbody>
            ${list.map(p => { const a = R.availableOf(p); return `<tr><th scope="row">${S.productLabel(p)}<br><span class="small num">${esc(p.sku)}</span></th><td class="r num" data-label="On hand">${p.onHand || 0}</td><td class="r num" data-label="Held">${p.reserved || 0}</td><td class="r num" data-label="Available" style="font-weight:600">${a}</td><td class="r num" data-label="Reorder at">${p.reorderLevel || 0}</td><td data-label="Status">${a <= 0 ? S.chip('c-bad', 'Sold out') : a <= (p.reorderLevel || 0) ? S.chip('c-bad', 'Reorder') : S.chip('c-ok', 'Healthy')}</td></tr>`; }).join('')}</tbody></table></div></section>
          <section class="card stack" style="gap:0"><div class="pad"><h2 class="h2">Batches</h2></div>${batches.length ? `<div class="tbox"><table class="t t-dense"><thead><tr><th scope="col">Batch</th><th scope="col">Product</th><th scope="col">Made</th><th scope="col" class="r">Received</th><th scope="col" class="r">Left</th>${R.seesCost(S.me.role) ? '<th scope="col" class="r">Cost / bottle</th>' : ''}<th scope="col">Status</th></tr></thead><tbody>
            ${batches.map(b => `<tr><th scope="row" class="num">${esc(b.batchNo)}</th><td class="num" data-label="Product">${esc(b.sku || b.product)}</td><td class="num" data-label="Made">${esc(b.madeOn ? S.keyLabel(b.madeOn) : '')}</td><td class="r num" data-label="Received">${b.received}</td><td class="r num" data-label="Left">${b.left}</td>
              ${R.seesCost(S.me.role) ? `<td class="r num" data-label="Cost">${costOf[b.id] != null ? aed(costOf[b.id]) : `<button class="btn btn-g btn-sm" type="button" data-cost="${b.id}">Add cost</button>`}</td>` : ''}<td data-label="Status">${statusChip(b)}</td></tr>`).join('')}</tbody></table></div>` : `<div class="pad">${S.empty('No batches yet', 'Receive the first batch on the right.')}</div>`}</section>
          <section class="card stack" style="gap:0"><div class="pad"><h2 class="h2">Stock movements</h2></div>${moves.length ? `<div class="tbox"><table class="t t-dense"><thead><tr><th scope="col">When</th><th scope="col">Product</th><th scope="col" class="r">Change</th><th scope="col">Reason</th><th scope="col">By</th></tr></thead><tbody>
            ${moves.map(m => `<tr><td class="num" data-label="When">${when(m.at)}</td><td class="num" data-label="Product">${esc(m.product)}${m.batchNo ? ` · ${esc(m.batchNo)}` : ''}</td><td class="r num" data-label="Change" style="font-weight:600;color:${m.change > 0 ? 'var(--ok)' : m.change < 0 ? 'var(--bad)' : 'var(--muted)'}">${m.change > 0 ? '+' : ''}${m.change || '·'}</td><td data-label="Reason">${esc(m.reason)}${m.ref ? ` <span class="small num">${esc(m.ref)}</span>` : ''}</td><td data-label="By">${esc(m.by)}</td></tr>`).join('')}</tbody></table></div>` : `<div class="pad">${S.empty('No movements yet', '')}</div>`}</section>
        </div>${form}</div>`;
    },
    bind(root) {
      S.bindSeg(root, 'invTab', v => { S.ui.invTab = v; S.redraw(); });
      const sec = el => el.closest('section');
      const rec = $('[data-receive]', root);
      if (rec) rec.onclick = async e => { const f = S.form(sec(rec)); const out = await S.act('receiveBatch', f, { btn: e.currentTarget, errorEl: $('[data-err]', sec(rec)), ok: o => `Batch ${f.batchNo.toUpperCase()} added · ${o.onHand} on hand` }); if (out) { S._typingHold = false; S.draw(); S._typingHold = true; S.confirm({ title: 'Print labels for this batch?', body: `${f.qty} labels for ${f.batchNo.toUpperCase()}.`, ok: 'Print labels' }, () => { printLabels(f.product, Number(f.qty), f.batchNo.toUpperCase()); }); } };
      const adj = $('[data-adjust]', root);
      if (adj) adj.onclick = async e => { const f = S.form(sec(adj)); const out = await S.act('adjustStock', f, { btn: e.currentTarget, errorEl: $('[data-err]', sec(adj)), ok: o => `Saved · ${o.left} left in the batch` }); if (out) { S._typingHold = false; S.draw(); S._typingHold = true; } };
      const sr = $('[data-savereorder]', root);
      if (sr) sr.onclick = async e => { for (const i of $$('[data-reorder]', root)) { const p = (S.data.products || []).find(x => x.id === i.dataset.reorder); if (p && Number(i.value) !== (p.reorderLevel || 0)) { const ok = await S.act('upsertProduct', { id: p.id, reorderLevel: i.value }, { btn: e.currentTarget }); if (!ok) return; } } S.toast('Reorder levels saved'); };
      $$('[data-cost]', root).forEach(b => b.onclick = () => S.confirm({ title: 'Cost per bottle', body: 'Liquid, bottle and box, without VAT. Used for gross profit; only owners and managers see it.', ok: 'Save cost', extra: '<label class="lab" style="margin-top:12px">AED per bottle<input class="fld num" id="cost-v" type="number" min="0" step="0.01" autofocus></label>' },
        async (r, btn) => !!(await S.act('setBatchCost', { batch: b.dataset.cost, cost: $('#cost-v', r).value }, { btn, errorEl: $('[data-err]', r), ok: 'Cost saved' }))));
      $('[data-csv]', root).onclick = () => S.download(`ubani-stock-${S.dayKey(Date.now())}.csv`, [['Batch', 'SKU', 'Made on', 'Received', 'Left', 'Status']].concat((S.data.batches || []).map(b => [b.batchNo, b.sku, b.madeOn, b.received, b.left, b.status])));
    },
  });

  /* ================================================================ Fulfilment */
  const OPEN_STEPS = ['to_pack', 'packed', 'with_courier', 'ready'];
  function fulfilPop(number) {
    S.ui.checked = S.ui.checked || {};
    S.open({
      wide: true, num: true, returnFocus: document.activeElement,
      render() {
        const o = (S.data.ff || []).find(x => x.id === number) || (S.data.orders || []).find(x => x.id === number);
        if (!o) { const d = S.need(`order:${number}`, `orders/${number}`); if (!d) return { title: esc(number), body: S.loading() }; return this.renderOrder(d); }
        return this.renderOrder(o);
      },
      renderOrder(o) {
        const st = o.fulfilment.status, pickup = o.fulfilment.type === 'pickup';
        const units = o.lines.flatMap(l => Array.from({ length: l.qty }, (_, i) => ({ l, key: `${l.product}#${i}` })));
        const checked = S.ui.checked[o.id] = S.ui.checked[o.id] || {};
        const nChecked = units.filter(u => checked[u.key]).length;
        const first = R.firstName(o.customer && o.customer.name) || 'there';
        const msg = { to_pack: `Hi ${first}, your UBANI order ${o.id} is packed and will be on its way soon.`, packed: pickup ? `Hi ${first}, your UBANI order ${o.id} is ready at the boutique in Flamingo Mall, Al Zorah.` : `Hi ${first}, your UBANI order ${o.id} is with the courier.`, ready: `Hi ${first}, thank you for collecting your UBANI order.`, with_courier: `Hi ${first}, your UBANI order has been delivered.` }[st] || '';
        const next = { to_pack: ['packed', 'Mark packed'], packed: pickup ? ['ready', 'Ready for pickup'] : ['with_courier', 'Hand to courier'], with_courier: ['done', 'Mark delivered'], ready: ['done', 'Mark collected'] }[st];
        const steps = pickup ? [['to_pack', 'Paid'], ['packed', 'Packed'], ['ready', 'Ready'], ['done', 'Collected']] : [['to_pack', 'Paid'], ['packed', 'Packed'], ['with_courier', 'With courier'], ['done', 'Delivered']];
        const at = steps.findIndex(s => s[0] === st);
        return {
          title: `${esc(o.id)} · ${esc((o.customer && R.shortName(o.customer.name)) || '')}`,
          sub: pickup ? 'Boutique pickup' : `Courier${o.shipping && o.shipping.address ? ` · ${esc([o.shipping.address.line1, o.shipping.address.city].filter(Boolean).join(', '))}` : ''}`,
          chips: S.payChip(o) + S.fulChip(o) + (o.gift && o.gift.is ? S.chip('c-info', 'Gift') : ''),
          body: `<ol class="ff-steps">${steps.map(([k, l], i) => `<li aria-current="${i === at ? 'step' : 'false'}" data-done="${i < at || st === 'done'}">${l}</li>`).join('')}</ol>
            ${o.gift && o.gift.is ? `<div class="note"><b>Gift message:</b> ${esc(o.gift.message || '(no message)')}</div>` : ''}
            ${st === 'to_pack' ? `<div class="pop-sec"><div class="between"><span class="lab-t">Tap each bottle once it is in the bag</span><span class="num small">${nChecked} of ${units.length} checked</span></div>
              ${units.map(u => `<button class="ff-line" type="button" data-unit="${esc(u.key)}" aria-pressed="${!!checked[u.key]}"><span class="serif" style="font-size:24px">${esc(u.l.number)}</span><span class="stack" style="gap:2px;flex:1;text-align:left"><b>${esc(u.l.name)}</b><span class="small num">${esc(u.l.sku)}${(u.l.batches || [])[0] ? ` · batch ${esc(u.l.batches.map(b => b.batchNo).join(', '))}` : ''}</span></span><span class="ff-tick" aria-hidden="true">${checked[u.key] ? '✓' : 'Tap'}</span></button>`).join('')}</div>` : `<div class="lines">${o.lines.map(l => `<div><b>${l.qty} × ${esc(l.number)} ${esc(l.name)}</b><span class="small num">${esc(l.sku)}</span></div>`).join('')}</div>`}
            ${next && next[0] === 'with_courier' ? '<label class="lab">Courier tracking number<input class="fld num" id="ff-track" placeholder="Optional"></label>' : ''}
            ${msg ? `<div class="pop-sec"><div class="between"><span class="lab-t">Customer message for “${esc(next ? next[1] : '')}”</span>${S.chip('c-n', 'Auto-send on hold')}</div>
              <div class="bubble">${esc(msg)}</div>${o.customer && o.customer.phone ? `<a class="btn btn-s btn-sm" target="_blank" rel="noopener" href="https://wa.me/${esc(o.customer.phone.replace(/\D/g, ''))}?text=${encodeURIComponent(msg)}">Open in WhatsApp</a>` : ''}</div>` : ''}
            <div class="pop-sec"><span class="lab-t">History</span>${o.history.map(h => `<span class="small num">${when(h.at)} · ${esc(h.what)}</span>`).join('')}</div><p class="err" data-err hidden></p>`,
          foot: `<button class="btn btn-s" type="button" data-slip>Print slip</button>${st !== 'to_pack' && st !== 'done' ? '<button class="btn btn-g" type="button" data-undo>Undo</button>' : ''}
            ${next ? `<button class="btn btn-p" type="button" data-next="${next[0]}" style="margin-left:auto" ${next[0] === 'packed' && nChecked < units.length ? 'disabled' : ''}>${next[1]}</button>` : ''}`,
        };
      },
      bind(root) {
        const o = (S.data.ff || []).find(x => x.id === number) || (S.data.orders || []).find(x => x.id === number) || S.data[`order:${number}`];
        if (!o) return;
        $$('[data-unit]', root).forEach(b => b.onclick = () => { const c = S.ui.checked[o.id]; c[b.dataset.unit] = !c[b.dataset.unit]; S.drawPop(); });
        const nx = $('[data-next]', root);
        if (nx) nx.onclick = async e => {
          const step = nx.dataset.next;
          const body = { order: o.id, step, tracking: ($('#ff-track', root) || {}).value || '' };
          if (step === 'packed') body.checked = o.lines.flatMap(l => Array(l.qty).fill(l.product));
          const out = await S.act('fulfil', body, { btn: e.currentTarget, errorEl: $('[data-err]', root), ok: { packed: 'Packed', ready: 'Ready for pickup', with_courier: 'With the courier', done: 'Done' }[step] });
          if (out && step === 'done') S.close();
        };
        const undo = $('[data-undo]', root);
        if (undo) undo.onclick = e => { const back = { packed: 'to_pack', with_courier: 'packed', ready: 'packed' }[o.fulfilment.status]; if (back) S.act('fulfil', { order: o.id, step: back }, { btn: e.currentTarget, ok: 'Moved back one step' }); };
        $('[data-slip]', root).onclick = () => slip(o);
      },
    });
  }
  function slip(o) {
    const w = window.open('', '_blank', 'width=420,height=600'); if (!w) return S.toast('Allow pop-ups to print the slip.', true);
    const a = o.shipping && o.shipping.address;
    w.document.write(`<!doctype html><title>Slip ${esc(o.id)}</title><body style="font:14px/1.5 system-ui;padding:24px"><div style="letter-spacing:.3em">UBANI</div><h2 style="margin:8px 0">${esc(o.id)}</h2>
      <p><b>${esc((o.shipping && o.shipping.name) || (o.customer && o.customer.name) || '')}</b><br>${a ? esc([a.line1, a.line2, a.city, a.state].filter(Boolean).join(', ')) : 'Boutique pickup'}<br>${esc((o.customer && o.customer.phone) || '')}</p>
      <ul>${o.lines.map(l => `<li>${l.qty} × ${esc(l.number)} ${esc(l.name)} (${esc(l.sku)})</li>`).join('')}</ul>${o.gift && o.gift.is ? `<p><b>Gift:</b> ${esc(o.gift.message)}</p><p>No prices inside.</p>` : ''}<script>print()<\/script></body>`);
    w.document.close();
  }
  S.page('fulfilment', {
    module: 'fulfilment',
    openHash: id => fulfilPop(id),
    render() {
      const open = S.need('ff', 'orders', { where: [['fulfilment.status', 'in', OPEN_STEPS]], limit: 200 });
      if (!open) return null;
      const tab = S.ui.ffTab || 'to_pack';
      const count = k => open.filter(o => o.fulfilment.status === k).length;
      const rows = open.filter(o => o.fulfilment.status === tab).sort((a, b) => (a.paidAt || 0) - (b.paidAt || 0));
      return `${S.header('Operations (ERP)', 'Fulfilment', 'Oldest paid first. Tap an order to pack it.')}
        ${S.seg('ffTab', [['to_pack', 'To pack', count('to_pack')], ['packed', 'Packed', count('packed')], ['with_courier', 'With courier', count('with_courier')], ['ready', 'Ready for pickup', count('ready')]], tab, 'Step')}
        ${rows.length ? `<div class="ff-grid">${rows.map(o => `<button class="ff-card" type="button" data-ff="${esc(o.id)}"><span class="between" style="width:100%"><b class="num">${esc(o.id)}</b>${S.chip(o.fulfilment.type === 'pickup' ? 'c-info' : 'c-n', o.fulfilment.type === 'pickup' ? 'Pickup' : 'Courier')}</span>
            <span>${esc((o.customer && o.customer.name) || '')}</span><span class="small">${o.lines.map(l => `${l.qty} × ${esc(l.number)} ${esc(l.name)}`).join(', ')}</span>
            <span class="between" style="width:100%"><span class="small num">Paid ${when(o.paidAt)}${o.gift && o.gift.is ? ' · gift note' : ''}</span><span class="ff-go">${tab === 'to_pack' ? 'Pack' : 'Open'} →</span></span></button>`).join('')}</div>`
          : S.empty(tab === 'to_pack' ? 'Nothing to pack' : 'Nothing here', tab === 'to_pack' ? 'Paid website orders appear here straight away.' : '')}`;
    },
    bind(root) {
      S.bindSeg(root, 'ffTab', v => { S.ui.ffTab = v; S.redraw(); });
      $$('[data-ff]', root).forEach(b => b.onclick = () => fulfilPop(b.dataset.ff));
    },
  });
})();
