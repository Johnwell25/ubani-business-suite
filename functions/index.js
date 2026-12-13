/* UBANI Business Suite: the server (Firebase Cloud Functions, Doha region, me-central1).
   One HTTPS function serves every /api/* route; Firebase Hosting forwards them here.

   For the website (only from the addresses in ALLOWED_ORIGINS):
     GET  /api/catalog          prices, what can be sold, courier fee, WhatsApp number
     POST /api/checkout         holds the bottles and opens Stripe Checkout
     GET  /api/order            what the thank-you page may show
     POST /api/subscribe        newsletter sign-up, only with the box ticked
     POST /api/unsubscribe
   For Stripe:
     POST /api/stripe-webhook   paid, failed, expired, refunded (signature checked, each event used once)
   For the Business Suite (signed-in staff, two-step verification, role checked by the rules):
     POST /api/admin/<action>   posSale, posReturn, receiveBatch, fulfil, ... (see core/rules.js)

   Every business decision lives in core/rules.js, which the Suite's practice mode also runs. */
const { onRequest } = require('firebase-functions/v2/https');
const { onSchedule } = require('firebase-functions/v2/scheduler');
const { defineSecret, defineString, defineBoolean } = require('firebase-functions/params');
const logger = require('firebase-functions/logger');
const { initializeApp } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');
const { getAuth } = require('firebase-admin/auth');
const Stripe = require('stripe');
const R = require('./core/rules');
const { firestoreDb } = require('./adapters/firestore-db');
const mail = require('./lib/mail');
const dev = require('./lib/dev');

initializeApp();
const fs = getFirestore();
const db = firestoreDb(fs);
const auth = getAuth();

const STRIPE_SECRET_KEY = defineSecret('STRIPE_SECRET_KEY');
const STRIPE_WEBHOOK_SECRET = defineSecret('STRIPE_WEBHOOK_SECRET');
const RESEND_API_KEY = defineSecret('RESEND_API_KEY');
const SITE_URL = defineString('SITE_URL', { default: 'https://ubani.ae' });
const SUITE_URL = defineString('SUITE_URL', { default: 'https://suite.ubani.ae' });
const ALLOWED_ORIGINS = defineString('ALLOWED_ORIGINS', { default: 'https://ubani.ae,https://www.ubani.ae' });
const MAIL_FROM = defineString('MAIL_FROM', { default: 'UBANI <orders@ubani.ae>' });
const REQUIRE_MFA = defineBoolean('REQUIRE_MFA', { default: true });
const SEND_CUSTOMER_EMAILS = defineBoolean('SEND_CUSTOMER_EMAILS', { default: false });   // on hold for launch

const REGION = 'me-central1';
const EMULATOR = process.env.FUNCTIONS_EMULATOR === 'true';
let stripeClient;
const stripe = () => {
  const key = STRIPE_SECRET_KEY.value();
  // practice mode: only on the local emulators with the placeholder key; no real Stripe call, no money
  if (EMULATOR && key === 'sk_test_emulator') return dev.fakeStripe(fs, process.env.PRACTICE_API_URL || 'http://localhost:5000');
  if (!key || key === 'none') throw new R.RuleError('stripe_off', 'Card payments are not connected yet.', 503);
  return (stripeClient ||= new Stripe(key));
};

/* ---------------------------------------------------------------- who is calling */
async function signedInStaff(req) {
  const m = /^Bearer (.+)$/.exec(req.get('authorization') || '');
  if (!m) throw new R.RuleError('auth', 'Sign in again.', 401);
  let tok;
  try { tok = await auth.verifyIdToken(m[1], true); } catch { throw new R.RuleError('auth', 'Your session ended. Sign in again.', 401); }
  if (REQUIRE_MFA.value() && !tok.firebase?.sign_in_second_factor) throw new R.RuleError('mfa', 'Two-step verification is required.', 403);
  const s = await fs.collection('users').doc(tok.uid).get();
  if (!s.exists) throw new R.RuleError('forbidden', 'This account is not on the team.', 403);
  const u = s.data();
  if (u.active === false) throw new R.RuleError('forbidden', 'This login has been turned off.', 403);
  if (u.status === 'invited') await s.ref.update({ status: 'active' });
  await s.ref.update({ lastActive: Date.now() }).catch(() => {});
  return { uid: tok.uid, email: tok.email || u.email || '', name: u.name || tok.email, role: u.role, active: true };
}

/* a small per-instance brake on public endpoints */
const hits = new Map();
function slowDown(req, limit = 20) {
  const ip = (req.get('x-forwarded-for') || req.ip || '').split(',')[0].trim();
  const now = Date.now(), rec = hits.get(ip) || { n: 0, t: now };
  if (now - rec.t > 60_000) { rec.n = 0; rec.t = now; }
  rec.n += 1; hits.set(ip, rec);
  if (rec.n > limit) throw new R.RuleError('slow_down', 'Too many tries. Wait a minute and try again.', 429);
}

/* ---------------------------------------------------------------- website checkout: hold, then open Stripe */
async function checkout(body) {
  const o = await R.startCheckout(db, body);
  try {
    const session = await stripe().checkout.sessions.create({
      mode: 'payment',
      currency: 'aed',
      client_reference_id: o.number,
      metadata: { order: o.number },
      payment_intent_data: { metadata: { order: o.number } },
      line_items: o.lines.map(l => ({ quantity: l.qty, price_data: { currency: 'aed', unit_amount: l.price, product_data: { name: `UBANI ${l.number} ${l.name}`, description: '100 ml eau de parfum' } } })),
      shipping_options: [{ shipping_rate_data: { type: 'fixed_amount', display_name: o.delivery.label, fixed_amount: { amount: o.deliveryFee, currency: 'aed' } } }],
      ...(o.fulfilment.type === 'courier' ? { shipping_address_collection: { allowed_countries: ['AE'] } } : {}),
      phone_number_collection: { enabled: true },
      allow_promotion_codes: true,   // codes are made in Stripe
      expires_at: Math.floor(Date.now() / 1000) + R.HOLD_MINUTES * 60,
      success_url: `${SITE_URL.value()}/order.html?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${SITE_URL.value()}/#bag`,
    });
    await R.attachSession(db, o.number, session.id);
    return { url: session.url, order: o.number };
  } catch (e) {
    await R.releaseOrder(db, o.number, 'expired').catch(() => {});
    if (e instanceof R.RuleError) throw e;
    logger.error('stripe session failed', { order: o.number, error: e.message });
    throw new R.RuleError('stripe', 'The payment page did not open. Try again in a moment.', 502);
  }
}

async function handleStripeEvent(event) {
  const obj = event.data.object;
  switch (event.type) {
    case 'checkout.session.completed':
    case 'checkout.session.async_payment_succeeded': {
      if (obj.payment_status !== 'paid') return { waiting: true };
      const ship = obj.collected_information?.shipping_details || obj.shipping_details || null;
      const r = await R.paymentSucceeded(db, {
        eventId: event.id, sessionId: obj.id, order: obj.metadata?.order || obj.client_reference_id,
        amountTotal: obj.amount_total, discount: obj.total_details?.amount_discount || 0,
        paymentIntent: typeof obj.payment_intent === 'string' ? obj.payment_intent : obj.payment_intent?.id || '',
        method: 'card', customer: obj.customer_details || {},
        shipping: ship ? { name: ship.name || '', address: ship.address || null } : null,
      });
      if (r.record && SEND_CUSTOMER_EMAILS.value()) {
        await mail.orderConfirmation({ apiKey: RESEND_API_KEY.value(), from: MAIL_FROM.value() }, r.record)
          .catch(e => logger.warn('confirmation email failed', { order: r.order, error: e.message }));
      }
      return { order: r.order, duplicate: !!r.duplicate };
    }
    case 'checkout.session.async_payment_failed':
      return R.releaseOrder(db, obj.metadata?.order || obj.client_reference_id, 'payment_failed', event.id);
    case 'checkout.session.expired':
      return R.releaseOrder(db, obj.metadata?.order || obj.client_reference_id, 'expired', event.id);
    case 'charge.refunded':
      return R.refundRecorded(db, { eventId: event.id, paymentIntent: obj.payment_intent, amountRefunded: obj.amount_refunded });
    default:
      return { ignored: event.type };
  }
}

/* ---------------------------------------------------------------- staff actions that also touch Stripe or sign-in */
async function staffAction(name, who, body) {
  const act = R.actions[name];
  if (name === 'posReturn' && body.outcome === 'refund' && (body.refundMethod || 'original') === 'original') {
    const o = (await fs.collection('orders').doc(String(body.order || '')).get()).data();
    const line = o && (o.lines || []).find(l => l.product === body.product);
    const left = line ? line.qty - ((o.returned || {})[body.product] || 0) : 0;
    // only refund in Stripe when the rules would accept this return
    if (o && line && left > 0 && ['paid', 'partially_refunded'].includes(o.paymentStatus) && o.channel === 'website' && o.paymentIntent && ['owner', 'manager'].includes(who.role)) {
      const share = o.subtotal ? (o.subtotal - (o.discount || 0)) / o.subtotal : 1;
      if (line) {
        const refund = await stripe().refunds.create({ payment_intent: o.paymentIntent, amount: Math.round(line.price * share), metadata: { order: o.number || body.order, return: 'counter' } });
        body.stripeRefundId = refund.id;
      }
    }
  }
  if (name === 'cancelOrder' && ['owner', 'manager'].includes(who.role)) {
    const o = (await fs.collection('orders').doc(String(body.order || '')).get()).data();
    if (o && o.paymentStatus === 'paid' && o.channel === 'website' && o.paymentIntent && !['with_courier', 'done', 'cancelled'].includes(o.fulfilment?.status) && String(body.reason || '').trim()) {
      const refund = await stripe().refunds.create({ payment_intent: o.paymentIntent, metadata: { order: body.order, reason: 'cancelled' } });
      body.stripeRefundId = refund.id;
    }
  }
  if (name === 'inviteMember' && who.role === 'owner') {
    const email = R.cleanEmail(body.email);
    let user;
    try { user = await auth.getUserByEmail(email); } catch { user = await auth.createUser({ email, displayName: String(body.name || '').slice(0, 60), emailVerified: false }); }
    const out = await act(db, who, body, { uid: user.uid });
    // a link to set their password; the Suite shows it so the owner can send it on WhatsApp or email
    const link = await auth.generatePasswordResetLink(email, { url: `${SUITE_URL.value()}/SignIn.html` }).catch(() => '');
    return Object.assign(out, { link });
  }
  if (name === 'disableMember' && who.role === 'owner') {
    const out = await act(db, who, body);
    await auth.updateUser(body.uid, { disabled: body.active !== true }).catch(() => {});
    if (body.active !== true) await auth.revokeRefreshTokens(body.uid).catch(() => {});
    return out;
  }
  if (name === 'health') {
    const key = STRIPE_SECRET_KEY.value();
    return {
      stripe: !!key && key !== 'none' ? (key.startsWith('sk_live') ? 'live' : 'test') : 'off',
      email: RESEND_API_KEY.value() && RESEND_API_KEY.value() !== 'none' ? 'on' : 'off',
      customerEmails: SEND_CUSTOMER_EMAILS.value() ? 'on' : 'on_hold',
      website: ALLOWED_ORIGINS.value().split(',').map(s => s.trim()).filter(Boolean),
      region: REGION, mfa: REQUIRE_MFA.value(),
    };
  }
  if (!act) throw new R.RuleError('not_found', 'Unknown action.', 404);
  return act(db, who, body);
}

/* ---------------------------------------------------------------- the API */
exports.api = onRequest(
  { region: REGION, cors: false, secrets: [STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, RESEND_API_KEY], maxInstances: 10, timeoutSeconds: 30 },
  async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const path = req.path.replace(/^\/api/, '').replace(/\/+$/, '') || '/';
    // the website lives on its own domain: only its own address may call the shop endpoints from a browser
    const PUBLIC = ['/catalog', '/checkout', '/order', '/subscribe', '/unsubscribe'];
    const origin = req.get('origin');
    if (origin && PUBLIC.includes(path)) {
      const allowed = ALLOWED_ORIGINS.value().split(',').map(s => s.trim()).filter(Boolean);
      if (allowed.includes(origin)) {
        res.set('Access-Control-Allow-Origin', origin);
        res.set('Vary', 'Origin');
        res.set('Access-Control-Allow-Methods', 'GET, POST');
        res.set('Access-Control-Allow-Headers', 'Content-Type');
        res.set('Access-Control-Max-Age', '3600');
      }
      if (req.method === 'OPTIONS') return res.status(allowed.includes(origin) ? 204 : 403).end();
      if (!allowed.includes(origin)) return res.status(403).json({ error: 'origin', message: 'Not allowed.' });
    }
    try {
      if (req.method === 'GET' && path === '/catalog') {
        res.set('Cache-Control', 'public, max-age=30');
        return res.json(await R.catalog(db));
      }
      if (req.method === 'POST' && path === '/checkout') { slowDown(req); return res.json(await checkout(req.body || {})); }
      if (req.method === 'GET' && path === '/order') return res.json(await R.orderForSession(db, req.query.session_id));
      if (req.method === 'POST' && path === '/subscribe') { slowDown(req, 10); return res.json(await R.subscribe(db, req.body || {})); }
      if (req.method === 'POST' && path === '/unsubscribe') { slowDown(req, 10); return res.json(await R.unsubscribe(db, req.body || {})); }
      if (req.method === 'POST' && path === '/stripe-webhook') {
        let event;
        try {
          // only a message signed with our webhook secret is trusted; the raw bytes are checked, not the parsed body
          event = Stripe.webhooks.constructEvent(req.rawBody, req.get('stripe-signature') || '', STRIPE_WEBHOOK_SECRET.value());
        } catch (e) {
          logger.warn('webhook signature rejected', { error: e.message });
          return res.status(400).send('bad signature');
        }
        return res.json(await handleStripeEvent(event));
      }
      if (EMULATOR && req.method === 'GET' && path === '/dev/pay') {
        const url = await dev.pay(fs, req.query, STRIPE_WEBHOOK_SECRET.value(), async (payload, sig) => handleStripeEvent(Stripe.webhooks.constructEvent(payload, sig, STRIPE_WEBHOOK_SECRET.value())));
        return res.redirect(303, url);
      }
      const m = /^\/admin\/([a-zA-Z]+)$/.exec(path);
      if (req.method === 'POST' && m && (R.actions[m[1]] || m[1] === 'health')) {
        const who = await signedInStaff(req);
        if (m[1] === 'health' && !R.CAN.health.includes(who.role)) throw new R.RuleError('forbidden', 'Only an owner or manager can see this.', 403);
        const out = await staffAction(m[1], who, Object.assign({}, req.body || {}));
        logger.info('staff action', { action: m[1], by: who.email, role: who.role });
        return res.json(out || { ok: true });
      }
      return res.status(404).json({ error: 'not_found', message: 'Not found.' });
    } catch (e) {
      if (e instanceof R.RuleError) return res.status(e.status).json({ error: e.code, message: e.message, ...e.extra });
      logger.error('api error', { path, error: e.message, stack: e.stack });
      return res.status(500).json({ error: 'server', message: 'Something went wrong on our side. Try again in a moment.' });
    }
  },
);

/* ---------------------------------------------------------------- scheduled jobs */
// bottles held by checkouts that were never paid go back on sale
exports.releaseReservations = onSchedule({ schedule: 'every 5 minutes', region: REGION, timeZone: 'Asia/Dubai' }, async () => {
  const n = await R.releaseExpired(db);
  if (n) logger.info('released reservations', { n });
});
// 22:30 every night: orders paid but not packed in time
exports.nightlyChecks = onSchedule({ schedule: '30 22 * * *', region: REGION, timeZone: 'Asia/Dubai' }, async () => {
  const late = await R.lateOrders(db);
  logger.info('nightly checks', { late });
});
