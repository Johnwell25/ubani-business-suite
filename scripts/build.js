/* Copies the shared business rules into the Suite and rebuilds the Firebase browser bundle.
   Run after any change to functions/core/*.js:  npm run build */
const fs = require('fs'), path = require('path'), { execSync } = require('child_process');
const root = path.join(__dirname, '..');
for (const f of ['rules.js', 'memory-db.js']) {
  fs.copyFileSync(path.join(root, 'functions/core', f), path.join(root, 'public/assets', f));
  console.log('copied', f);
}
const sdk = path.join(root, 'tools/sdk');
if (fs.existsSync(path.join(sdk, 'node_modules/esbuild'))) {
  execSync('npx esbuild entry.js --bundle --format=esm --minify --outfile=../../public/assets/firebase-sdk.js', { cwd: sdk, stdio: 'inherit' });
} else console.log('Skipped the Firebase bundle (run "npm install" in tools/sdk to rebuild it). The built file is already in public/assets.');
