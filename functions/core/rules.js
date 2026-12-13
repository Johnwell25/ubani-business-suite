/* UBANI business rules: the one place that decides what a sale, a return or a stock change does.
   The same file runs in two places:
     - on the server (Firebase Cloud Functions), against Firestore, for the real shop;
     - in the browser, against a local copy, for the Business Suite's practice mode.
   It never touches a database directly. Every function gets `db`, which runs one transaction at a time:
     db.run(async t => { await t.get('orders/UB-1001'); ... t.set(path, data); })
   Inside a transaction every read comes before any write (Firestore requires it).
   Money is whole fils (AED x 100). Times are milliseconds since 1970 (Date.now()). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.UbaniRules = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ================================================================ roles and permissions */
  const ROLES = ['owner', 'manager', 'sales', 'stock', 'marketing'];
  const ROLE_LABEL = { owner: 'Owner', manager: 'Manager', sales: 'Sales', stock: 'Stock', marketing: 'Marketing' };
  const ROLE_NOTE = {
    owner: 'Everything, including team, roles, integrations and settings.',
    manager: 'Runs the shop: sales, stock, prices, refunds and finance. No team, integration or settings changes.',
    sales: 'Boutique staff: POS, orders, fulfilment and customers. No costs, finance or settings.',
    stock: 'Receives and counts stock, packs orders and sets what the website can sell.',
    marketing: 'Customers who agreed to hear from UBANI, segments, promotions and reports.',
  };
  // which screens each role can open ('full' or 'view'); anything missing is no access
  const MODULES = {
    overview: 'Overview', notifications: 'Notifications', pos: 'Point of Sale', orders: 'Orders', returns: 'Returns',
    availability: 'Online store availability', promotions: 'Promotions', customers: 'Customers', marketing: 'Marketing',
    products: 'Products', inventory: 'Inventory', fulfilment: 'Fulfilment', finance: 'Finance', reports: 'Reports',
    team: 'Team management', roles: 'Roles & permissions', audit: 'Audit logs', integrations: 'Integrations', settings: 'Settings',
  };
  const ACCESS = {
    owner: Object.fromEntries(Object.keys(MODULES).map(m => [m, 'full'])),
    manager: { overview: 'full', notifications: 'full', pos: 'full', orders: 'full', returns: 'full', availability: 'full', promotions: 'full',
      customers: 'full', marketing: 'full', products: 'full', inventory: 'full', fulfilment: 'full', finance: 'full', reports: 'full',
      roles: 'view', audit: 'view', integrations: 'view' },
    sales: { overview: 'full', notifications: 'full', pos: 'full', orders: 'full', returns: 'full', customers: 'full', fulfilment: 'full' },
    stock: { overview: 'full', notifications: 'full', availability: 'full', products: 'view', inventory: 'full', fulfilment: 'full' },
    marketing: { overview: 'full', notifications: 'full', promotions: 'full', customers: 'view', marketing: 'full', reports: 'view' },
  };
  // who may run each action
  const CAN = {
    posSale: ['owner', 'manager', 'sales'],
    posReturn: ['owner', 'manager', 'sales'],
    openRegister: ['owner', 'manager', 'sales'],
    closeRegister: ['owner', 'manager', 'sales'],
    cancelOrder: ['owner', 'manager'],
    fulfil: ['owner', 'manager', 'sales', 'stock'],
    setAvailability: ['owner', 'manager', 'stock'],
    upsertProduct: ['owner', 'manager'],
    receiveBatch: ['owner', 'manager', 'stock'],
    adjustStock: ['owner', 'manager', 'stock'],
    setBatchCost: ['owner', 'manager'],
    addCustomerNote: ['owner', 'manager', 'sales'],
    setConsent: ['owner', 'manager', 'sales', 'marketing'],
    addExpense: ['owner', 'manager'],
    deleteExpense: ['owner'],
    inviteMember: ['owner'],
    setRole: ['owner'],
    disableMember: ['owner'],
    updateSettings: ['owner'],
    markRead: ROLES,
    health: ['owner', 'manager'],
  };
  const DISCOUNT_LIMIT = { owner: 100, manager: 20, sales: 15 };   // in-store discount, percent
  const seesCost = role => role === 'owner' || role === 'manager';
  const canOpen = (role, module) => !!(ACCESS[role] || {})[module];

  /* ================================================================ fixed values */
  const DELIVERY = {
    courier: { label: 'Courier across the UAE', days: 'About two business days' },
    pickup: { label: 'Collect at the boutique, Flamingo Mall, Ajman', days: 'Ready the same day' },
  };
  const HOLD_MINUTES = 30;          // Stripe's shortest checkout lifetime; the bottles are held for the same time
  const MAX_PER_ORDER = 10;
  const ADJUST_REASONS = { damaged: 'Damaged', tester: 'Made a tester', gift: 'Given as a gift', count: 'Stock count', found: 'Found in count', other: 'Other' };
  const EXPENSE_CATEGORIES = ['Bottles and packaging', 'Ingredients', 'Shipping', 'Marketing', 'Rent', 'Salaries', 'Fees', 'Other'];
  const FULFIL_STEPS = {
    // where each fulfilment status may go next
    to_pack: ['packed'],
    packed: ['with_courier', 'ready', 'to_pack'],
    with_courier: ['done', 'packed'],
    ready: ['done', 'packed'],
  };
  const DEFAULT_SETTINGS = {
    tradingName: 'UBANI', currency: 'AED', timeZone: 'Asia/Dubai',
    orderPrefix: 'UB-', posPrefix: 'C-', returnPrefix: 'R-',
    vatRate: 5, trn: '', courierFee: 2500, whatsapp: '',
    skuPattern: 'UB-[product]-[type]', barcode: 'EAN-13', gs1Prefix: '',
    alerts: { lowStock: true, nightlySummary: true, lateHours: 24 },
    notifyRoles: {
      newOrder: ['sales', 'manager'], lowStock: ['stock', 'owner'], payment: ['manager', 'owner'],
      late: ['manager'], refund: ['owner'],
    },
    customerMessages: 'on_hold',
  };

  /* ================================================================ small helpers */
  class RuleError extends Error {
    constructor(code, message, status = 400, extra = {}) { super(message); this.code = code; this.status = status; this.extra = extra; }
  }
  const fail = (code, message, status, extra) => { throw new RuleError(code, message, status, extra); };
  const text = (v, max = 200) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
  const int = (v, min, max, what) => {
    const n = Number(v);
    if (!Number.isInteger(n) || n < min || n > max) fail('bad_number', `${what} must be a whole number from ${min} to ${max}.`);
    return n;
  };
  const fils = (v, what = 'The amount') => {
    const n = Math.round(Number(v) * 100);
    if (!Number.isFinite(n) || n < 0 || n > 100000000) fail('bad_amount', `${what} is not a valid amount.`);
    return n;
  };
  const aed = f => `AED ${(f / 100).toLocaleString('en-US', { minimumFractionDigits: f % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
  const vatIn = (total, rate) => Math.round(total * rate / (100 + rate));
  const pad = (n, w) => String(n).padStart(w, '0');
  // the shop's day, in Dubai time, whatever the server's clock says
  const dayKey = ms => new Date(ms + 4 * 3600e3).toISOString().slice(0, 10);
  const monthKey = ms => dayKey(ms).slice(0, 7);
  const productId = v => { const s = text(String(v ?? ''), 40); if (!/^[a-z0-9-]{1,40}$/i.test(s)) fail('bad_product', 'Pick a product.'); return s; };

  // UAE-friendly phone clean-up: "050 000 0101" -> "+971500000101"
  function cleanPhone(v) {
    let d = String(v || '').replace(/[^\d+]/g, '');
    if (!d) return '';
    if (d.startsWith('00')) d = '+' + d.slice(2);
    if (d.startsWith('+')) return /^\+\d{8,15}$/.test(d) ? d : fail('bad_phone', 'Check the phone number.');
    if (d.startsWith('971')) return /^\d{11,12}$/.test(d) ? '+' + d : fail('bad_phone', 'Check the phone number.');
    if (d.startsWith('0') && d.length === 10) return '+971' + d.slice(1);
    if (d.length === 9 && d.startsWith('5')) return '+971' + d;
    fail('bad_phone', 'Check the phone number. Use a UAE number like 050 123 4567, or add the country code.');
  }
  function cleanEmail(v) {
    const e = text(String(v || ''), 120).toLowerCase();
    if (!e) return '';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e)) fail('bad_email', 'Write an email address with an @, like name@mail.com.');
    return e;
  }
  // a short, stable id from text (no crypto needed, so it also runs in the browser)
  function hashId(s) {
    let h1 = 0x811c9dc5, h2 = 0x01000193;
    for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h1 = Math.imul(h1 ^ c, 16777619) >>> 0; h2 = Math.imul(h2 ^ c, 2246822519) >>> 0; }
    return h1.toString(36) + h2.toString(36);
  }
  // one customer record per person: found by phone first, else by email
  const customerKey = ({ phone, email }) => (phone ? 'p' + phone.replace(/\D/g, '') : email ? 'e' + hashId(email) : null);
  const firstName = n => text(n, 60).split(' ')[0] || '';
  const shortName = n => { const p = text(n, 80).split(' ').filter(Boolean); return p.length > 1 ? `${p[0]} ${p[p.length - 1][0]}.` : (p[0] || ''); };

  function need(who, action) {
    if (!who || !who.role) fail('auth', 'Sign in again.', 401);
    if (who.active === false) fail('forbidden', 'This login has been turned off.', 403);
    if (!(CAN[action] || []).includes(who.role)) fail('forbidden', `${ROLE_LABEL[who.role] || 'This role'} cannot do this. Ask a manager.`, 403);
  }
  const byName = who => (who && (who.name || who.email)) || 'System';

  /* ---------------------------------------------------------------- writing the side records (inside a transaction) */
  function audit(t, db, who, action, target, summary, before, after) {
    t.set(`auditLog/${db.newId()}`, {
      who: byName(who), uid: (who && who.uid) || null, role: (who && who.role) || 'system',
      action, target: target || '', summary, before: before === undefined ? null : before, after: after === undefined ? null : after, at: db.now(),
    });
  }
  function notify(t, db, settings, kind, roles, title, body, link) {
    t.set(`notifications/${db.newId()}`, { kind, roles: roles || (settings.notifyRoles || {})[kind] || ['owner'], title, body: body || '', link: link || '', at: db.now(), readBy: {} });
  }
  function move(t, db, m) {
    t.set(`stockMovements/${db.newId()}`, { product: m.product, batch: m.batch || null, batchNo: m.batchNo || null, change: m.change, reason: m.reason, ref: m.ref || null, by: m.by, at: db.now() });
  }
  // add numbers into a daily totals document (read it first, pass it in)
  function addDaily(t, totals, ms, add) {
    const key = dayKey(ms);
    const doc = Object.assign({}, totals[key] || { date: key, gross: 0, discounts: 0, delivery: 0, vat: 0, refunds: 0, creditGiven: 0, creditUsed: 0,
      cogs: 0, bottlesNoCost: 0, orders: 0, website: 0, pos: 0, bottles: 0, expenses: 0, newCustomers: 0, cash: 0, cardMachine: 0, online: 0 });
    delete doc.id;
    for (const [k, v] of Object.entries(add)) doc[k] = (doc[k] || 0) + v;
    totals[key] = doc;
    t.set(`dailyTotals/${key}`, doc);
  }

  /* ================================================================ reads used by many actions */
  async function readSettings(t) {
    const s = await t.get('settings/store');
    return Object.assign({}, DEFAULT_SETTINGS, s || {}, { notifyRoles: Object.assign({}, DEFAULT_SETTINGS.notifyRoles, (s && s.notifyRoles) || {}) });
  }
  // costs are kept in their own collection (batchCosts) so only an owner or manager can read them
  async function readBatches(t, product) {
    const list = await t.find('batches', { where: [['product', '==', product]] });
    const costs = await t.find('batchCosts', { where: [['product', '==', product]] });
    const costOf = Object.fromEntries(costs.map(c => [c.id, c.cost]));
    list.forEach(b => { b.cost = Number.isInteger(costOf[b.id]) ? costOf[b.id] : null; });
    return list.sort((a, b) => (a.madeOn || '').localeCompare(b.madeOn || '') || (a.receivedAt || 0) - (b.receivedAt || 0));
  }
  // take bottles from the oldest batches first; returns the plan without writing
  function planTake(batches, qty) {
    const taken = []; let need = qty;
    for (const b of batches) {
      if (need <= 0) break;
      const left = b.left || 0;
      if (left <= 0) continue;
      const n = Math.min(left, need);
      taken.push({ batch: b.id, batchNo: b.batchNo, qty: n, cost: Number.isInteger(b.cost) ? b.cost : null, leftAfter: left - n });
      need -= n;
    }
    return { taken, short: need };
  }
  const batchStatus = (b, firstWithStock) => (b.left <= 0 ? 'empty' : b.id === firstWithStock ? 'selling' : 'next');
  function writeBatchStates(t, batches, takenMap) {
    // after a change, keep "Selling now" on the oldest batch with bottles left
    const after = batches.map(b => Object.assign({}, b, takenMap[b.id] !== undefined ? { left: takenMap[b.id] } : {}));
    const first = (after.find(b => b.left > 0) || {}).id;
    for (const b of after) {
      const st = batchStatus(b, first);
      if (takenMap[b.id] !== undefined || st !== b.status) t.merge(`batches/${b.id}`, { left: b.left, status: st });
      delete b.cost;
    }
    return after.reduce((a, b) => a + Math.max(0, b.left), 0);
  }
  function availableOf(p) { return Math.max(0, (p.onHand || 0) - (p.reserved || 0)); }
  function websiteState(p) {
    if (!p.active || p.websiteMode === 'hidden') return 'hidden';
    const a = availableOf(p);
    if (p.websiteMode === 'soldout' || a <= 0) return 'sold_out';
    if (a <= (p.reorderLevel || 0)) return 'few_left';
    return 'in_stock';
  }
  const WEBSITE_LABEL = { hidden: 'Hidden', sold_out: 'Sold out', few_left: 'Few left', in_stock: 'In stock' };

  async function readCustomer(t, key) { return key ? t.get(`customers/${key}`) : null; }
  function writeCustomer(t, db, existing, key, info, sale, totals) {
    // sale: { number, total, at, lines } or null for a consent-only update
    const now = db.now();
    const c = existing ? Object.assign({}, existing) : {
      name: '', phone: '', email: '', orders: 0, spend: 0, credit: 0, firstPurchase: null, lastPurchase: null,
      products: {}, consents: {}, notes: [], createdAt: now, source: info.source || '',
    };
    delete c.id;
    if (info.name && (!c.name || info.overwriteName)) c.name = info.name;
    if (info.phone && !c.phone) c.phone = info.phone;
    if (info.email && !c.email) c.email = info.email;
    if (sale) {
      c.orders = (c.orders || 0) + 1;
      c.spend = (c.spend || 0) + sale.total;
      c.firstPurchase = c.firstPurchase || sale.at;
      c.lastPurchase = sale.at;
      c.lastOrder = sale.number;
      c.products = Object.assign({}, c.products);
      for (const l of sale.lines) c.products[l.product] = (c.products[l.product] || 0) + l.qty;
    }
    for (const [channel, agreed] of Object.entries(info.consents || {})) {
      if (agreed === undefined || agreed === null) continue;
      const was = (c.consents || {})[channel];
      if (was && was.agreed === !!agreed) continue;
      c.consents = Object.assign({}, c.consents, { [channel]: { agreed: !!agreed, at: now, source: info.source || '' } });
      t.set(`consents/${db.newId()}`, { customer: key, channel, agreed: !!agreed, source: info.source || '', at: now });
    }
    t.set(`customers/${key}`, c);
    if (!existing && totals && sale) addDaily(t, totals, sale.at, { newCustomers: 1 });
    return Object.assign({ id: key }, c);
  }
  async function nextNumber(t, name, prefix, width) {
    const c = await t.get(`counters/${name}`);
    const n = ((c && c.n) || (name === 'orders' ? 1000 : 0)) + 1;
    return { n, number: `${prefix}${pad(n, width)}`, write: () => t.set(`counters/${name}`, { n }) };
  }

  /* ================================================================ the website (public) */
  async function catalog(db) {
    return db.run(async t => {
      const settings = await readSettings(t);
      const products = await t.find('products', { where: [['active', '==', true]] });
      return {
        products: products.filter(p => (p.type || 'bottle') === 'bottle').map(p => {
          const state = websiteState(p);
          return state === 'hidden' ? null : {
            id: p.id, number: p.number || p.id, name: p.name, sku: p.sku, price: p.price,
            available: state !== 'sold_out', low: state === 'few_left', state,
          };
        }).filter(Boolean).sort((a, b) => a.id.localeCompare(b.id)),
        delivery: { courierFee: settings.courierFee },
        whatsapp: settings.whatsapp || '',
      };
    });
  }

  function cleanLines(items) {
    if (!Array.isArray(items) || !items.length) fail('empty', 'The bag is empty.');
    const merged = new Map();
    for (const it of items) {
      const id = productId(it && (it.id || it.product));
      const qty = int(it && it.qty, 1, MAX_PER_ORDER, 'Quantity');
      merged.set(id, (merged.get(id) || 0) + qty);
    }
    const total = [...merged.values()].reduce((a, b) => a + b, 0);
    if (total > MAX_PER_ORDER) fail('too_many', `Up to ${MAX_PER_ORDER} bottles per order. For more, message us on WhatsApp.`);
    return [...merged].map(([product, qty]) => ({ product, qty }));
  }

  // step 1 of a website sale: check stock, hold the bottles, save the order as awaiting payment
  async function startCheckout(db, body) {
    const lines = cleanLines(body && body.items);
    const delivery = (body && body.delivery) === 'pickup' ? 'pickup' : 'courier';
    if (!body || !body.terms || body.terms.accepted !== true) fail('terms', 'Please agree to the terms before paying.');
    const giftIs = !!(body.gift && body.gift.is === true);
    const giftMsg = giftIs ? text(body.gift.message, 200) : '';
    const now = db.now();
    return db.run(async t => {
      const settings = await readSettings(t);
      const prods = [];
      for (const l of lines) prods.push(await t.get(`products/${l.product}`));
      const counter = await nextNumber(t, 'orders', settings.orderPrefix, 4);
      const short = [];
      lines.forEach((l, i) => {
        const p = prods[i];
        if (!p || !p.active || (p.type || 'bottle') !== 'bottle') fail('gone', 'One of these is no longer sold. Refresh the page.');
        const st = websiteState(p);
        if (st === 'hidden' || st === 'sold_out' || availableOf(p) < l.qty) short.push({ id: l.product, available: st === 'sold_out' ? 0 : availableOf(p) });
      });
      if (short.length) fail('stock', short.length === 1 && short[0].available > 0
        ? `Only ${short[0].available} left of ${short[0].id}. Lower the number and try again.`
        : 'Some of these just sold out. The bag has been updated.', 409, { short });
      const fee = delivery === 'courier' ? settings.courierFee : 0;
      const orderLines = lines.map((l, i) => ({ product: l.product, sku: prods[i].sku, name: prods[i].name, number: prods[i].number || l.product, qty: l.qty, price: prods[i].price }));
      const subtotal = orderLines.reduce((a, l) => a + l.price * l.qty, 0);
      const total = subtotal + fee;
      counter.write();
      lines.forEach((l, i) => t.merge(`products/${l.product}`, { reserved: (prods[i].reserved || 0) + l.qty }));
      t.set(`reservations/${counter.number}`, { order: counter.number, lines, expiresAt: now + HOLD_MINUTES * 60e3, at: now });
      const order = {
        number: counter.number, channel: 'website', lines: orderLines, subtotal, discount: 0, discountReason: '', promoCode: '',
        deliveryFee: fee, vat: vatIn(total, settings.vatRate), total, paymentStatus: 'awaiting', paymentMethod: '',
        fulfilment: { type: delivery, status: 'held', tracking: '' }, customer: null,
        gift: { is: giftIs, message: giftMsg }, terms: { accepted: true, version: text(body.terms.version, 40) },
        history: [{ at: now, what: `Checkout started · ${orderLines.reduce((a, l) => a + l.qty, 0)} bottle(s) held for ${HOLD_MINUTES} min`, by: 'Website' }],
        createdAt: now, paidAt: null, stripeSession: '', paymentIntent: '', returned: {},
      };
      t.set(`orders/${counter.number}`, order);
      return Object.assign({ settings: { courierFee: settings.courierFee, vatRate: settings.vatRate }, delivery: DELIVERY[delivery] }, order);
    });
  }
  async function attachSession(db, number, sessionId) {
    return db.run(async t => {
      const o = await t.get(`orders/${number}`);
      if (!o) return null;
      t.merge(`orders/${number}`, { stripeSession: sessionId });
      t.set(`stripeSessions/${sessionId}`, { order: number, at: db.now() });
      return true;
    });
  }

  // give held bottles back (payment failed, checkout expired, or Stripe could not open)
  async function releaseOrder(db, number, why, eventId) {
    return db.run(async t => {
      if (eventId && await t.get(`stripeEvents/${eventId}`)) return { duplicate: true };
      const o = await t.get(`orders/${number}`);
      const r = await t.get(`reservations/${number}`);
      const settings = await readSettings(t);
      const prods = [];
      if (r) for (const l of r.lines) prods.push(await t.get(`products/${l.product}`));
      if (eventId) t.set(`stripeEvents/${eventId}`, { type: why, order: number, at: db.now() });
      if (!o || o.paymentStatus !== 'awaiting') return { skipped: true };
      if (r) {
        r.lines.forEach((l, i) => { if (prods[i]) t.merge(`products/${l.product}`, { reserved: Math.max(0, (prods[i].reserved || 0) - l.qty) }); });
        t.del(`reservations/${number}`);
      }
      const failed = why === 'payment_failed';
      t.merge(`orders/${number}`, {
        paymentStatus: failed ? 'failed' : 'expired',
        fulfilment: Object.assign({}, o.fulfilment, { status: 'cancelled' }),
        history: o.history.concat([{ at: db.now(), what: failed ? 'Payment failed · bottles released' : 'Checkout not finished · bottles released', by: failed ? 'Stripe' : 'System' }]),
      });
      if (failed) notify(t, db, settings, 'payment', null, `Payment failed for ${number}`, 'The bottles went back on sale.', `Orders.html#${number}`);
      return { released: true };
    });
  }
  async function releaseExpired(db) {
    const now = db.now();
    const due = await db.run(t => t.find('reservations', { where: [['expiresAt', '<', now]] }));
    const out = [];
    for (const r of due) out.push(await releaseOrder(db, r.order, 'expired'));
    return out.length;
  }

  // step 2: Stripe says it is paid. Take the bottles off the oldest batches, update the customer and the day's totals.
  async function paymentSucceeded(db, ev) {
    // ev: { eventId, sessionId, order, amountTotal, discount, promoCode, paymentIntent, method, customer:{name,email,phone}, shipping:{name,address}, marketing }
    return db.run(async t => {
      if (await t.get(`stripeEvents/${ev.eventId}`)) return { duplicate: true };
      let number = ev.order;
      if (!number && ev.sessionId) { const m = await t.get(`stripeSessions/${ev.sessionId}`); number = m && m.order; }
      const o = number ? await t.get(`orders/${number}`) : null;
      if (!o) fail('unknown_order', 'This payment does not match an order.', 404);
      if (o.paymentStatus === 'paid') { t.set(`stripeEvents/${ev.eventId}`, { type: 'paid', order: number, at: db.now() }); return { duplicate: true, order: number }; }
      const settings = await readSettings(t);
      const reservation = await t.get(`reservations/${number}`);
      const prods = [], batchLists = [];
      for (const l of o.lines) { prods.push(await t.get(`products/${l.product}`)); batchLists.push(await readBatches(t, l.product)); }
      const phone = (() => { try { return cleanPhone(ev.customer && ev.customer.phone); } catch { return ''; } })();
      const email = (() => { try { return cleanEmail(ev.customer && ev.customer.email); } catch { return ''; } })();
      const ckey = customerKey({ phone, email });
      const existing = await readCustomer(t, ckey);
      const totals = {};
      const day = await t.get(`dailyTotals/${dayKey(db.now())}`); if (day) totals[day.id] = day;

      // ---- writes
      const now = db.now();
      let oversold = false, cogs = 0, noCost = 0;
      const lines = o.lines.map((l, i) => {
        const plan = planTake(batchLists[i], l.qty);
        if (plan.short > 0) oversold = true;
        const takenMap = {};
        plan.taken.forEach(x => { takenMap[x.batch] = x.leftAfter; if (x.cost === null) noCost += x.qty; else cogs += x.cost * x.qty; });
        const onHand = writeBatchStates(t, batchLists[i], takenMap);
        const held = reservation ? (reservation.lines.find(r => r.product === l.product) || {}).qty || 0 : 0;
        const p = prods[i] || {};
        const after = Object.assign({}, p, { onHand, reserved: Math.max(0, (p.reserved || 0) - held), sold: (p.sold || 0) + l.qty });
        t.merge(`products/${l.product}`, { onHand: after.onHand, reserved: after.reserved, sold: after.sold });
        plan.taken.forEach(x => move(t, db, { product: l.product, batch: x.batch, batchNo: x.batchNo, change: -x.qty, reason: 'Website sale', ref: number, by: 'Stripe' }));
        if (settings.alerts.lowStock && availableOf(p) > (p.reorderLevel || 0) && availableOf(after) <= (p.reorderLevel || 0)) {
          notify(t, db, settings, 'lowStock', null, `${l.number} ${l.name} is running low`, `${availableOf(after)} left to sell.`, 'Inventory.html');
        }
        return Object.assign({}, l, { batches: plan.taken.map(x => ({ batch: x.batch, batchNo: x.batchNo, qty: x.qty })) });
      });
      if (reservation) t.del(`reservations/${number}`);
      const total = Number.isInteger(ev.amountTotal) ? ev.amountTotal : o.total;
      const discount = Number.isInteger(ev.discount) ? ev.discount : 0;
      const cust = ckey ? writeCustomer(t, db, existing, ckey, {
        name: text(ev.customer && ev.customer.name, 80), phone, email, source: 'website',
        consents: ev.marketing === true ? { email: true } : {},
      }, { number, total, at: now, lines: o.lines }, totals) : null;
      const bottles = o.lines.reduce((a, l) => a + l.qty, 0);
      addDaily(t, totals, now, { gross: o.subtotal, discounts: discount, delivery: o.deliveryFee, vat: vatIn(total, settings.vatRate),
        cogs, bottlesNoCost: noCost, orders: 1, website: 1, bottles, online: total });
      t.set(`stripeEvents/${ev.eventId}`, { type: 'paid', order: number, at: now });
      const order = Object.assign({}, o, {
        lines, total, discount, promoCode: text(ev.promoCode, 40), vat: vatIn(total, settings.vatRate),
        paymentStatus: 'paid', paymentMethod: ev.method || 'card', paymentIntent: ev.paymentIntent || '', paidAt: now,
        customer: cust ? { id: cust.id, name: cust.name, phone: cust.phone, email: cust.email } : null,
        shipping: ev.shipping || null, oversold,
        fulfilment: Object.assign({}, o.fulfilment, { status: 'to_pack' }),
        history: o.history.concat([{ at: now, what: `Paid online · ${aed(total)}${discount ? ` · ${aed(discount)} off${ev.promoCode ? ` with ${ev.promoCode}` : ''}` : ''}`, by: 'Stripe' }]),
      });
      delete order.id;
      t.set(`orders/${number}`, order);
      notify(t, db, settings, 'newOrder', null, `New order ${number} · ${aed(total)}`,
        `${bottles} bottle(s) · ${o.fulfilment.type === 'pickup' ? 'boutique pickup' : 'courier'}${o.gift && o.gift.is ? ' · gift' : ''}`, `Fulfil.html#${number}`);
      if (oversold) notify(t, db, settings, 'lowStock', ['owner', 'manager', 'stock'], `${number} was paid but stock ran short`, 'Check the batches before packing.', `Orders.html#${number}`);
      audit(t, db, { name: 'Stripe', role: 'system' }, 'payment.succeeded', number, `Paid online, ${aed(total)}`);
      return { order: number, oversold, customer: cust && cust.id, email: cust && cust.email, record: order };
    });
  }

  // Stripe refunded money (from the Stripe dashboard or by our own refund call)
  async function refundRecorded(db, ev) {
    // ev: { eventId, paymentIntent, amountRefunded (total so far) }
    return db.run(async t => {
      if (await t.get(`stripeEvents/${ev.eventId}`)) return { duplicate: true };
      const list = await t.find('orders', { where: [['paymentIntent', '==', ev.paymentIntent]], limit: 1 });
      const settings = await readSettings(t);
      t.set(`stripeEvents/${ev.eventId}`, { type: 'refund', at: db.now() });
      const o = list[0];
      if (!o) return { skipped: true };
      const already = o.refunded || 0;
      const add = Math.max(0, (ev.amountRefunded || 0) - already);
      if (!add) return { skipped: true };
      const totals = {}; const day = await t.get(`dailyTotals/${dayKey(db.now())}`); if (day) totals[day.id] = day;
      const full = already + add >= o.total;
      addDaily(t, totals, db.now(), { refunds: add });
      t.merge(`orders/${o.id}`, { refunded: already + add, paymentStatus: full ? 'refunded' : 'partially_refunded',
        history: o.history.concat([{ at: db.now(), what: `Refunded ${aed(add)} in Stripe`, by: 'Stripe' }]) });
      notify(t, db, settings, 'refund', null, `Refund on ${o.id}: ${aed(add)}`, 'Recorded from Stripe.', `Orders.html#${o.id}`);
      audit(t, db, { name: 'Stripe', role: 'system' }, 'payment.refunded', o.id, `Refunded ${aed(add)}`);
      return { order: o.id, refunded: add };
    });
  }

  // what the website's thank-you page may show (no address, no phone)
  async function orderForSession(db, sessionId) {
    if (!/^cs_[A-Za-z0-9_]{6,200}$/.test(String(sessionId || ''))) fail('bad_session', 'This link is not valid.', 400);
    return db.run(async t => {
      const m = await t.get(`stripeSessions/${sessionId}`);
      const o = m && await t.get(`orders/${m.order}`);
      if (!o) return { status: 'processing' };
      return {
        status: o.paymentStatus === 'paid' ? 'paid' : o.paymentStatus, number: o.id, total: o.total, deliveryFee: o.deliveryFee,
        delivery: o.fulfilment.type, lines: o.lines.map(l => ({ id: l.product, name: l.name, qty: l.qty, price: l.price })),
        firstName: firstName(o.customer && o.customer.name), gift: !!(o.gift && o.gift.is),
      };
    });
  }

  // newsletter sign-up from the website: only with the box ticked
  async function subscribe(db, body) {
    const email = cleanEmail(body && body.email);
    if (!email) fail('bad_email', 'Write an email address with an @, like name@mail.com.');
    if (!body || body.consent !== true) fail('consent', 'Tick the box to say yes to the emails.');
    return db.run(async t => {
      const key = customerKey({ email });
      const existing = await readCustomer(t, key);
      writeCustomer(t, db, existing, key, { email, source: text(body.source, 40) || 'website newsletter', consents: { email: true } }, null, null);
      return { ok: true };
    });
  }
  async function unsubscribe(db, body) {
    const email = cleanEmail(body && body.email);
    return db.run(async t => {
      const key = customerKey({ email });
      const existing = await readCustomer(t, key);
      if (existing) writeCustomer(t, db, existing, key, { source: 'unsubscribe', consents: { email: false } }, null, null);
      return { ok: true };
    });
  }

  /* ================================================================ the counter (POS) */
  async function readRegister(t, ms) { return t.get(`registers/${dayKey(ms)}`); }
  function registerDoc(r, who, now) {
    return r ? Object.assign({}, r) : { date: dayKey(now), status: 'open', float: null, openedBy: byName(who), openedAt: now,
      cashSales: 0, cardSales: 0, creditUsed: 0, cashRefunds: 0, sales: [], closes: [] };
  }

  async function posSale(db, who, body) {
    need(who, 'posSale');
    const lines = cleanLines(body && body.lines);
    const payment = ['cash', 'card_machine', 'store_credit'].includes(body && body.payment) ? body.payment : fail('payment', 'Choose how they paid.');
    const pct = body.discountPct ? int(body.discountPct, 0, 100, 'The discount') : 0;
    const reason = text(body.discountReason, 120);
    if (pct > (DISCOUNT_LIMIT[who.role] || 0)) fail('discount', `${ROLE_LABEL[who.role]} can give up to ${DISCOUNT_LIMIT[who.role] || 0}% off. Ask a manager.`, 403);
    if (pct > 0 && !reason) fail('reason', 'Add a reason for the discount.');
    const phone = cleanPhone(body.customer && body.customer.phone);
    const email = cleanEmail(body.customer && body.customer.email);
    const name = text(body.customer && body.customer.name, 80);
    if (payment === 'store_credit' && !phone && !email) fail('customer', 'Store credit needs the customer’s phone number.');
    const consents = {};
    if (body.consent && typeof body.consent.email === 'boolean') consents.email = body.consent.email;
    if (body.consent && typeof body.consent.whatsapp === 'boolean') consents.whatsapp = body.consent.whatsapp;
    const now = db.now();
    return db.run(async t => {
      const settings = await readSettings(t);
      const prods = [], batchLists = [];
      for (const l of lines) { prods.push(await t.get(`products/${l.product}`)); batchLists.push(await readBatches(t, l.product)); }
      const counter = await nextNumber(t, 'pos', settings.posPrefix, 4);
      const reg = await readRegister(t, now);
      const ckey = customerKey({ phone, email });
      const existing = await readCustomer(t, ckey);
      const totals = {}; const day = await t.get(`dailyTotals/${dayKey(now)}`); if (day) totals[day.id] = day;
      if (reg && reg.status === 'closed') fail('register', 'The register is closed for today. Open it again to sell.');
      lines.forEach((l, i) => {
        const p = prods[i];
        if (!p || !p.active) fail('gone', `${l.product} is not on sale.`);
        if (availableOf(p) < l.qty) fail('stock', `Only ${availableOf(p)} of ${p.number || l.product} ${p.name} can be sold. Check the stock.`, 409);
      });
      const orderLines = lines.map((l, i) => ({ product: l.product, sku: prods[i].sku, name: prods[i].name, number: prods[i].number || l.product, qty: l.qty, price: prods[i].price }));
      const subtotal = orderLines.reduce((a, l) => a + l.price * l.qty, 0);
      const discount = Math.round(subtotal * pct / 100);
      const total = subtotal - discount;
      if (payment === 'store_credit' && (!existing || (existing.credit || 0) < total)) {
        fail('credit', `Not enough store credit: ${aed((existing && existing.credit) || 0)} available.`, 409);
      }
      // ---- writes
      counter.write();
      let cogs = 0, noCost = 0;
      const done = orderLines.map((l, i) => {
        const plan = planTake(batchLists[i], l.qty);
        const takenMap = {}; plan.taken.forEach(x => { takenMap[x.batch] = x.leftAfter; if (x.cost === null) noCost += x.qty; else cogs += x.cost * x.qty; });
        const onHand = writeBatchStates(t, batchLists[i], takenMap);
        const p = prods[i]; const after = Object.assign({}, p, { onHand, sold: (p.sold || 0) + l.qty });
        t.merge(`products/${l.product}`, { onHand, sold: after.sold });
        plan.taken.forEach(x => move(t, db, { product: l.product, batch: x.batch, batchNo: x.batchNo, change: -x.qty, reason: 'Counter sale', ref: counter.number, by: byName(who) }));
        if (settings.alerts.lowStock && availableOf(p) > (p.reorderLevel || 0) && availableOf(after) <= (p.reorderLevel || 0)) {
          notify(t, db, settings, 'lowStock', null, `${l.number} ${l.name} is running low`, `${availableOf(after)} left to sell.`, 'Inventory.html');
        }
        return Object.assign({}, l, { batches: plan.taken.map(x => ({ batch: x.batch, batchNo: x.batchNo, qty: x.qty })) });
      });
      let cust = null;
      if (ckey) {
        const info = { name, phone, email, source: 'boutique', consents };
        cust = writeCustomer(t, db, existing, ckey, info, { number: counter.number, total, at: now, lines: orderLines }, totals);
        if (payment === 'store_credit') {
          cust.credit = (cust.credit || 0) - total;
          t.merge(`customers/${ckey}`, { credit: cust.credit });
          t.set(`creditLedger/${db.newId()}`, { customer: ckey, change: -total, reason: 'Spent at the counter', ref: counter.number, by: byName(who), at: now });
        }
      }
      const r = registerDoc(reg, who, now);
      if (payment === 'cash') r.cashSales += total; else if (payment === 'card_machine') r.cardSales += total; else r.creditUsed += total;
      r.sales = (r.sales || []).concat([{ number: counter.number, at: now, total, payment, lines: done.map(l => ({ sku: l.sku, qty: l.qty, batches: l.batches.map(b => b.batchNo) })) }]);
      t.set(`registers/${r.date}`, r);
      const bottles = lines.reduce((a, l) => a + l.qty, 0);
      addDaily(t, totals, now, { gross: subtotal, discounts: discount, vat: vatIn(total, settings.vatRate), cogs, bottlesNoCost: noCost, orders: 1, pos: 1, bottles,
        cash: payment === 'cash' ? total : 0, cardMachine: payment === 'card_machine' ? total : 0, creditUsed: payment === 'store_credit' ? total : 0 });
      const order = {
        number: counter.number, channel: 'pos', lines: done, subtotal, discount, discountPct: pct, discountReason: reason, promoCode: '',
        deliveryFee: 0, vat: vatIn(total, settings.vatRate), total, paymentStatus: 'paid', paymentMethod: payment,
        fulfilment: { type: 'counter', status: 'done', tracking: '' },
        customer: cust ? { id: cust.id, name: cust.name, phone: cust.phone, email: cust.email } : null,
        gift: { is: false, message: '' }, terms: null,
        history: [{ at: now, what: `Sold at the counter · ${payment === 'cash' ? 'cash' : payment === 'card_machine' ? 'card machine' : 'store credit'}${pct ? ` · ${pct}% off (${reason})` : ''}`, by: byName(who) }],
        createdAt: now, paidAt: now, by: byName(who), returned: {},
      };
      t.set(`orders/${counter.number}`, order);
      audit(t, db, who, 'pos.sale', counter.number, `${bottles} bottle(s), ${aed(total)}, ${payment.replace('_', ' ')}${pct ? `, ${pct}% off: ${reason}` : ''}`);
      return Object.assign({ id: counter.number }, order);
    });
  }

  async function openRegister(db, who, body) {
    need(who, 'openRegister');
    const float = fils(body && body.float, 'The opening float');
    const now = db.now();
    return db.run(async t => {
      const reg = await readRegister(t, now);
      const r = registerDoc(reg, who, now);
      if (reg && reg.status === 'open' && reg.float !== null) fail('open', 'The register is already open.');
      Object.assign(r, { status: 'open', float, openedBy: byName(who), openedAt: now });
      t.set(`registers/${r.date}`, r);
      audit(t, db, who, 'register.open', r.date, `Opened with ${aed(float)} float`);
      return r;
    });
  }
  async function closeRegister(db, who, body) {
    need(who, 'closeRegister');
    const counted = fils(body && body.counted, 'The cash counted');
    const note = text(body && body.note, 300);
    const now = db.now();
    return db.run(async t => {
      const reg = await readRegister(t, now);
      if (!reg || reg.status !== 'open') fail('closed', 'The register is not open.');
      const expected = (reg.float || 0) + (reg.cashSales || 0) - (reg.cashRefunds || 0);
      const difference = counted - expected;
      if (difference !== 0 && !note) fail('note', 'The count does not match. Add a note to explain the difference.');
      const r = Object.assign({}, reg); delete r.id;
      r.status = 'closed';
      r.closes = (r.closes || []).concat([{ at: now, by: byName(who), expected, counted, difference, note }]);
      Object.assign(r, { closedBy: byName(who), closedAt: now, expected, counted, difference, note });
      t.set(`registers/${r.date}`, r);
      if (difference !== 0) notify(t, db, DEFAULT_SETTINGS, 'refund', ['owner', 'manager'], `Register closed ${difference > 0 ? 'over' : 'short'} by ${aed(Math.abs(difference))}`, note, 'PosClose.html');
      audit(t, db, who, 'register.close', r.date, `Expected ${aed(expected)}, counted ${aed(counted)}${difference ? `, difference ${difference > 0 ? '+' : '−'}${aed(Math.abs(difference))}` : ''}`);
      return r;
    });
  }

  /* ================================================================ returns and store credit */
  // the line rule: above the first line, a bottle comes back for full store credit, any time
  async function posReturn(db, who, body) {
    need(who, 'posReturn');
    const number = text(body && body.order, 20);
    const product = productId(body && body.product);
    const aboveLine = body && body.aboveLine === true;
    const outcome = ['credit', 'refund', 'none'].includes(body && body.outcome) ? body.outcome : fail('outcome', 'Choose store credit, a refund or no credit.');
    const bottleTo = ['tester', 'damaged'].includes(body && body.bottleTo) ? body.bottleTo : 'tester';
    const method = ['cash', 'card_machine', 'original'].includes(body && body.refundMethod) ? body.refundMethod : 'original';
    const boss = who.role === 'owner' || who.role === 'manager';
    if (outcome === 'refund' && !boss) fail('approval', 'Money back needs a manager. Ask a manager to approve it.', 403);
    if (outcome === 'credit' && !aboveLine && !boss) fail('below_line', 'Below the line, only a manager can give store credit.', 403);
    const now = db.now();
    return db.run(async t => {
      const settings = await readSettings(t);
      const o = await t.get(`orders/${number}`);
      if (!o || !['paid', 'partially_refunded'].includes(o.paymentStatus)) fail('order', 'Find a paid order first.');
      const line = o.lines.find(l => l.product === product);
      if (!line) fail('line', 'That bottle is not in this order.');
      const back = (o.returned || {})[product] || 0;
      if (back >= line.qty) fail('returned', 'Every bottle of this kind in the order has already come back.');
      const c = o.customer && o.customer.id ? await t.get(`customers/${o.customer.id}`) : null;
      const counter = await nextNumber(t, 'returns', settings.returnPrefix, 3);
      const reg = method === 'cash' && outcome === 'refund' ? await readRegister(t, now) : null;
      const totals = {}; const day = await t.get(`dailyTotals/${dayKey(now)}`); if (day) totals[day.id] = day;
      if (outcome === 'credit' && !c) fail('customer', 'This order has no customer to hold the credit. Add their phone number to the order first.');
      if (outcome === 'refund' && method === 'original' && o.channel === 'website' && !body.stripeRefundId) fail('stripe', 'The card refund could not be confirmed in Stripe.');
      // the amount: what they paid for one bottle after any discount
      const share = o.subtotal ? (o.subtotal - (o.discount || 0)) / o.subtotal : 1;
      const amount = outcome === 'none' ? 0 : Math.round(line.price * share);
      // ---- writes
      counter.write();
      t.set(`returns/${counter.number}`, {
        number: counter.number, order: number, product, sku: line.sku, name: line.name, batchNo: ((line.batches || [])[0] || {}).batchNo || '',
        aboveLine, outcome, amount, method: outcome === 'refund' ? method : '', bottleTo,
        customer: o.customer || null, stripeRefundId: body.stripeRefundId || '', by: byName(who), at: now, creditLeft: outcome === 'credit' ? amount : 0,
      });
      t.merge(`orders/${number}`, {
        returned: Object.assign({}, o.returned, { [product]: back + 1 }),
        paymentStatus: outcome === 'refund' ? ((o.refunded || 0) + amount >= o.total ? 'refunded' : 'partially_refunded') : o.paymentStatus,
        refunded: outcome === 'refund' ? (o.refunded || 0) + amount : (o.refunded || 0),
        history: o.history.concat([{ at: now, what: `Return ${counter.number}: 1 × ${line.number} ${aboveLine ? 'above' : 'below'} the line · ${outcome === 'credit' ? `${aed(amount)} store credit` : outcome === 'refund' ? `${aed(amount)} back${method === 'cash' ? ' in cash' : method === 'card_machine' ? ' on the card machine' : ' to the card'}` : 'no credit'}`, by: byName(who) }]),
      });
      move(t, db, { product, change: 0, reason: `Returned bottle · ${bottleTo === 'tester' ? 'kept as a boutique tester' : 'written off as damaged'}`, ref: counter.number, by: byName(who) });
      if (outcome === 'credit') {
        t.merge(`customers/${c.id}`, { credit: (c.credit || 0) + amount });
        t.set(`creditLedger/${db.newId()}`, { customer: c.id, change: amount, reason: `Return ${counter.number}, ${aboveLine ? 'above' : 'below'} the line`, ref: counter.number, by: byName(who), at: now });
        addDaily(t, totals, now, { creditGiven: amount });
      }
      if (outcome === 'refund') {
        addDaily(t, totals, now, { refunds: amount });
        if (method === 'cash') { const r = registerDoc(reg, who, now); r.cashRefunds = (r.cashRefunds || 0) + amount; t.set(`registers/${r.date}`, r); }
      }
      if (outcome !== 'none') notify(t, db, settings, 'refund', null, `${outcome === 'credit' ? 'Store credit' : 'Refund'} ${aed(amount)} · ${counter.number}`,
        `${line.number} ${line.name} from ${number}${o.customer && o.customer.name ? ` · ${shortName(o.customer.name)}` : ''}`, 'Returns.html');
      audit(t, db, who, 'return', counter.number, `${line.number} from ${number}, ${aboveLine ? 'above' : 'below'} the line, ${outcome === 'none' ? 'no credit' : `${outcome} ${aed(amount)}`}`);
      return { number: counter.number, amount, outcome };
    });
  }

  // cancel before it leaves us: bottles go back into their batches
  async function cancelOrder(db, who, body) {
    need(who, 'cancelOrder');
    const number = text(body && body.order, 20);
    const reason = text(body && body.reason, 200);
    if (!reason) fail('reason', 'Add a reason for cancelling.');
    const now = db.now();
    return db.run(async t => {
      const settings = await readSettings(t);
      const o = await t.get(`orders/${number}`);
      if (!o) fail('order', 'Order not found.', 404);
      if (['with_courier', 'done', 'cancelled'].includes(o.fulfilment.status)) fail('late', 'This order has already left or was cancelled.');
      const prods = [], batchLists = [];
      for (const l of o.lines) { prods.push(await t.get(`products/${l.product}`)); batchLists.push(await readBatches(t, l.product)); }
      const r = await t.get(`reservations/${number}`);
      const totals = {}; const day = await t.get(`dailyTotals/${dayKey(now)}`); if (day) totals[day.id] = day;
      if (o.paymentStatus === 'paid' && o.channel === 'website' && o.paymentIntent && !body.stripeRefundId) fail('stripe', 'The card refund could not be confirmed in Stripe.');
      if (o.paymentStatus === 'awaiting') {
        o.lines.forEach((l, i) => t.merge(`products/${l.product}`, { reserved: Math.max(0, (prods[i].reserved || 0) - l.qty) }));
        if (r) t.del(`reservations/${number}`);
      } else {
        o.lines.forEach((l, i) => {
          const map = {};
          for (const b of l.batches || []) { const cur = batchLists[i].find(x => x.id === b.batch); if (cur) map[b.batch] = (map[b.batch] !== undefined ? map[b.batch] : cur.left) + b.qty; }
          const onHand = writeBatchStates(t, batchLists[i], map);
          t.merge(`products/${l.product}`, { onHand, sold: Math.max(0, (prods[i].sold || 0) - l.qty) });
          for (const b of l.batches || []) move(t, db, { product: l.product, batch: b.batch, batchNo: b.batchNo, change: b.qty, reason: 'Order cancelled', ref: number, by: byName(who) });
        });
        if (o.paymentStatus === 'paid') addDaily(t, totals, now, { refunds: o.total });
      }
      t.merge(`orders/${number}`, {
        paymentStatus: o.paymentStatus === 'paid' ? 'refunded' : 'cancelled', refunded: o.paymentStatus === 'paid' ? o.total : 0,
        fulfilment: Object.assign({}, o.fulfilment, { status: 'cancelled' }),
        history: o.history.concat([{ at: now, what: `Cancelled: ${reason}${o.paymentStatus === 'paid' ? ` · ${aed(o.total)} refunded` : ''} · bottles back in stock`, by: byName(who) }]),
      });
      if (o.paymentStatus === 'paid') notify(t, db, settings, 'refund', null, `${number} cancelled and refunded`, reason, `Orders.html#${number}`);
      audit(t, db, who, 'order.cancel', number, reason, { status: o.fulfilment.status }, { status: 'cancelled' });
      return { ok: true };
    });
  }

  /* ================================================================ fulfilment */
  async function fulfil(db, who, body) {
    need(who, 'fulfil');
    const number = text(body && body.order, 20);
    const step = text(body && body.step, 20);
    const tracking = text(body && body.tracking, 60);
    const now = db.now();
    return db.run(async t => {
      const o = await t.get(`orders/${number}`);
      if (!o) fail('order', 'Order not found.', 404);
      if (o.paymentStatus !== 'paid' && o.paymentStatus !== 'partially_refunded') fail('unpaid', 'Only paid orders are packed.');
      const from = o.fulfilment.status;
      if (!(FULFIL_STEPS[from] || []).includes(step)) fail('step', 'This order cannot move to that step from here.');
      if (step === 'packed') {
        const checked = Array.isArray(body.checked) ? body.checked.map(String) : [];
        const needed = o.lines.reduce((a, l) => a + l.qty, 0);
        if (checked.length < needed) fail('check', `Check every bottle first: ${checked.length} of ${needed} checked.`);
      }
      if (step === 'ready' && o.fulfilment.type !== 'pickup') fail('step', 'Only pickup orders wait at the boutique.');
      if (step === 'with_courier' && o.fulfilment.type !== 'courier') fail('step', 'This is a pickup order.');
      const words = { packed: 'Packed', with_courier: `With the courier${tracking ? ` · tracking ${tracking}` : ''}`, ready: 'Ready for pickup', done: o.fulfilment.type === 'pickup' ? 'Collected' : 'Delivered', to_pack: 'Back to packing' };
      t.merge(`orders/${number}`, {
        fulfilment: Object.assign({}, o.fulfilment, { status: step, tracking: tracking || o.fulfilment.tracking || '', [`${step}At`]: now }),
        history: o.history.concat([{ at: now, what: words[step], by: byName(who) }]),
      });
      audit(t, db, who, 'order.fulfil', number, words[step], { status: from }, { status: step });
      return { status: step };
    });
  }

  /* ================================================================ products, batches and stock */
  async function upsertProduct(db, who, body) {
    need(who, 'upsertProduct');
    const id = productId(body && body.id);
    const patch = {};
    if (body.name !== undefined) patch.name = text(body.name, 60) || fail('name', 'Give the product a name.');
    if (body.number !== undefined) patch.number = text(body.number, 10);
    if (body.family !== undefined) patch.family = text(body.family, 60);
    if (body.sku !== undefined) { patch.sku = text(body.sku, 30).toUpperCase(); if (!/^[A-Z0-9-]{3,30}$/.test(patch.sku)) fail('sku', 'Use letters, numbers and dashes for the SKU, like UB-054-EDP.'); }
    if (body.ean !== undefined) { patch.ean = text(body.ean, 13); if (patch.ean && !validEan(patch.ean)) fail('ean', 'That EAN-13 barcode is not valid. Check the last digit.'); }
    if (body.size !== undefined) patch.size = text(body.size, 20);
    if (body.type !== undefined) patch.type = ['bottle', 'tester', 'gift'].includes(body.type) ? body.type : 'bottle';
    if (body.price !== undefined) { patch.price = fils(body.price, 'The price'); if (patch.price < 100) fail('price', 'The price looks too low.'); }
    if (body.reorderLevel !== undefined) patch.reorderLevel = int(body.reorderLevel, 0, 10000, 'The reorder level');
    if (body.active !== undefined) patch.active = !!body.active;
    return db.run(async t => {
      const p = await t.get(`products/${id}`);
      if (!p && (!patch.name || patch.price === undefined)) fail('new', 'A new product needs a name and a price.');
      if (patch.sku) { const same = await t.find('products', { where: [['sku', '==', patch.sku]], limit: 2 }); if (same.some(x => x.id !== id)) fail('sku', 'Another product already uses this SKU.'); }
      const base = p ? {} : { number: id, type: 'bottle', size: '100 ml', active: true, onHand: 0, reserved: 0, sold: 0, websiteMode: 'auto', reorderLevel: 10, createdAt: db.now() };
      t.merge(`products/${id}`, Object.assign(base, patch, { updatedAt: db.now(), updatedBy: byName(who) }));
      const changed = Object.keys(patch).filter(k => !p || p[k] !== patch[k]);
      if (p && patch.price !== undefined && patch.price !== p.price) move(t, db, { product: id, change: 0, reason: `Price ${aed(p.price)} → ${aed(patch.price)}`, by: byName(who) });
      audit(t, db, who, p ? 'product.update' : 'product.create', id, p ? `Changed ${changed.join(', ') || 'nothing'}` : `Created ${patch.name}`,
        p ? Object.fromEntries(changed.map(k => [k, p[k] === undefined ? null : p[k]])) : null, Object.fromEntries(changed.map(k => [k, patch[k]])));
      return { id };
    });
  }
  function validEan(code) {
    if (!/^\d{13}$/.test(code)) return false;
    const d = code.split('').map(Number);
    const sum = d.slice(0, 12).reduce((a, n, i) => a + n * (i % 2 ? 3 : 1), 0);
    return (10 - (sum % 10)) % 10 === d[12];
  }
  async function setAvailability(db, who, body) {
    need(who, 'setAvailability');
    const id = productId(body && body.product);
    const mode = ['auto', 'hidden', 'soldout'].includes(body && body.mode) ? body.mode : fail('mode', 'Choose Automatic, Hide or Sold out.');
    return db.run(async t => {
      const p = await t.get(`products/${id}`);
      if (!p) fail('product', 'Product not found.', 404);
      t.merge(`products/${id}`, { websiteMode: mode });
      const label = { auto: 'back to automatic', hidden: 'hidden from the website', soldout: 'shown as sold out' }[mode];
      audit(t, db, who, 'availability', id, `${p.number || id} ${p.name} ${label}`, { websiteMode: p.websiteMode || 'auto' }, { websiteMode: mode });
      return { mode };
    });
  }
  async function receiveBatch(db, who, body) {
    need(who, 'receiveBatch');
    const id = productId(body && body.product);
    const batchNo = text(body && body.batchNo, 20).toUpperCase();
    if (!/^[A-Z0-9-]{2,20}$/.test(batchNo)) fail('batch', 'Write the batch number as it is on the label, like 054-B03.');
    const qty = int(body && body.qty, 1, 5000, 'Bottles');
    const madeOn = text(body && body.madeOn, 10);
    if (madeOn && !/^\d{4}-\d{2}-\d{2}$/.test(madeOn)) fail('date', 'Pick the date it was made.');
    const cost = body && body.cost !== undefined && body.cost !== '' && body.cost !== null ? fils(body.cost, 'The cost per bottle') : null;
    if (cost !== null && !seesCost(who.role)) fail('forbidden', 'Only an owner or manager can enter costs.', 403);
    return db.run(async t => {
      const p = await t.get(`products/${id}`);
      if (!p) fail('product', 'Product not found.', 404);
      const batches = await readBatches(t, id);
      if (batches.some(b => b.batchNo === batchNo)) fail('duplicate', `Batch ${batchNo} is already in.`);
      const bid = db.newId();
      const doc = { product: id, sku: p.sku, batchNo, madeOn: madeOn || dayKey(db.now()), received: qty, left: qty, status: 'next', receivedAt: db.now(), receivedBy: byName(who) };
      t.set(`batches/${bid}`, doc);
      if (cost !== null) t.set(`batchCosts/${bid}`, { product: id, batchNo, cost, at: db.now(), by: byName(who) });
      const onHand = writeBatchStates(t, batches.concat([Object.assign({ id: bid }, doc)]), { [bid]: qty });
      t.merge(`products/${id}`, { onHand });
      move(t, db, { product: id, batch: bid, batchNo, change: qty, reason: `Batch ${batchNo} received`, by: byName(who) });
      audit(t, db, who, 'stock.receive', batchNo, `${qty} × ${p.number || id} ${p.name}${cost !== null ? ` at ${aed(cost)} each` : ''}`);
      return { batch: bid, onHand };
    });
  }
  async function adjustStock(db, who, body) {
    need(who, 'adjustStock');
    const bid = text(body && body.batch, 60);
    const change = int(body && body.change, -5000, 5000, 'The change');
    if (!change) fail('zero', 'Enter how many bottles to add or remove.');
    const reason = ADJUST_REASONS[body && body.reason] ? body.reason : fail('reason', 'Choose a reason.');
    const note = text(body && body.note, 200);
    if (reason === 'other' && !note) fail('note', 'Add a short note for “Other”.');
    return db.run(async t => {
      const b = await t.get(`batches/${bid}`);
      if (!b) fail('batch', 'Batch not found.', 404);
      const p = await t.get(`products/${b.product}`);
      const batches = await readBatches(t, b.product);
      const left = (b.left || 0) + change;
      if (left < 0) fail('negative', `Batch ${b.batchNo} has only ${b.left} left.`);
      const onHand = writeBatchStates(t, batches, { [bid]: left });
      if (onHand < (p.reserved || 0)) fail('reserved', `${p.reserved} bottles are held for paid or paying orders. Leave at least that many.`);
      t.merge(`products/${b.product}`, { onHand });
      move(t, db, { product: b.product, batch: bid, batchNo: b.batchNo, change, reason: `${ADJUST_REASONS[reason]}${note ? ` · ${note}` : ''}`, by: byName(who) });
      audit(t, db, who, 'stock.adjust', b.batchNo, `${change > 0 ? '+' : ''}${change} · ${ADJUST_REASONS[reason]}${note ? `: ${note}` : ''}`, { left: b.left }, { left });
      return { left, onHand };
    });
  }
  async function setBatchCost(db, who, body) {
    need(who, 'setBatchCost');
    const bid = text(body && body.batch, 60);
    const cost = fils(body && body.cost, 'The cost per bottle');
    return db.run(async t => {
      const b = await t.get(`batches/${bid}`);
      if (!b) fail('batch', 'Batch not found.', 404);
      const was = await t.get(`batchCosts/${bid}`);
      t.set(`batchCosts/${bid}`, { product: b.product, batchNo: b.batchNo, cost, at: db.now(), by: byName(who) });
      audit(t, db, who, 'stock.cost', b.batchNo, `Cost per bottle ${aed(cost)}`, { cost: was ? was.cost : null }, { cost });
      return { cost };
    });
  }

  /* ================================================================ customers */
  async function addCustomerNote(db, who, body) {
    need(who, 'addCustomerNote');
    const id = text(body && body.customer, 60);
    const note = text(body && body.note, 400);
    if (!note) fail('note', 'Write the note first.');
    return db.run(async t => {
      const c = await t.get(`customers/${id}`);
      if (!c) fail('customer', 'Customer not found.', 404);
      t.merge(`customers/${id}`, { notes: (c.notes || []).concat([{ at: db.now(), by: byName(who), text: note }]).slice(-50) });
      audit(t, db, who, 'customer.note', id, 'Added a note');
      return { ok: true };
    });
  }
  async function setConsent(db, who, body) {
    need(who, 'setConsent');
    const id = text(body && body.customer, 60);
    const channel = ['email', 'whatsapp', 'sms'].includes(body && body.channel) ? body.channel : fail('channel', 'Choose email or WhatsApp.');
    return db.run(async t => {
      const c = await t.get(`customers/${id}`);
      if (!c) fail('customer', 'Customer not found.', 404);
      writeCustomer(t, db, c, id, { source: `changed by ${byName(who)}`, consents: { [channel]: !!body.agreed } }, null, null);
      audit(t, db, who, 'customer.consent', id, `${channel} ${body.agreed ? 'agreed' : 'withdrawn'}`);
      return { ok: true };
    });
  }

  /* ================================================================ money */
  async function addExpense(db, who, body) {
    need(who, 'addExpense');
    const amount = fils(body && body.amount, 'The amount');
    if (!amount) fail('amount', 'Enter the amount.');
    const category = EXPENSE_CATEGORIES.includes(body && body.category) ? body.category : 'Other';
    const date = /^\d{4}-\d{2}-\d{2}$/.test(String(body && body.date)) ? body.date : dayKey(db.now());
    const note = text(body && body.note, 200);
    return db.run(async t => {
      const day = await t.get(`dailyTotals/${date}`);
      const totals = {}; if (day) totals[date] = day;
      const id = db.newId();
      t.set(`expenses/${id}`, { date, category, amount, note, receipt: text(body && body.receipt, 300), by: byName(who), at: db.now() });
      addDaily(t, totals, Date.parse(date + 'T08:00:00Z'), { expenses: amount });
      audit(t, db, who, 'expense.add', id, `${category} ${aed(amount)}${note ? ` · ${note}` : ''}`);
      return { id };
    });
  }
  async function deleteExpense(db, who, body) {
    need(who, 'deleteExpense');
    const id = text(body && body.id, 60);
    return db.run(async t => {
      const e = await t.get(`expenses/${id}`);
      if (!e) fail('expense', 'Expense not found.', 404);
      const day = await t.get(`dailyTotals/${e.date}`);
      const totals = {}; if (day) totals[e.date] = day;
      t.del(`expenses/${id}`);
      addDaily(t, totals, Date.parse(e.date + 'T08:00:00Z'), { expenses: -e.amount });
      audit(t, db, who, 'expense.delete', id, `${e.category} ${aed(e.amount)}`, { amount: e.amount }, null);
      return { ok: true };
    });
  }

  /* ================================================================ team, settings, notifications */
  async function inviteMember(db, who, body, extra) {
    need(who, 'inviteMember');
    const email = cleanEmail(body && body.email) || fail('email', 'Enter their email address.');
    const name = text(body && body.name, 60) || fail('name', 'Enter their name.');
    const role = ROLES.includes(body && body.role) ? body.role : fail('role', 'Choose a role.');
    const uid = (extra && extra.uid) || 'u' + hashId(email);
    return db.run(async t => {
      const same = await t.find('users', { where: [['email', '==', email]], limit: 1 });
      if (same.length && same[0].active !== false) fail('exists', 'This person is already on the team.');
      t.set(`users/${uid}`, { name, email, role, phone: text(body.phone, 20), active: true, status: 'invited', invitedAt: db.now(), addedBy: byName(who) });
      audit(t, db, who, 'team.invite', email, `Invited ${name} as ${ROLE_LABEL[role]}`);
      return { uid };
    });
  }
  async function setRole(db, who, body) {
    need(who, 'setRole');
    const uid = text(body && body.uid, 128);
    const role = ROLES.includes(body && body.role) ? body.role : fail('role', 'Choose a role.');
    return db.run(async t => {
      const u = await t.get(`users/${uid}`);
      if (!u) fail('user', 'Not on the team.', 404);
      if (u.role === 'owner' && role !== 'owner') {
        const owners = await t.find('users', { where: [['role', '==', 'owner']] });
        if (owners.filter(x => x.active !== false).length <= 1) fail('last_owner', 'UBANI needs at least one owner.');
      }
      t.merge(`users/${uid}`, { role, phone: body.phone !== undefined ? text(body.phone, 20) : (u.phone || '') });
      audit(t, db, who, 'team.role', u.email, `${u.name}: ${ROLE_LABEL[u.role]} → ${ROLE_LABEL[role]}`, { role: u.role }, { role });
      return { ok: true };
    });
  }
  async function disableMember(db, who, body) {
    need(who, 'disableMember');
    const uid = text(body && body.uid, 128);
    const active = body && body.active === true;
    return db.run(async t => {
      const u = await t.get(`users/${uid}`);
      if (!u) fail('user', 'Not on the team.', 404);
      if (uid === who.uid && !active) fail('self', 'You cannot turn off your own login.');
      if (u.role === 'owner' && !active) {
        const owners = await t.find('users', { where: [['role', '==', 'owner']] });
        if (owners.filter(x => x.active !== false).length <= 1) fail('last_owner', 'UBANI needs at least one owner.');
      }
      t.merge(`users/${uid}`, { active, status: active ? 'active' : 'off' });
      audit(t, db, who, active ? 'team.enable' : 'team.disable', u.email, `${u.name}: login ${active ? 'turned on' : 'turned off'}`);
      return { ok: true };
    });
  }
  async function updateSettings(db, who, body) {
    need(who, 'updateSettings');
    const patch = {};
    if (body.tradingName !== undefined) patch.tradingName = text(body.tradingName, 60) || 'UBANI';
    if (body.whatsapp !== undefined) patch.whatsapp = body.whatsapp ? cleanPhone(body.whatsapp).replace('+', '') : '';
    if (body.courierFee !== undefined) patch.courierFee = fils(body.courierFee, 'The courier fee');
    if (body.vatRate !== undefined) patch.vatRate = int(body.vatRate, 0, 20, 'The VAT rate');
    if (body.trn !== undefined) { patch.trn = text(body.trn, 15); if (patch.trn && !/^\d{15}$/.test(patch.trn)) fail('trn', 'A UAE TRN has 15 digits.'); }
    if (body.gs1Prefix !== undefined) patch.gs1Prefix = text(body.gs1Prefix, 12);
    if (body.orderPrefix !== undefined) patch.orderPrefix = text(body.orderPrefix, 6) || 'UB-';
    if (body.alerts !== undefined) patch.alerts = { lowStock: !!body.alerts.lowStock, nightlySummary: !!body.alerts.nightlySummary, lateHours: int(body.alerts.lateHours || 24, 1, 168, 'Hours') };
    if (body.notifyRoles !== undefined) {
      patch.notifyRoles = {};
      for (const k of Object.keys(DEFAULT_SETTINGS.notifyRoles)) patch.notifyRoles[k] = (body.notifyRoles[k] || DEFAULT_SETTINGS.notifyRoles[k]).filter(r => ROLES.includes(r));
    }
    return db.run(async t => {
      const before = await readSettings(t);
      const changed = Object.keys(patch).filter(k => JSON.stringify(before[k]) !== JSON.stringify(patch[k]));
      if (!changed.length) return before;
      t.merge('settings/store', patch);
      audit(t, db, who, 'settings', 'store', `Changed ${changed.join(', ')}`,
        Object.fromEntries(changed.map(k => [k, before[k] === undefined ? null : before[k]])), Object.fromEntries(changed.map(k => [k, patch[k]])));
      return Object.assign({}, before, patch);
    });
  }
  async function markRead(db, who, body) {
    need(who, 'markRead');
    return db.run(async t => {
      const ids = body && body.id ? [text(body.id, 60)] : (await t.find('notifications', {})).filter(n => (n.roles || []).includes(who.role) && !(n.readBy || {})[who.uid]).map(n => n.id).slice(0, 200);
      const docs = []; for (const id of ids) docs.push(await t.get(`notifications/${id}`));
      docs.forEach((n, i) => { if (n) t.merge(`notifications/${ids[i]}`, { readBy: Object.assign({}, n.readBy, { [who.uid]: db.now() }) }); });
      return { read: ids.length };
    });
  }

  // a nightly check: orders paid but not packed for too long
  async function lateOrders(db) {
    return db.run(async t => {
      const settings = await readSettings(t);
      const list = await t.find('orders', { where: [['fulfilment.status', '==', 'to_pack']] });
      const limit = db.now() - (settings.alerts.lateHours || 24) * 3600e3;
      const late = list.filter(o => o.paidAt && o.paidAt < limit && !o.lateNotified);
      for (const o of late) t.merge(`orders/${o.id}`, { lateNotified: true });
      if (late.length) notify(t, db, settings, 'late', null, `${late.length} order${late.length > 1 ? 's' : ''} waiting over ${settings.alerts.lateHours} h`, late.map(o => o.id).join(', '), 'Fulfil.html');
      return late.length;
    });
  }

  /* ================================================================ starting data for a new shop */
  function starterProducts() {
    return [
      { id: '001', number: '001', name: 'The Origin', family: 'Aromatic fougère', sku: 'UB-001-EDP', ean: '6291100000012', size: '100 ml', type: 'bottle', price: 29900, reorderLevel: 20 },
      { id: '054', number: '054', name: 'The Essence', family: 'Amber floral', sku: 'UB-054-EDP', ean: '6291100000548', size: '100 ml', type: 'bottle', price: 29900, reorderLevel: 20 },
      { id: '249', number: '249', name: 'The Legacy', family: 'Leather', sku: 'UB-249-EDP', ean: '6291100002498', size: '100 ml', type: 'bottle', price: 29900, reorderLevel: 20 },
    ].map(p => Object.assign(p, { active: true, onHand: 0, reserved: 0, sold: 0, websiteMode: 'auto' }));
  }

  return {
    // permissions
    ROLES, ROLE_LABEL, ROLE_NOTE, MODULES, ACCESS, CAN, DISCOUNT_LIMIT, canOpen, seesCost,
    // fixed lists
    DELIVERY, HOLD_MINUTES, ADJUST_REASONS, EXPENSE_CATEGORIES, DEFAULT_SETTINGS, WEBSITE_LABEL,
    // helpers the screens share
    RuleError, aed, vatIn, dayKey, monthKey, cleanPhone, cleanEmail, customerKey, websiteState, availableOf, validEan, shortName, firstName,
    // website
    catalog, startCheckout, attachSession, releaseOrder, releaseExpired, paymentSucceeded, refundRecorded, orderForSession, subscribe, unsubscribe,
    // staff actions (all take (db, who, body))
    actions: { posSale, posReturn, openRegister, closeRegister, cancelOrder, fulfil, setAvailability, upsertProduct, receiveBatch, adjustStock,
      setBatchCost, addCustomerNote, setConsent, addExpense, deleteExpense, inviteMember, setRole, disableMember, updateSettings, markRead },
    lateOrders, starterProducts,
  };
});
