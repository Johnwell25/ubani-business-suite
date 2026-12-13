// The parts of the Firebase web SDK the Suite uses, bundled into one local file (no CDN).
export { initializeApp } from 'firebase/app';
export { getAuth, connectAuthEmulator, onAuthStateChanged, signInWithEmailAndPassword, signOut, sendPasswordResetEmail,
  getMultiFactorResolver, multiFactor, TotpMultiFactorGenerator, browserLocalPersistence, setPersistence } from 'firebase/auth';
export { getFirestore, connectFirestoreEmulator, collection, doc, query, where, orderBy, limit, onSnapshot, getDoc } from 'firebase/firestore';
export { default as QRCode } from 'qrcode';
