// The business rules, tested on the in-memory database (no emulator needed): node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const R = require('../functions/core/rules');
const MemoryDb = require('../functions/core/memory-db');

const owner = { uid: 'u-owner', name: 'Owner', role: 'owner' };
const manager = { uid: 'u-man', name: 'Manager', role: 'manager' };
const sales = { uid: 'u-sales', name: 'Aisha', role: 'sales' };
const stock = { uid: 'u-stock', name: 'Stock lead', role: 'stock' };
const marketing = { uid: 'u-mkt', name: 'Marketing', role: 'marketing' };
const A = R.actions;

async function shop() {
  let now = Date.parse('2026-12-13T06:00:00Z');
  const db = MemoryDb.create({ clock: () => now });
  db.tick = ms => { now += ms; };
  for (const p of R.starterProducts()) { const { id, ...d } = p; db.put(`products/${id}`, d); }
  db.put('users/u-owner', { name: 'Owner', email: 'owner@ubani.example', role: 'owner', active: true });
  db.put('settings/store', { whatsapp: '971500000000' });
  await A.receiveBatch(db, stock, { product: '054', batchNo: '054-B01', qty: 3, madeOn: '2026-11-01' });
  await A.receiveBatch(db, stock, { product: '054', batchNo: '054-B02', qty: 40, madeOn: '2026-11-20' });
  await A.receiveBatch(db, stock, { product: '249', batchNo: '249-B02', qty: 25, madeOn: '2026-11-15' });
  await A.receiveBatch(db, manager, { product: '001', batchNo: '001-B01', qty: 64, madeOn: '2026-11-02', cost: 85 });
  return db;
}
const checkout = (db, items, extra = {}) => R.startCheckout(db, Object.assign({ items, delivery: 'courier', terms: { accepted: true, version: '12 Dec 2026' } }, extra));
const pay = (db, order, extra = {}) => R.paymentSucceeded(db, Object.assign({ eventId: `evt_${order}`, order, customer: { name: 'Hessa Mohammed', email: 'hessa@example.com', phone: '050 000 0202' }, paymentIntent: `pi_${order}` }, extra));
const product = (db, id) => db.doc(`products/${id}`);

test('the website catalogue shows price, stock state and the WhatsApp number', async () => {
  const db = await shop();
  const c = await R.catalog(db);
  assert.equal(c.products.length, 3);
  const p054 = c.products.find(p => p.id === '054');
  assert.deepEqual([p054.price, p054.available, p054.low, p054.state], [29900, true, false, 'in_stock']);
  assert.equal(c.whatsapp, '971500000000');
  assert.equal(c.delivery.courierFee, 2500);
});

test('checkout holds bottles, refuses more than can be sold, and needs the terms box', async () => {
  const db = await shop();
  await assert.rejects(R.startCheckout(db, { items: [{ id: '054', qty: 1 }], delivery: 'courier' }), /agree to the terms/);
  const o = await checkout(db, [{ id: '249', qty: 2 }]);
  assert.equal(o.number, 'UB-1001');
  assert.equal(o.total, 2 * 29900 + 2500);
  assert.equal(product(db, '249').reserved, 2);
  await checkout(db, [{ id: '249', qty: 9 }]);
  await checkout(db, [{ id: '249', qty: 9 }]);
  await assert.rejects(checkout(db, [{ id: '249', qty: 9 }]), e => e.code === 'stock' && /Only 5 left/.test(e.message));
  await assert.rejects(checkout(db, [{ id: '249', qty: 11 }]), e => e.code === 'bad_number' || e.code === 'too_many');
});

test('a paid order takes bottles from the oldest batch, updates the customer, totals and alerts, once', async () => {
  const db = await shop();
  const o = await checkout(db, [{ id: '054', qty: 5 }], { gift: { is: true, message: 'Happy birthday' } });
  const r = await pay(db, o.number);
  assert.equal(r.order, 'UB-1001');
  const saved = db.doc('orders/UB-1001');
  assert.equal(saved.paymentStatus, 'paid');
  assert.equal(saved.fulfilment.status, 'to_pack');
  assert.deepEqual(saved.lines[0].batches.map(b => [b.batchNo, b.qty]), [['054-B01', 3], ['054-B02', 2]]);
  const p = product(db, '054');
  assert.deepEqual([p.onHand, p.reserved, p.sold], [38, 0, 5]);
  const batches = db.all('batches', { where: [['product', '==', '054']], orderBy: [['madeOn', 'asc']] });
  assert.deepEqual(batches.map(b => [b.left, b.status]), [[0, 'empty'], [38, 'selling']]);
  const cust = db.all('customers')[0];
  assert.equal(cust.phone, '+971500000202');
  assert.equal(cust.orders, 1);
  assert.equal(cust.spend, 5 * 29900 + 2500);
  const day = db.all('dailyTotals')[0];
  assert.deepEqual([day.orders, day.website, day.bottles, day.newCustomers], [1, 1, 5, 1]);
  assert.ok(db.all('notifications').some(n => n.kind === 'newOrder' && n.roles.includes('sales')));
  const again = await pay(db, o.number);
  assert.equal(again.duplicate, true);
  assert.equal(product(db, '054').sold, 5);
});

test('unpaid checkouts give their bottles back when they expire', async () => {
  const db = await shop();
  await checkout(db, [{ id: '001', qty: 4 }]);
  assert.equal(product(db, '001').reserved, 4);
  db.tick(31 * 60e3);
  assert.equal(await R.releaseExpired(db), 1);
  assert.equal(product(db, '001').reserved, 0);
  assert.equal(db.doc('orders/UB-1001').paymentStatus, 'expired');
});

test('the counter: discount limits, reasons, register totals and low stock', async () => {
  const db = await shop();
  await assert.rejects(A.posSale(db, sales, { lines: [{ product: '249', qty: 1 }], payment: 'cash', discountPct: 20, discountReason: 'friend' }), /up to 15%/);
  await assert.rejects(A.posSale(db, sales, { lines: [{ product: '249', qty: 1 }], payment: 'cash', discountPct: 10 }), /reason/);
  await assert.rejects(A.posSale(db, stock, { lines: [{ product: '249', qty: 1 }], payment: 'cash' }), e => e.status === 403);
  await A.openRegister(db, sales, { float: 500 });
  const s = await A.posSale(db, sales, { lines: [{ product: '249', qty: 5 }], payment: 'cash', discountPct: 10, discountReason: 'Launch week', customer: { phone: '0500000201', name: 'Mariam Ali' }, consent: { email: true } });
  assert.equal(s.id, 'C-0001');
  assert.equal(s.total, Math.round(5 * 29900 * 0.9));
  const reg = db.all('registers')[0];
  assert.equal(reg.cashSales, s.total);
  assert.equal(reg.float, 50000);
  const cust = db.doc('customers/p971500000201');
  assert.equal(cust.consents.email.agreed, true);
  assert.equal(product(db, '249').onHand, 20);
  assert.ok(db.all('notifications').some(n => n.kind === 'lowStock'), 'low stock alert at the reorder level');
});

test('returns: the line rule, who may give credit or money back, and spending the credit', async () => {
  const db = await shop();
  const o = await checkout(db, [{ id: '054', qty: 2 }]);
  await pay(db, o.number);
  await assert.rejects(A.posReturn(db, sales, { order: o.number, product: '054', aboveLine: false, outcome: 'credit' }), /Below the line/);
  await assert.rejects(A.posReturn(db, sales, { order: o.number, product: '054', aboveLine: true, outcome: 'refund', refundMethod: 'cash' }), /manager/);
  const ret = await A.posReturn(db, sales, { order: o.number, product: '054', aboveLine: true, outcome: 'credit', bottleTo: 'tester' });
  assert.equal(ret.number, 'R-001');
  assert.equal(ret.amount, 29900);
  const cust = db.all('customers')[0];
  assert.equal(cust.credit, 29900);
  await assert.rejects(A.posSale(db, sales, { lines: [{ product: '054', qty: 2 }], payment: 'store_credit', customer: { phone: '050 000 0202' } }), /Not enough store credit/);
  const spend = await A.posSale(db, sales, { lines: [{ product: '001', qty: 1 }], payment: 'store_credit', customer: { phone: '050 000 0202' } });
  assert.equal(spend.paymentStatus, 'paid');
  assert.equal(db.all('customers')[0].credit, 0);
  await A.posReturn(db, manager, { order: o.number, product: '054', aboveLine: false, outcome: 'none' });
  await assert.rejects(A.posReturn(db, manager, { order: o.number, product: '054', aboveLine: true, outcome: 'credit' }), /already come back/);
});

test('closing the register: a difference needs a note', async () => {
  const db = await shop();
  await A.openRegister(db, sales, { float: 500 });
  await A.posSale(db, sales, { lines: [{ product: '001', qty: 1 }], payment: 'cash' });
  assert.equal(db.all('dailyTotals')[0].cogs, 8500, 'the cost of the bottle sold comes from its batch');
  assert.equal(db.all('batches').some(b => 'cost' in b), false, 'costs never sit on the batch record');
  await assert.rejects(A.closeRegister(db, sales, { counted: 790 }), /Add a note/);
  const r = await A.closeRegister(db, sales, { counted: 790, note: 'Gave change twice' });
  assert.equal(r.difference, -900);
  await assert.rejects(A.posSale(db, sales, { lines: [{ product: '001', qty: 1 }], payment: 'cash' }), /register is closed/);
});

test('fulfilment: every bottle checked before packed; pickup and courier paths', async () => {
  const db = await shop();
  const a = await checkout(db, [{ id: '249', qty: 2 }], { delivery: 'pickup' });
  await pay(db, a.number);
  await assert.rejects(A.fulfil(db, sales, { order: a.number, step: 'packed', checked: ['249'] }), /1 of 2 checked/);
  await A.fulfil(db, sales, { order: a.number, step: 'packed', checked: ['249', '249'] });
  await assert.rejects(A.fulfil(db, sales, { order: a.number, step: 'with_courier' }), /pickup order/);
  await A.fulfil(db, sales, { order: a.number, step: 'ready' });
  await A.fulfil(db, sales, { order: a.number, step: 'done' });
  assert.equal(db.doc(`orders/${a.number}`).fulfilment.status, 'done');
  await assert.rejects(A.fulfil(db, marketing, { order: a.number, step: 'packed' }), e => e.status === 403);
});

test('cancelling a paid order puts the bottles back in the same batch', async () => {
  const db = await shop();
  const o = await checkout(db, [{ id: '054', qty: 4 }]);
  await pay(db, o.number, { paymentIntent: '' });
  await assert.rejects(A.cancelOrder(db, sales, { order: o.number, reason: 'Changed mind' }), e => e.status === 403);
  await A.cancelOrder(db, manager, { order: o.number, reason: 'Customer asked' });
  const b = db.all('batches', { where: [['product', '==', '054']], orderBy: [['madeOn', 'asc']] });
  assert.deepEqual(b.map(x => x.left), [3, 40]);
  assert.equal(product(db, '054').onHand, 43);
  assert.equal(db.doc(`orders/${o.number}`).paymentStatus, 'refunded');
});

test('stock changes need a reason and cannot dip below held bottles', async () => {
  const db = await shop();
  const b = db.all('batches', { where: [['batchNo', '==', '249-B02']] })[0];
  await assert.rejects(A.adjustStock(db, stock, { batch: b.id, change: -2 }), /reason/);
  await A.adjustStock(db, stock, { batch: b.id, change: -2, reason: 'damaged' });
  assert.equal(product(db, '249').onHand, 23);
  await checkout(db, [{ id: '249', qty: 5 }]);
  await assert.rejects(A.adjustStock(db, stock, { batch: b.id, change: -20, reason: 'count' }), /held/);
  await assert.rejects(A.receiveBatch(db, stock, { product: '249', batchNo: '249-B09', qty: 10, cost: 90 }), /owner or manager/);
  await assert.rejects(A.receiveBatch(db, stock, { product: '249', batchNo: '249-B02', qty: 10 }), /already in/);
});

test('website availability: hide, sold out, and back to automatic', async () => {
  const db = await shop();
  await A.setAvailability(db, stock, { product: '001', mode: 'hidden' });
  await A.setAvailability(db, stock, { product: '054', mode: 'soldout' });
  let c = await R.catalog(db);
  assert.deepEqual(c.products.map(p => [p.id, p.available]), [['054', false], ['249', true]]);
  await A.setAvailability(db, stock, { product: '001', mode: 'auto' });
  c = await R.catalog(db);
  assert.equal(c.products.length, 3);
  await assert.rejects(A.setAvailability(db, sales, { product: '001', mode: 'hidden' }), e => e.status === 403);
});

test('products: price changes are logged, barcodes are checked', async () => {
  const db = await shop();
  await assert.rejects(A.upsertProduct(db, manager, { id: '054', ean: '6291100000549' }), /EAN-13/);
  await A.upsertProduct(db, manager, { id: '054', price: 319 });
  assert.equal(product(db, '054').price, 31900);
  assert.ok(db.all('stockMovements').some(m => /299 → AED 319/.test(m.reason)));
  assert.ok(db.all('auditLog').some(a => a.action === 'product.update' && a.before.price === 29900));
  await assert.rejects(A.upsertProduct(db, stock, { id: '054', price: 1 }), e => e.status === 403);
});

test('newsletter needs the box ticked; team keeps at least one owner', async () => {
  const db = await shop();
  await assert.rejects(R.subscribe(db, { email: 'a@b.co' }), /Tick the box/);
  await R.subscribe(db, { email: 'A@B.co', consent: true });
  const c = db.all('customers')[0];
  assert.equal(c.email, 'a@b.co');
  assert.equal(c.consents.email.agreed, true);
  assert.equal(db.all('consents').length, 1);
  await assert.rejects(A.setRole(db, owner, { uid: 'u-owner', role: 'sales' }), /at least one owner/);
  await assert.rejects(A.inviteMember(db, manager, { email: 'x@ubani.example', name: 'X', role: 'sales' }), e => e.status === 403);
  const inv = await A.inviteMember(db, owner, { email: 'aisha@ubani.example', name: 'Aisha', role: 'sales' });
  assert.ok(db.doc(`users/${inv.uid}`));
});

test('every staff action leaves an audit line', async () => {
  const db = await shop();
  const before = db.all('auditLog').length;
  await A.updateSettings(db, owner, { whatsapp: '050 000 0999', courierFee: 30 });
  assert.equal(db.doc('settings/store').whatsapp, '971500000999');
  assert.equal(db.doc('settings/store').courierFee, 3000);
  assert.equal(db.all('auditLog').length, before + 1);
});
