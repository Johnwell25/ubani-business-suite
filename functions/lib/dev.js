/* Practice mode for the local emulators only (index.js never loads this on the live site).
   It stands in for Stripe's payment page so the whole flow can be tried without money:
   bag -> /api/checkout -> /api/dev/pay -> signed webhook -> order saved -> /order page. */
const Stripe = require('stripe');
const crypto = require('crypto');

function fakeStripe(db, apiUrl) {
  return {
    refunds: {
      // practice refund: nothing leaves anyone's card
      async create(params) { return { id: `re_test_${crypto.randomBytes(8).toString('hex')}`, amount: params.amount, status: 'succeeded' }; },
    },
    checkout: {
      sessions: {
        async create(params) {
          const id = `cs_test_${crypto.randomBytes(12).toString('hex')}`;
          await db.collection('devSessions').doc(id).set({ params: JSON.parse(JSON.stringify(params)) });
          return { id, url: `${apiUrl}/api/dev/pay?session_id=${id}` };
        },
      },
    },
  };
}

async function pay(db, query, webhookSecret, deliver) {
  const id = String(query.session_id || '');
  const snap = await db.collection('devSessions').doc(id).get();
  if (!snap.exists) throw new Error('unknown practice session');
  const p = snap.data().params;
  const sub = p.line_items.reduce((a, l) => a + l.price_data.unit_amount * l.quantity, 0);
  const ship = p.shipping_options && p.shipping_options[0] ? p.shipping_options[0].shipping_rate_data.fixed_amount.amount : 0;
  const discount = query.code === 'WELCOME10' ? Math.round(sub * 0.1) : 0;
  const session = {
    id, object: 'checkout.session', payment_status: 'paid', currency: 'aed', payment_intent: `pi_test_${id.slice(-8)}`,
    amount_subtotal: sub, amount_total: sub - discount + ship,
    total_details: { amount_discount: discount, amount_shipping: ship },
    shipping_cost: { amount_total: ship },
    metadata: p.metadata,
    customer_details: { name: query.name || 'Test Customer', email: query.email || 'test@example.com', phone: '+971500000000' },
    collected_information: p.shipping_address_collection
      ? { shipping_details: { name: query.name || 'Test Customer', address: { line1: 'Practice street 1', city: 'Dubai', country: 'AE' } } }
      : null,
  };
  const payload = JSON.stringify({ id: `evt_test_${id.slice(-10)}`, object: 'event', type: 'checkout.session.completed', data: { object: session } });
  const sig = Stripe.webhooks.generateTestHeaderString({ payload, secret: webhookSecret });
  await deliver(payload, sig);
  return p.success_url.replace('{CHECKOUT_SESSION_ID}', id);
}

module.exports = { fakeStripe, pay };
