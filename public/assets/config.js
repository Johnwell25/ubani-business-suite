/* Which back end the Business Suite talks to.
   practice  - runs entirely in this browser with practice data (nothing is saved anywhere else).
               Use it to try every screen, for example on GitHub Pages.
   firebase  - the real UBANI database and server. Fill in firebase from the Firebase console
               (Project settings > Your apps > Web app). These values are not secret. */
window.UBANI_SUITE = {
  mode: 'practice',
  api: '/api',                       // the server, on the same Firebase Hosting site
  websiteUrl: 'https://ubani.ae',    // the public shop
  requireMfa: true,                  // two-step sign-in for every staff login
  useEmulators: false,               // true only when running the local Firebase emulators
  firebase: {
    apiKey: '',
    authDomain: '',
    projectId: '',
    appId: '',
  },
};
