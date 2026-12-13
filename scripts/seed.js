/* First data for a new UBANI database: the three bottles, store settings and the first owner.
   Local emulators:  npm run emulators   then   npm run seed -- --demo
   Live project:     GOOGLE_APPLICATION_CREDENTIALS=key.json node scripts/seed.js --project <id> --owner you@ubani.ae
   --demo adds batches and a few practice sales (emulators only). */
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d; };
const demo = args.includes('--demo');
const live = !!opt('project');
if (!live) {
  process.env.FIRESTORE_EMULATOR_HOST ||= '127.0.0.1:8080';
  process.env.FIREBASE_AUTH_EMULATOR_HOST ||= '127.0.0.1:9099';
}
const { initializeApp } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');
const { getAuth } = require('firebase-admin/auth');
const R = require('../functions/core/rules');
const { firestoreDb } = require('../functions/adapters/firestore-db');

(async () => {
  initializeApp({ projectId: opt('project', 'demo-ubani') });
  const fs = getFirestore(), auth = getAuth(), db = firestoreDb(fs);
  if (live && demo) throw new Error('--demo is for the emulators only.');
  for (const p of R.starterProducts()) {
    const { id, ...data } = p;
    const ref = fs.doc(`products/${id}`);
    if (!(await ref.get()).exists) await ref.set(Object.assign(data, { createdAt: Date.now() }));
  }
  const s = fs.doc('settings/store');
  if (!(await s.get()).exists) await s.set(Object.assign({}, R.DEFAULT_SETTINGS));
  const email = opt('owner', 'owner@ubani.test');
  const password = live ? undefined : 'practice-only-1';
  let user;
  try { user = await auth.getUserByEmail(email); } catch { user = await auth.createUser(Object.assign({ email, displayName: opt('name', 'Owner') }, password ? { password } : {})); }
  await fs.doc(`users/${user.uid}`).set({ name: opt('name', 'Owner'), email, role: 'owner', active: true, status: 'active', invitedAt: Date.now(), addedBy: 'setup' }, { merge: true });
  console.log(`Owner: ${email}${password ? ` / ${password}` : ' (use "Forgot password" on the sign-in page)'}`);

  if (demo) {
    const me = { uid: user.uid, name: 'Owner', role: 'owner' };
    const A = R.actions;
    const has = (await fs.collection('batches').limit(1).get()).size;
    if (!has) {
      await A.receiveBatch(db, me, { product: '001', batchNo: '001-B01', qty: 64, madeOn: '2026-11-02', cost: 85 });
      await A.receiveBatch(db, me, { product: '054', batchNo: '054-B02', qty: 40, madeOn: '2026-11-20' });
      await A.receiveBatch(db, me, { product: '249', batchNo: '249-B02', qty: 50, madeOn: '2026-11-15' });
      await A.updateSettings(db, me, { whatsapp: '050 000 0000' });
      await A.openRegister(db, me, { float: 500 });
      await A.posSale(db, me, { lines: [{ product: '001', qty: 1 }], payment: 'card_machine' });
      await A.posSale(db, me, { lines: [{ product: '249', qty: 2 }], payment: 'cash', customer: { phone: '050 412 7781', name: 'Mariam Ali' }, consent: { email: true } });
      console.log('Practice data added: 3 batches, 2 counter sales.');
    }
  }
  process.exit(0);
})().catch(e => { console.error(e.message); process.exit(1); });
