# Nzvimbo — Real Estate Marketplace

A full-stack web app for buying, renting and selling property — budget listings
through high-end, with messaging, favorites, payments and an admin panel. Works
as a responsive site on phones, tablets and desktops from one codebase.

## Why it's built this way

This was built in a sandbox with no internet package installs available, so
it intentionally uses **zero third-party npm dependencies**:

- **Backend**: plain Node.js `http` server + Node's built-in `node:sqlite`
  database (no Express, no Prisma, no pg/mongo driver).
- **Frontend**: plain HTML/CSS/JS (no React/Vite/webpack build step) — fast,
  dependency-free, and runs by just opening the server.

This is a genuine, working app, not a mockup. It's also a solid foundation to
extend: once you run `npm install` on your own machine or server (where
installs aren't blocked), you're free to swap in Express, a React front end,
Postgres, etc. — the route handlers and data access are already separated out
cleanly to make that swap straightforward later if you want it.

## Running it

```bash
cd real-estate-app
npm start
# or, for auto-restart on file changes during development:
npm run dev
```

Then open **http://localhost:3000**. The SQLite database file is created
automatically at `data/app.db` on first run.

To make your first admin account:
1. Register normally through the site (Sign up).
2. Run: `npm run make-admin -- you@example.com`
3. Log out and back in — you'll now see the **Admin** link in the nav.

## What's implemented

- **Accounts & roles**: buyer, seller, landlord, agent, admin. Sessions via
  bearer tokens (scrypt password hashing, no plaintext anywhere).
- **Listings**: create/edit/remove, photo upload (stored locally under
  `uploads/`), search & filter by city, price range, bedrooms, sale vs. rent,
  and price tier (budget / mid-range / high-end).
- **Messaging**: buyers can message listing owners directly; inbox + threads.
- **Favorites**: save listings to revisit later.
- **Payments**: EcoCash, OneMoney and PayPal integration *points* — see
  "About payments" below, this is the one area that needs your own setup.
- **Tenant leads with pay-to-unlock contacts**: a tenant can apply to a
  listing with a structured form (full name, phone, current location,
  occupation, next-of-kin name + phone). The landlord sees that someone
  applied, but every detail is masked until they spend 1 unlock credit on
  that specific applicant. Credits come in fixed packs (5 by default —
  change via `LEAD_UNLOCK_PACK_SIZE` in `.env`) bought through EcoCash,
  OneMoney or PayPal; once a landlord uses all 5, the next applicant stays
  locked until they buy another pack. See "About the leads/unlock system"
  below.
- **External marketplace listings**: an `/api/listings/import` endpoint and
  `source`/`external_source`/`external_url` columns so listings from a
  partner site can sit alongside your own in the same search results.
- **Admin dashboard**: user/listing/payment counts, moderate listing status,
  import external listings.

## About payments (please read before going live)

`server/payments/providers.js` has one adapter per provider (EcoCash,
OneMoney, PayPal). **None of them move real money right now** — they run in
a clearly-labeled MOCK MODE until you add real credentials, so the app never
pretends a fake payment succeeded.

To go live:
1. **EcoCash** — register as an EcoCash merchant with Econet Wireless
   (Zimbabwe) to get a merchant code + API key.
2. **OneMoney** — register as a merchant with NetOne (Zimbabwe) for API
   access.
3. **PayPal** — create an app at developer.paypal.com for a client ID/secret.
4. Set the resulting values as environment variables (see `.env.example`)
   and fill in the real API call in each adapter's `initiate()` method —
   the exact spot is marked with a comment in the file.
5. Also wire up each provider's **webhook signature verification** in
   `server/routes/payments.js` (`webhook`) before trusting any webhook
   payload in production — right now it's a plain unverified endpoint.

## About the leads/unlock system

- A pack's price and size are **fixed** (`server/config.js` /
  `LEAD_UNLOCK_PACK_SIZE`, `LEAD_UNLOCK_PACK_PRICE`, `LEAD_UNLOCK_PACK_CURRENCY`
  in `.env`), not landlord-entered, so a confirmed payment always buys
  exactly one pack's worth of credits.
- A pack sits inert (0 credits) until its payment's status is `completed` —
  this only happens via a real confirmed provider webhook once you've wired
  one in (see "About payments" above), or, for now, via the **Admin →
  Payments → "Mark completed"** button, which exists so you can test the
  whole flow before you have live merchant credentials. Remove or lock down
  that admin action once real webhooks are driving payment status, so a
  payment can't be "confirmed" by anyone other than the real payment
  provider.
- Unlocking spends 1 credit from the landlord's oldest pack with credits
  left; once a landlord has used all 5, new applicants stay locked until
  another pack is purchased and confirmed.
- Masking (`server/routes/leads.js` → `presentLead`) hides the applicant's
  name, phone, location, occupation and next-of-kin details until unlocked.
  A tenant always sees their own submission in full; only the landlord's
  view is masked.

## About external marketplace data

Most property sites don't expose a public API. `/api/listings/import` lets an
admin (or a scheduled script you write) push in listings from any source you
do have legitimate access to — a partner's official API/data feed, or your
own manual entry. This app does not scrape third-party sites that don't
permit it.

## Mobile apps / app stores

This is currently a responsive web app — it already works well on phone
browsers, and users can "Add to Home Screen" for an app-like icon. Turning it
into a submittable iOS/Android app store build is a separate later step
(e.g. wrapping it with Capacitor) once you're happy with the web version.

## Project layout

```
server/
  index.js          — HTTP server, routing table, static file serving
  db.js             — SQLite schema
  auth.js           — password hashing + session tokens
  util.js           — small JSON helpers
  payments/
    providers.js    — EcoCash/OneMoney/PayPal adapters (mock mode by default)
  routes/
    auth.js, listings.js, messages.js, payments.js, favorites.js,
    admin.js, uploads.js
public/
  index.html, css/styles.css, js/app.js   — the whole front end
scripts/
  make-admin.js     — promote a user to admin from the command line
data/app.db         — SQLite database (created on first run)
uploads/            — uploaded listing photos
```

## Known limits to plan around

- Single SQLite file — fine for launch and moderate traffic, but a real
  production deploy at scale would eventually want Postgres/MySQL.
- No rate limiting or CAPTCHA on registration/login yet — worth adding before
  opening this to the public internet.
- Image uploads are stored on local disk — for multi-server deployments
  you'd want object storage (e.g. S3-compatible) instead.
