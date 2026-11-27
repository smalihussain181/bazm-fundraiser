import express from "express";
import Database from "better-sqlite3";
import crypto from "node:crypto";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, "..");

// ---------- Config (override with environment variables) ----------
const CONFIG = {
  org: process.env.ORG_NAME || "Bazm-e-Ahlebait of WA",
  eyebrow: process.env.EYEBROW || "Centre Project Fundraiser",
  title: process.env.TITLE || "Help us build our centre",
  note: process.env.NOTE || "Every mat brings us closer.",
  totalMats: Number(process.env.TOTAL_MATS || 100),
  pricePerMat: Number(process.env.PRICE_PER_MAT || 1000),
  currency: process.env.CURRENCY || "AUD",
  donateUrl: process.env.DONATE_URL || "",
  donateLabel: process.env.DONATE_LABEL || "Card or PayPal",
  payInstructions:
    process.env.PAY_INSTRUCTIONS ||
    "Online payment isn't set up yet. Please contact the Bazm-e-Ahlebait committee to pay and quote your mat numbers. Your mats turn crimson once payment is received.",
};
// Bank details are only revealed to someone who has placed an order.
const BANK = {
  accountName: process.env.BANK_ACCOUNT_NAME || process.env.AccountName || "",
  bsb: process.env.BANK_BSB || process.env.BSB || "",
  accountNumber: process.env.BANK_ACCOUNT_NUMBER || process.env.AccountNumber || "",
};
const PORT = Number(process.env.PORT || 3001);
// Set HOST=127.0.0.1 when a web server such as IIS sits in front, so only it can reach the app.
const HOST = process.env.HOST || "0.0.0.0";
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || "";
const PENDING_TTL_MS = Number(process.env.PENDING_TTL_HOURS || 72) * 3600 * 1000;
const DB_PATH = process.env.DB_PATH || path.join(root, "data", "fundraiser.db");

// ---------- Database ----------
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
const db = new Database(DB_PATH);
db.pragma("journal_mode = WAL");
db.exec(`
  CREATE TABLE IF NOT EXISTS mats (
    n            INTEGER PRIMARY KEY,
    status       TEXT NOT NULL CHECK (status IN ('pending','funded')),
    name         TEXT NOT NULL DEFAULT '',
    created_at   INTEGER NOT NULL,
    confirmed_at INTEGER,
    order_id     INTEGER
  );
  CREATE TABLE IF NOT EXISTS orders (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    status     TEXT NOT NULL CHECK (status IN ('pending','paid','cancelled')),
    method     TEXT NOT NULL CHECK (method IN ('bank','card')),
    name       TEXT NOT NULL,
    email      TEXT NOT NULL,
    phone      TEXT NOT NULL,
    notes      TEXT NOT NULL DEFAULT '',
    mats       TEXT NOT NULL,
    total      INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    paid_at    INTEGER
  );
`);
if (!db.prepare("PRAGMA table_info(mats)").all().some((c) => c.name === "order_id")) {
  db.exec("ALTER TABLE mats ADD COLUMN order_id INTEGER");
}

const q = {
  all: db.prepare("SELECT n, status, name, created_at FROM mats ORDER BY n"),
  get: db.prepare("SELECT n, status, name, order_id FROM mats WHERE n = ?"),
  insertPending: db.prepare("INSERT INTO mats (n, status, name, created_at, order_id) VALUES (?, 'pending', ?, ?, ?)"),
  insertOrder: db.prepare(`INSERT INTO orders (status, method, name, email, phone, notes, mats, total, created_at, paid_at)
    VALUES ('paid', @method, @name, @email, @phone, @notes, @mats, @total, @now, @now)`),
  insertFunded: db.prepare("INSERT INTO mats (n, status, name, created_at, confirmed_at, order_id) VALUES (?, 'funded', ?, ?, ?, ?)"),
  delOrderAllMats: db.prepare("DELETE FROM mats WHERE order_id = ?"),
  getOrder: db.prepare("SELECT * FROM orders WHERE id = ?"),
  listOrders: db.prepare("SELECT * FROM orders ORDER BY id DESC LIMIT 200"),
  setOrder: db.prepare("UPDATE orders SET status = ?, paid_at = ? WHERE id = ?"),
  fundOrderMats: db.prepare("UPDATE mats SET status = 'funded', confirmed_at = ? WHERE order_id = ?"),
  delOrderMats: db.prepare("DELETE FROM mats WHERE order_id = ? AND status = 'pending'"),
  expireOrders: db.prepare("UPDATE orders SET status = 'cancelled' WHERE status = 'pending' AND created_at < ?"),
  upsertFunded: db.prepare(`
    INSERT INTO mats (n, status, name, created_at, confirmed_at) VALUES (@n, 'funded', @name, @now, @now)
    ON CONFLICT(n) DO UPDATE SET status = 'funded', name = @name, confirmed_at = @now`),
  del: db.prepare("DELETE FROM mats WHERE n = ?"),
  purge: db.prepare("DELETE FROM mats WHERE status = 'pending' AND created_at < ?"),
};

function purgeExpired() {
  const cutoff = Date.now() - PENDING_TTL_MS;
  q.expireOrders.run(cutoff);
  return q.purge.run(cutoff).changes > 0;
}


// ---- CSV export helpers (committee only) ----
const CSV_HEAD = ["Order", "Status", "Placed (Perth time)", "Name", "Email", "Phone", "Mats", "Amount", "Payment method", "Notes", "Name shown on mats"];
function csvCell(v) {
  let t = String(v ?? "");
  // Stop spreadsheet formulas: a donor-typed value starting with = + - @ must not run as a formula.
  if (/^[=+\-@\t\r]/.test(t) && !/^[+\-]?[\d\s()\-.]+$/.test(t)) t = "'" + t;
  return '"' + t.replace(/"/g, '""') + '"';
}
const perthTime = (ms) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Perth", dateStyle: "short", timeStyle: "short", hour12: false }).format(new Date(ms)).replace(",", "");
function ordersToCsv(rows) {
  const lines = [CSV_HEAD.map(csvCell).join(",")];
  for (const r of rows) lines.push([r.ref, r.status, perthTime(r.createdAt), r.name, r.email, r.phone, r.mats.join(" "), r.total, r.method === "bank" ? "Bank transfer" : "Card or PayPal", r.notes, r.display].map(csvCell).join(","));
  return "\uFEFF" + lines.join("\r\n") + "\r\n";
}

const refOf = (id) => "BZM-" + String(id).padStart(4, "0");
function publicOrder(o) {
  return {
    id: o.id, ref: refOf(o.id), status: o.status, method: o.method, total: o.total,
    mats: JSON.parse(o.mats), createdAt: o.created_at,
  };
}

function buildState({ admin = false } = {}) {
  const mats = {};
  let funded = 0;
  let pending = 0;
  for (const r of q.all.all()) {
    if (r.status === "funded") {
      funded++;
      mats[r.n] = { status: "funded", name: r.name };
    } else {
      pending++;
      mats[r.n] = admin ? { status: "pending", name: r.name, at: r.created_at } : { status: "pending" };
    }
  }
  const { totalMats, pricePerMat } = CONFIG;
  return {
    mats,
    funded,
    pending,
    raised: funded * pricePerMat,
    goal: totalMats * pricePerMat,
    updatedAt: Date.now(),
  };
}

// ---------- Live updates (Server-Sent Events) ----------
const clients = new Set();
function broadcast() {
  const payload = `event: state\ndata: ${JSON.stringify(buildState())}\n\n`;
  for (const res of clients) res.write(payload);
}
setInterval(() => {
  if (purgeExpired()) broadcast();
}, 60_000).unref();
setInterval(() => {
  for (const res of clients) res.write(": ping\n\n");
}, 25_000).unref();

// ---------- Helpers ----------
const cleanName = (v) => String(v ?? "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 60);

function parseMats(v) {
  if (!Array.isArray(v) || v.length === 0 || v.length > CONFIG.totalMats) return null;
  const set = new Set();
  for (const x of v) {
    if (!Number.isInteger(x) || x < 1 || x > CONFIG.totalMats) return null;
    set.add(x);
  }
  return [...set].sort((a, b) => a - b);
}

const hits = new Map();
function rateLimit(limit, windowMs) {
  return (req, res, next) => {
    const now = Date.now();
    const key = req.ip;
    const rec = hits.get(key) || { n: 0, reset: now + windowMs };
    if (now > rec.reset) { rec.n = 0; rec.reset = now + windowMs; }
    rec.n++;
    hits.set(key, rec);
    if (rec.n > limit) return res.status(429).json({ error: "Too many requests. Please wait a moment." });
    next();
  };
}
setInterval(() => { const now = Date.now(); for (const [k, v] of hits) if (now > v.reset) hits.delete(k); }, 60_000).unref();

function requireAdmin(req, res, next) {
  const given = String(req.get("x-admin-token") || "");
  if (!ADMIN_TOKEN || given.length === 0) return res.status(401).json({ error: "Unauthorized" });
  const a = crypto.createHash("sha256").update(given).digest();
  const b = crypto.createHash("sha256").update(ADMIN_TOKEN).digest();
  if (!crypto.timingSafeEqual(a, b)) return res.status(401).json({ error: "Unauthorized" });
  next();
}

// ---------- API ----------
const app = express();
app.set("trust proxy", 1);
app.disable("x-powered-by");
app.use(express.json({ limit: "10kb" }));

app.get("/api/config", (_req, res) => res.json(CONFIG));

app.get("/api/state", (_req, res) => {
  purgeExpired();
  res.set("Cache-Control", "no-store");
  res.json(buildState());
});

app.get("/api/stream", (req, res) => {
  res.set({
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  res.flushHeaders();
  res.write("retry: 3000\n\n");
  purgeExpired();
  res.write(`event: state\ndata: ${JSON.stringify(buildState())}\n\n`);
  clients.add(res);
  req.on("close", () => clients.delete(res));
});

// Checkout: placing an order counts as paid straight away, so the mats turn funded and the
// live tally updates for everyone. All or nothing: if any chosen mat was just taken, nothing is saved.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
app.post("/api/orders", rateLimit(10, 60_000), (req, res) => {
  const b = req.body || {};
  const mats = parseMats(b.mats);
  if (!mats) return res.status(400).json({ error: "Invalid mat selection." });
  const name = cleanName(b.name);
  const email = String(b.email ?? "").trim().slice(0, 120);
  const phone = String(b.phone ?? "").replace(/[^\d+()\-\s]/g, "").trim().slice(0, 30);
  const notes = String(b.notes ?? "").replace(/[\u0000-\u001f<>]/g, " ").trim().slice(0, 500);
  const display = cleanName(b.displayName);
  const method = b.method === "card" ? "card" : "bank";
  if (!name) return res.status(400).json({ error: "Please enter your name." });
  if (!EMAIL_RE.test(email)) return res.status(400).json({ error: "Please enter a valid email address." });
  if (phone.replace(/\D/g, "").length < 8) return res.status(400).json({ error: "Please enter a valid phone number." });
  if (b.agree !== true) return res.status(400).json({ error: "Please agree to the terms to continue." });
  if (method === "card" && !CONFIG.donateUrl) return res.status(400).json({ error: "Card payment is not available." });

  purgeExpired();
  const result = db.transaction(() => {
    const taken = mats.filter((n) => q.get.get(n));
    if (taken.length) return { taken };
    const now = Date.now();
    const total = mats.length * CONFIG.pricePerMat;
    const id = Number(q.insertOrder.run({ method, name, email, phone, notes, mats: JSON.stringify(mats), total, now }).lastInsertRowid);
    for (const n of mats) q.insertFunded.run(n, display, now, now, id);
    return { id };
  })();
  if (result.taken) {
    return res.status(409).json({ error: `Mat${result.taken.length > 1 ? "s" : ""} ${result.taken.join(", ")} ${result.taken.length > 1 ? "were" : "was"} just taken. Please choose other mats.`, taken: result.taken });
  }
  broadcast();
  const order = publicOrder(q.getOrder.get(result.id));
  const out = { ...order };
  if (method === "bank") out.bank = { ...BANK, reference: order.ref };
  if (method === "card") {
    const sep = CONFIG.donateUrl.includes("?") ? "&" : "?";
    out.payUrl = `${CONFIG.donateUrl}${sep}amount=${order.total}&reference=${order.ref}&mats=${order.mats.join(",")}`;
  }
  res.json(out);
});

// ---------- Admin ----------
app.get("/api/admin/state", requireAdmin, (_req, res) => {
  purgeExpired();
  res.set("Cache-Control", "no-store");
  res.json(buildState({ admin: true }));
});

app.post("/api/admin/fund", requireAdmin, (req, res) => {
  const mats = parseMats(req.body?.mats);
  if (!mats) return res.status(400).json({ error: "Invalid mat selection." });
  const typed = cleanName(req.body?.name);
  db.transaction(() => {
    const now = Date.now();
    for (const n of mats) {
      const existing = q.get.get(n);
      q.upsertFunded.run({ n, name: typed || existing?.name || "", now });
    }
  })();
  broadcast();
  res.json({ ok: true, mats });
});

app.post("/api/admin/release", requireAdmin, (req, res) => {
  const mats = parseMats(req.body?.mats);
  if (!mats) return res.status(400).json({ error: "Invalid mat selection." });
  db.transaction(() => { for (const n of mats) q.del.run(n); })();
  broadcast();
  res.json({ ok: true, mats });
});

app.get("/api/admin/orders", requireAdmin, (_req, res) => {
  purgeExpired();
  res.set("Cache-Control", "no-store");
  res.json(q.listOrders.all().map((o) => ({
    ...publicOrder(o), name: o.name, email: o.email, phone: o.phone, notes: o.notes, paidAt: o.paid_at,
  })));
});

app.get("/api/admin/export", requireAdmin, (_req, res) => {
  const getDisplay = db.prepare("SELECT name FROM mats WHERE order_id = ? LIMIT 1");
  const rows = q.listOrders.all().reverse().map((o) => ({
    ...publicOrder(o), name: o.name, email: o.email, phone: o.phone, notes: o.notes, display: getDisplay.get(o.id)?.name || "",
  }));
  res.set({ "Content-Type": "text/csv; charset=utf-8", "Cache-Control": "no-store" });
  res.send(ordersToCsv(rows));
});

app.post("/api/admin/orders/:id/paid", requireAdmin, (req, res) => {
  const o = q.getOrder.get(Number(req.params.id));
  if (!o) return res.status(404).json({ error: "Order not found." });
  const now = Date.now();
  const ok = db.transaction(() => {
    // A cancelled or expired order may have lost its mats: refuse if any is held by someone else.
    if (o.status !== "paid") {
      for (const n of JSON.parse(o.mats)) {
        const m = q.get.get(n);
        if (m && m.order_id !== o.id) return false;
      }
      for (const n of JSON.parse(o.mats)) {
        const m = q.get.get(n);
        if (!m) q.insertPending.run(n, "", now, o.id);
      }
    }
    q.fundOrderMats.run(now, o.id);
    q.setOrder.run("paid", now, o.id);
    return true;
  })();
  if (!ok) return res.status(409).json({ error: "One of these mats now belongs to another order or was funded manually." });
  broadcast();
  res.json({ ok: true });
});

app.post("/api/admin/orders/:id/cancel", requireAdmin, (req, res) => {
  const o = q.getOrder.get(Number(req.params.id));
  if (!o) return res.status(404).json({ error: "Order not found." });
  // Reverses an order (for example a bank transfer that never arrived): the mats become free again.
  db.transaction(() => { q.delOrderAllMats.run(o.id); q.setOrder.run("cancelled", null, o.id); })();
  broadcast();
  res.json({ ok: true });
});

app.use("/api", (_req, res) => res.status(404).json({ error: "Not found" }));

// ---------- Static front end (production) ----------
const dist = path.join(root, "dist");
if (fs.existsSync(dist)) {
  app.use(express.static(dist, { maxAge: "1h", index: false }));
  app.get("*", (_req, res) => res.sendFile(path.join(dist, "index.html")));
}

app.listen(PORT, HOST, () => {
  console.log(`Bazm fundraiser API on http://${HOST}:${PORT}  (db: ${DB_PATH})`);
  if (!ADMIN_TOKEN) console.log("ADMIN_TOKEN is not set: the admin panel is disabled.");
});
