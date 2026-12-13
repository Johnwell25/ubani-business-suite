# UBANI Business Suite

This repo holds UBANI's back office and the server behind the website. It contains:

- **The server** (`functions/`). It runs as Firebase Cloud Functions in `me-central1` (Doha). It serves the website's prices and stock, opens Stripe checkout, receives Stripe's payment messages, and runs every staff action.
- **The Business Suite** (`public/`). This is the staff back office: POS, orders, fulfilment, returns, stock, customers, marketing, finance, team and audit. It is hosted on Firebase Hosting.
- **The business rules** (`functions/core/rules.js`). This one file decides how stock, holds, orders, returns, discounts and roles work. The server and the Suite's practice mode use the same file.

The public website is a separate repo (GitHub Pages). It only talks to this server's `/api`.

> Keep this repo **private**. The Firebase project belongs to the business; developers are added as members.

---

## How it fits together

| From | To | What |
|---|---|---|
| Website | `GET /api/catalog` | Live prices, stock state (in stock / few left / sold out), courier fee, WhatsApp number |
| Website | `POST /api/checkout` | Checks stock, holds the bottles for 30 minutes and opens a Stripe Checkout page |
| Stripe | `POST /api/stripe-webhook` | Signed message. On payment the order is marked paid and the held bottles leave the oldest batch first. On expiry or failure the hold is released. Refunds are recorded. |
| Website | `GET /api/order?session_id=` | The thank-you page: order number, lines, delivery, total |
| Website | `POST /api/subscribe` | Newsletter sign-up (only with the consent box ticked), saved on the customer with the time and source |
| Suite | Firestore (read only) | Live screens. `firestore.rules` limits what each role can read. Costs are visible to owner and manager only. |
| Suite | `POST /api/admin/<action>` | Every change, with the staff member's sign-in token. The server checks the role, writes the change and adds an audit line. |
| Scheduler | `releaseReservations` (every 5 min), `nightlyChecks` (22:30 Dubai) | Frees unpaid holds; flags late orders, low stock and register gaps |

Browsers never write to the database. Every write goes through the server.

## Roles

| Role | Can do |
|---|---|
| Owner | Everything, including team, settings, costs and refunds. Discounts up to 100%. |
| Manager | Everything except changing owners. Sees costs. Discounts up to 20%. |
| Sales | POS, orders, returns (store credit), customers. Discounts up to 15%. |
| Stock | Inventory, receiving, fulfilment. No costs or money pages. |
| Marketing | Customers who agreed to emails, segments, promotions. |

The full matrix is in `rules.js` (`ACCESS`, `CAN`, `DISCOUNT_LIMIT`). The Suite's Roles page shows it.

---

## Try it with no setup (practice mode)

`public/assets/config.js` ships with `mode: 'practice'`. Open `public/index.html` from any static server and pick a person to sign in as. The Suite then runs entirely in the browser with 14 days of practice data, using the same rules as the real server. Use the practice bar to add a website order or start over.

```bash
cd public && python3 -m http.server 8820   # then open http://localhost:8820
```

## Run the real back end on your computer (emulators)

Needs Node 22, Java 11+ and the Firebase CLI (`npm i -g firebase-tools`).

```bash
npm install && (cd functions && npm install)
cp functions/.secret.local.example functions/.secret.local   # practice values only
npm run emulators                                          # Auth, Firestore, Functions, Hosting
npm run seed -- --demo                                     # products, settings, owner login, sample stock
```

- Suite: http://localhost:5000. In `config.js` set `mode: 'firebase'`, `useEmulators: true`, `requireMfa: false`, and `firebase: { apiKey: 'demo-key', authDomain: 'demo-ubani.firebaseapp.com', projectId: 'demo-ubani', appId: 'demo-app' }`. Sign in as `owner@ubani.test` / `practice-only-1`.
- Website: serve the website folder on port 8800. Its `store-config.js` uses `http://localhost:5000/api` on localhost. Checkout goes to a practice payment page (`/api/dev/pay`, emulator only), then to the thank-you page. The order appears in Orders and Fulfilment.
- Tests: `npm test` (the business rules, on the in-memory database).

## Go live

1. **Firebase project (owned by the business).** Create it in `me-central1` and turn on Blaze billing. Then turn on Firestore, Authentication (email/password plus multi-factor TOTP) and Hosting. Put its id in `.firebaserc`. Put the web app values in `public/assets/config.js` and set `mode: 'firebase'`.
2. **Secrets (never in this repo):**
   ```bash
   firebase functions:secrets:set STRIPE_SECRET_KEY        # sk_live_… from Stripe
   firebase functions:secrets:set STRIPE_WEBHOOK_SECRET    # whsec_… from the webhook below
   firebase functions:secrets:set RESEND_API_KEY           # only when emails go on
   ```
3. **Settings** in `functions/.env.<project-id>`:
   - `SITE_URL=https://ubani.ae`
   - `SUITE_URL=https://suite.ubani.ae`
   - `ALLOWED_ORIGINS=https://ubani.ae,https://www.ubani.ae`
   - `MAIL_FROM=orders@ubani.ae`
   - `REQUIRE_MFA=true`
   - `SEND_CUSTOMER_EMAILS=false` (keep it false until the email wording is approved)
4. **Deploy:** `npm run build && firebase deploy`. Connect `suite.ubani.ae` in Hosting.
5. **Stripe webhook:** add `https://suite.ubani.ae/api/stripe-webhook` with these events:
   - `checkout.session.completed`
   - `checkout.session.async_payment_succeeded`
   - `checkout.session.async_payment_failed`
   - `checkout.session.expired`
   - `charge.refunded`
6. **First owner:** `npm run seed -- --project <project-id>` creates the products and settings. Then invite the team from the Team page. Each person sets a password and turns on two-step sign-in at their first login.
7. **Website:** set the live address in the website's `store-config.js` (`https://suite.ubani.ae/api`).

## Changing things

- Business rules: edit `functions/core/rules.js`, run `npm test`, then `npm run build`. The build copies it into the Suite.
- Suite screens: `public/assets/suite-*.js`. The page frames come from the design prototype through `tools/build_pages.py`.
- Firebase browser bundle: `cd tools/sdk && npm install`, then `npm run build`.

## Do not upload

`functions/.secret.local`, `functions/.env*` with real values, and any `node_modules` folder. `.gitignore` already leaves them out.
