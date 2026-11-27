# Bazm-e-Ahlebait Centre Fund

React (Vite) front end with a small Node and SQLite server. The tally lives on the server, and every open page updates instantly through Server-Sent Events.

## Run locally
    npm install
    cp .env.example .env      # set ADMIN_TOKEN
    npm run seed              # optional: loads the 4 mats funded in the original artifact
    npm run dev               # web on :5173, API on :3001

## Deploy (one process)
    npm run build
    set the environment variables below, then run: npm start

The server serves `dist/` and the API on `PORT`. Host it anywhere that runs Node and has a persistent disk (Render, Railway, Fly.io, a VPS). If a proxy sits in front, keep response buffering off for `/api/stream`.

## Host on Netlify (shared live tally, no server to run)
The repo includes a Netlify Function (`netlify/functions/api.mjs`) that stores everything in Netlify Blobs, so every visitor sees one shared tally. The page checks for changes every 4 seconds, and straight after anyone places an order. Two people ordering the same mat at the same moment cannot both get it.

1. Import the GitHub repo into Netlify and keep the defaults (`netlify.toml` sets the build).
2. Site configuration, Environment variables, add: `ADMIN_TOKEN` (long random string), `BANK_ACCOUNT_NAME`, `BANK_BSB`, `BANK_ACCOUNT_NUMBER`, and optionally `DONATE_URL`. Redeploy.
3. The tally starts with 4 sample funded mats. Set `SEED_SAMPLE=0` before the first visit to start empty, or free them later from the committee screen at `/#admin`.

Tests: `node scripts/test-netlify-handler.mjs` simulates many people ordering at once.

The preview with fake data still exists as `npm run build:demo` (used for the Claude preview link). It is not what Netlify builds.

## Host on IIS (Windows Server)
IIS cannot run Node directly, so IIS stays the public front door (ports 80 and 443, certificate, domain) and forwards requests to the Node app, which runs as a Windows service on localhost.

1. **Install on the server:** IIS, Node.js 22 LTS (64 bit), the IIS URL Rewrite module, Application Request Routing (ARR) 3.0, and NSSM.
2. **Copy the project** (without `node_modules`) to `C:\apps\bazm-fundraiser`, then run `npm ci` and `npm run build` there.
3. **Enable the proxy:** IIS Manager, server node, Application Request Routing Cache, Server Proxy Settings, tick *Enable proxy*, set *Response buffer threshold* to `0` (this keeps the live tally updates flowing), and apply.
4. **Create the service:** edit and run `deploy\iis\install-service.ps1`. It sets `ADMIN_TOKEN`, the bank details and the database path, and starts the app on `127.0.0.1:3001`. Give the service account (Local System by default) write access to the `data` folder.
5. **Create the IIS site** with the host name and HTTPS certificate. Point its physical path at a separate, empty folder such as `C:\inetpub\bazm-site` containing only `deploy\iis\web.config`. Do not point it at the app folder.
6. **Client IP for rate limiting:** in ARR Server Proxy Settings, add `X-Forwarded-For` as the header that preserves the client IP.
7. **Check:** open the site, then `/api/state`, then `/#admin`. Back up `data\fundraiser.db` regularly.

Notes: only ports 80 and 443 need to be open, never 3001. To update, stop the service, copy the new files, run `npm ci` and `npm run build`, and start the service again. If `npm ci` fails on `better-sqlite3`, install the Visual Studio Build Tools (C++ workload).

## How it works
Modelled on the committee's WooCommerce donation page: fixed price per item, an order with billing details, an order number used as the bank reference, and a choice of payment method.
- A donor picks mats (tap them, or use the Quick pick stepper), fills in name, email and phone, chooses bank transfer (or card/PayPal if `DONATE_URL` is set), agrees to the terms and places the order. Order numbers look like BZM-0001.
- **Placing the order counts as paid.** The mats turn crimson and the live total updates for every visitor immediately. If any chosen mat was just taken, nothing is saved and the donor chooses again.
- Bank details are shown after the order, with the order number as the reference. The app does not check that money arrived.
- The committee opens `/#admin`, signs in with `ADMIN_TOKEN`, and sees every order with donor contact details. Cancel and free mats reverses an order (for example a transfer that never arrived) and takes it off the tally.
- **Download CSV** on the committee screen exports every order (name, email, phone, mats, amount, method, notes, time in Perth) for backup and follow ups.
- Donor contact details are never sent to the public page. The name shown on a mat is a separate optional field.

## API
- `GET /api/state`, `GET /api/stream` (SSE), `POST /api/orders`
- Admin (header `x-admin-token`): `GET /api/admin/state`, `GET /api/admin/orders`, `POST /api/admin/orders/:id/paid`, `POST /api/admin/orders/:id/cancel`, `POST /api/admin/fund`, `POST /api/admin/release`

Settings (mat count, price, currency, payment link, wording) are environment variables, see `.env.example`.
