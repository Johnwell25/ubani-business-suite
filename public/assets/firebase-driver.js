/* The Business Suite's connection to the real UBANI back end (Firebase).
   Reads come straight from Firestore (live, and only what the person's role may read: see firestore.rules).
   Every change goes through the server: POST /api/admin/<action> with the person's sign-in token.
   Sign-in uses the person's own email and password, plus an authenticator-app code (two-step). */
import {
  initializeApp, getAuth, connectAuthEmulator, onAuthStateChanged, signInWithEmailAndPassword, signOut, sendPasswordResetEmail,
  getMultiFactorResolver, multiFactor, TotpMultiFactorGenerator, getFirestore, connectFirestoreEmulator,
  collection, doc, query, where, orderBy, limit, onSnapshot, getDoc, QRCode,
} from './firebase-sdk.js?v=30';

window.UbaniFirebaseDriver = async function (CFG, S) {
  const { esc, $ } = S;
  if (!CFG.firebase || !CFG.firebase.apiKey || !CFG.firebase.projectId) throw new Error('Firebase is not set up yet. Fill in assets/config.js.');
  const app = initializeApp(CFG.firebase);
  const auth = getAuth(app);
  const fs = getFirestore(app);
  if (CFG.useEmulators) {
    const host = location.hostname || '127.0.0.1';
    connectAuthEmulator(auth, `http://${host}:9099`, { disableWarnings: true });
    connectFirestoreEmulator(fs, host, 8080);
  }
  let me = null;

  async function loadMe(user) {
    if (!user) return null;
    const snap = await getDoc(doc(fs, 'users', user.uid)).catch(() => null);
    if (!snap || !snap.exists()) return { notOnTeam: true, email: user.email };
    const u = snap.data();
    if (u.active === false) return { off: true, email: user.email };
    return { uid: user.uid, name: u.name || user.email, email: u.email || user.email, role: u.role, active: true };
  }
  const firstUser = () => new Promise(ok => { const stop = onAuthStateChanged(auth, u => { stop(); ok(u); }); });

  function buildQuery(coll, q) {
    const parts = [];
    for (const [f, op, v] of q.where || []) parts.push(where(f, op, v));
    for (const [f, dir] of q.orderBy || []) parts.push(orderBy(f, dir || 'asc'));
    if (q.limit) parts.push(limit(q.limit));
    return query(collection(fs, coll), ...parts);
  }

  const driver = {
    mode: 'firebase',
    async start() {
      const user = await firstUser();
      const m = await loadMe(user);
      if (!m || m.notOnTeam || m.off) { me = null; return null; }
      if (CFG.requireMfa && !multiFactor(user).enrolledFactors.length) { me = null; return null; }
      me = m; return me;
    },
    watch(key, coll, q, cb) {
      const onErr = e => { console.warn(`Not allowed to read ${coll}:`, e.code || e.message); cb(coll.includes('/') ? null : []); };
      if (coll.includes('/')) return onSnapshot(doc(fs, coll), s => cb(s.exists() ? Object.assign({ id: s.id }, s.data()) : null), onErr);
      return onSnapshot(buildQuery(coll, q || {}), snap => cb(snap.docs.map(d => Object.assign({ id: d.id }, d.data()))), onErr);
    },
    async get(path) { const s = await getDoc(doc(fs, path)); return s.exists() ? Object.assign({ id: s.id }, s.data()) : null; },
    async act(name, body) {
      const user = auth.currentUser;
      if (!user) throw new Error('Sign in again.');
      const token = await user.getIdToken();
      const r = await fetch(`${CFG.api}/admin/${name}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(body || {}) });
      const out = await r.json().catch(() => ({}));
      if (!r.ok) { if (r.status === 401) setTimeout(() => { location.href = 'SignIn.html'; }, 1500); throw new Error(out.message || 'The server did not answer. Try again.'); }
      return out;
    },
    async signOut() { await signOut(auth); me = null; },

    // ---------------------------------------------------------------- the sign-in page
    signInScreen(main) {
      const frame = inner => `<div class="stack" style="width:100%;max-width:400px;gap:24px">
        <div class="stack" style="gap:2px;align-items:center;text-align:center"><span class="serif" style="font-size:30px;color:var(--ink)">UBANI</span><span style="font-size:13px;color:var(--muted)">Business Suite</span></div>
        <section class="card stack" style="gap:20px">${inner}</section></div>`;
      const go = () => { location.href = 'index.html'; };
      const err = (msg) => { const e = $('[data-err]', main); if (e) { e.textContent = msg; e.hidden = !msg; } };
      const friendly = e => ({
        'auth/invalid-credential': 'That email and password do not match.', 'auth/wrong-password': 'That email and password do not match.',
        'auth/user-not-found': 'That email and password do not match.', 'auth/too-many-requests': 'Too many tries. Wait a few minutes, or reset your password.',
        'auth/invalid-verification-code': 'That code did not work. Use the newest code in your authenticator app.', 'auth/user-disabled': 'This login has been turned off. Ask an owner.',
      }[e.code] || e.message || 'Something went wrong. Try again.');

      function showLogin() {
        main.innerHTML = frame(`<div class="stack" style="gap:4px"><h1 class="h1" style="font-size:24px">Sign in</h1><span class="sub">Use your own staff login</span></div>
          <label class="lab">Email<input class="fld" type="email" id="si-email" autocomplete="username" autofocus></label>
          <label class="lab">Password<input class="fld" type="password" id="si-pass" autocomplete="current-password"></label>
          <p class="err" data-err hidden></p>
          <button class="btn btn-p btn-lg" type="button" id="si-go" style="width:100%">Continue</button>
          <button class="btn btn-g" type="button" id="si-forgot">Forgot your password?</button>`);
        const submit = async () => {
          err(''); const b = $('#si-go', main); b.disabled = true;
          try {
            const cred = await signInWithEmailAndPassword(auth, $('#si-email', main).value.trim(), $('#si-pass', main).value);
            await after(cred.user);
          } catch (e) {
            if (e.code === 'auth/multi-factor-auth-required') return showCode(getMultiFactorResolver(auth, e));
            err(friendly(e)); b.disabled = false;
          }
        };
        $('#si-go', main).onclick = submit;
        $('#si-pass', main).addEventListener('keydown', e => { if (e.key === 'Enter') submit(); });
        $('#si-forgot', main).onclick = async () => {
          const email = $('#si-email', main).value.trim();
          if (!email) return err('Write your email first, then tap “Forgot your password?”.');
          try { await sendPasswordResetEmail(auth, email); err(''); S.toast('If this email is on the team, a reset link is on its way.'); } catch (e) { err(friendly(e)); }
        };
      }
      async function after(user) {
        const m = await loadMe(user);
        if (!m || m.notOnTeam) { await signOut(auth); showLogin(); return err('This account is not on the UBANI team. Ask an owner to invite you.'); }
        if (m.off) { await signOut(auth); showLogin(); return err('This login has been turned off. Ask an owner.'); }
        if (CFG.requireMfa && !multiFactor(user).enrolledFactors.length) return showEnroll(user);
        go();
      }
      function showCode(resolver) {
        main.innerHTML = frame(`<div class="stack" style="gap:4px"><h1 class="h1" style="font-size:24px">Two-step sign-in</h1><span class="sub">Type the 6-digit code from your authenticator app.</span></div>
          <label class="lab">Code<input class="fld num" id="si-code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" autofocus></label>
          <p class="err" data-err hidden></p><button class="btn btn-p btn-lg" type="button" id="si-go" style="width:100%">Sign in</button>`);
        const submit = async () => {
          err(''); const hint = resolver.hints.find(h => h.factorId === TotpMultiFactorGenerator.FACTOR_ID);
          try { const cred = await resolver.resolveSignIn(TotpMultiFactorGenerator.assertionForSignIn(hint.uid, $('#si-code', main).value.trim())); await after(cred.user); } catch (e) { err(friendly(e)); }
        };
        $('#si-go', main).onclick = submit;
        $('#si-code', main).addEventListener('keydown', e => { if (e.key === 'Enter') submit(); });
      }
      async function showEnroll(user) {
        let secret;
        try { secret = await TotpMultiFactorGenerator.generateSecret(await multiFactor(user).getSession()); } catch (e) { return err(friendly(e)); }
        const uri = secret.generateQrCodeUrl(user.email, 'UBANI Business Suite');
        const qr = await QRCode.toDataURL(uri, { margin: 1, width: 200 });
        main.innerHTML = frame(`<div class="stack" style="gap:4px"><h1 class="h1" style="font-size:24px">Turn on two-step sign-in</h1><span class="sub">Scan this with Google Authenticator, Microsoft Authenticator or 1Password, then type the code it shows.</span></div>
          <img class="qr" src="${qr}" alt="QR code for your authenticator app">
          <details><summary class="small">Can’t scan? Type this key</summary><p class="num" style="word-break:break-all">${esc(secret.secretKey)}</p></details>
          <label class="lab">Code<input class="fld num" id="si-code" inputmode="numeric" autocomplete="one-time-code" maxlength="6"></label>
          <p class="err" data-err hidden></p><button class="btn btn-p btn-lg" type="button" id="si-go" style="width:100%">Turn it on</button>`);
        $('#si-go', main).onclick = async () => {
          err('');
          try { await multiFactor(user).enroll(TotpMultiFactorGenerator.assertionForEnrollment(secret, $('#si-code', main).value.trim()), 'Authenticator app'); await signOut(auth); showLogin(); S.toast('Two-step sign-in is on. Sign in again with a code.'); }
          catch (e) { err(e.code === 'auth/requires-recent-login' ? 'Sign in again, then turn it on.' : friendly(e)); }
        };
      }
      firstUser().then(u => (u ? after(u) : showLogin()));
    },
  };
  return driver;
};
