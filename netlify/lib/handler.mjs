// Shared fundraiser API for Netlify Functions. All data lives in one Netlify Blobs entry.
// Every change is a read, modify, write-if-unchanged cycle, so two people ordering at the same
// moment can never both get the same mat: the loser retries, sees the mat taken, and is refused.
import crypto from "node:crypto";

const KEY = "state";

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
export function ordersToCsv(rows) {
  const lines = [CSV_HEAD.map(csvCell).join(",")];
  for (const r of rows) lines.push([r.ref, r.status, perthTime(r.createdAt), r.name, r.email, r.phone, r.mats.join(" "), r.total, r.method === "bank" ? "Bank transfer" : "Card or PayPal", r.notes, r.display].map(csvCell).join(","));
  return "\uFEFF" + lines.join("\r\n") + "\r\n";
}

const SEED_MATS = { 1: "Syed Hussain", 6: "Syed Hussain", 8: "Syed Hussain", 63: "" };

export function createHandler(openStore, env = process.env) {
  const CONFIG = {
    org: env.ORG_NAME || "Bazm-e-Ahlebait of WA",
    eyebrow: env.EYEBROW || "Centre Project Fundraiser",
    title: env.TITLE || "Help us build our centre",
    note: env.NOTE || "Every mat brings us closer.",
    totalMats: Number(env.TOTAL_MATS || 100),
    pricePerMat: Number(env.PRICE_PER_MAT || 1000),
    currency: env.CURRENCY || "AUD",
    donateUrl: env.DONATE_URL || "",
    donateLabel: env.DONATE_LABEL || "Card or PayPal",
    payInstructions:
      env.PAY_INSTRUCTIONS ||
      "Please pay by bank transfer and use your order number as the reference. The committee will confirm your payment.",
  };
  // Also accepts the shorter names AccountName, BSB and AccountNumber.
  const BANK = {
    accountName: env.BANK_ACCOUNT_NAME || env.AccountName || "",
    bsb: env.BANK_BSB || env.BSB || "",
    accountNumber: env.BANK_ACCOUNT_NUMBER || env.AccountNumber || "",
  };
  const ADMIN_TOKEN = env.ADMIN_TOKEN || "";
  const N = CONFIG.totalMats;

  const seed = () => {
    const mats = {};
    if (env.SEED_SAMPLE !== "0") for (const [n, name] of Object.entries(SEED_MATS)) mats[n] = { status: "funded", name };
    return { rev: 1, nextId: 1, mats, orders: [] };
  };

  async function read() {
    const e = await openStore().getWithMetadata(KEY, { type: "json" });
    return e ? { state: e.data, etag: e.etag } : null;
  }

  // Read, change, write only if nobody else wrote in between; retry on collision.
  async function mutate(fn) {
    for (let i = 0; i < 10; i++) {
      const cur = await read();
      const state = cur ? cur.state : seed();
      const out = fn(state);
      if (out && out.abort) return out;
      state.rev = (state.rev || 0) + 1;
      const { modified } = await openStore().setJSON(KEY, state, cur ? { onlyIfMatch: cur.etag } : { onlyIfNew: true });
      if (modified) return out;
      await new Promise((r) => setTimeout(r, 25 + Math.random() * 75));
    }
    throw new Error("The server is busy. Please try again.");
  }

  const ref = (id) => "BZM-" + String(id).padStart(4, "0");
  const pubOrder = (o) => ({ id: o.id, ref: ref(o.id), status: o.status, method: o.method, total: o.total, mats: o.mats, createdAt: o.createdAt });

  function buildState(s, admin = false) {
    const mats = {};
    let funded = 0, pending = 0;
    for (const [n, m] of Object.entries(s.mats)) {
      if (m.status === "funded") { funded++; mats[n] = { status: "funded", name: m.name || "" }; }
      else { pending++; mats[n] = admin ? { status: "pending", name: m.name || "", at: m.at } : { status: "pending" }; }
    }
    return { mats, funded, pending, raised: funded * CONFIG.pricePerMat, goal: N * CONFIG.pricePerMat, updatedAt: s.rev };
  }

  const json = (data, status = 200) =>
    new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
  const err = (m, status = 400, extra = {}) => json({ error: m, ...extra }, status);

  const cleanName = (v) => String(v ?? "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 60);
  function parseMats(v) {
    if (!Array.isArray(v) || v.length === 0 || v.length > N) return null;
    const set = new Set();
    for (const x of v) { if (!Number.isInteger(x) || x < 1 || x > N) return null; set.add(x); }
    return [...set].sort((a, b) => a - b);
  }
  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

  function isAdmin(req) {
    const given = String(req.headers.get("x-admin-token") || "");
    if (!ADMIN_TOKEN || !given) return false;
    const a = crypto.createHash("sha256").update(given).digest();
    const b = crypto.createHash("sha256").update(ADMIN_TOKEN).digest();
    return crypto.timingSafeEqual(a, b);
  }

  return async function handler(req) {
    const url = new URL(req.url);
    const path = url.pathname.replace(/\/+$/, "");
    const method = req.method.toUpperCase();
    try {
      if (path === "/api/config" && method === "GET") return json(CONFIG);

      if (path === "/api/state" && method === "GET") {
        const cur = await read();
        return json(buildState(cur ? cur.state : seed()));
      }

      if (path === "/api/orders" && method === "POST") {
        if (Number(req.headers.get("content-length") || 0) > 10_000) return err("Request too large.", 413);
        const b = await req.json().catch(() => ({}));
        const mats = parseMats(b.mats);
        if (!mats) return err("Invalid mat selection.");
        const name = cleanName(b.name);
        const email = String(b.email ?? "").trim().slice(0, 120);
        const phone = String(b.phone ?? "").replace(/[^\d+()\-\s]/g, "").trim().slice(0, 30);
        const notes = String(b.notes ?? "").replace(/[\u0000-\u001f<>]/g, " ").trim().slice(0, 500);
        const display = cleanName(b.displayName);
        const pay = b.method === "card" ? "card" : "bank";
        if (!name) return err("Please enter your name.");
        if (!EMAIL_RE.test(email)) return err("Please enter a valid email address.");
        if (phone.replace(/\D/g, "").length < 8) return err("Please enter a valid phone number.");
        if (b.agree !== true) return err("Please agree to the terms to continue.");
        if (pay === "card" && !CONFIG.donateUrl) return err("Card payment is not available.");

        const out = await mutate((s) => {
          const taken = mats.filter((n) => s.mats[n]);
          if (taken.length) return { abort: true, taken };
          const id = s.nextId++;
          const createdAt = Date.now();
          const order = { id, status: "paid", method: pay, name, email, phone, notes, mats, total: mats.length * CONFIG.pricePerMat, createdAt, paidAt: createdAt };
          s.orders.unshift(order);
          for (const n of mats) s.mats[n] = { status: "funded", name: display, order: id };
          return { order };
        });
        if (out.abort) {
          const t = out.taken;
          return err(`Mat${t.length > 1 ? "s" : ""} ${t.join(", ")} ${t.length > 1 ? "were" : "was"} just taken. Please choose other mats.`, 409, { taken: t });
        }
        const o = pubOrder(out.order);
        const res = { ...o };
        if (pay === "bank") res.bank = { ...BANK, reference: o.ref };
        else res.payUrl = `${CONFIG.donateUrl}${CONFIG.donateUrl.includes("?") ? "&" : "?"}amount=${o.total}&reference=${o.ref}&mats=${o.mats.join(",")}`;
        return json(res);
      }

      // ---- committee only ----
      if (path.startsWith("/api/admin/")) {
        if (!isAdmin(req)) return err("Unauthorized", 401);

        if (path === "/api/admin/state" && method === "GET") {
          const cur = await read();
          return json(buildState(cur ? cur.state : seed(), true));
        }
        if (path === "/api/admin/orders" && method === "GET") {
          const cur = await read();
          const s = cur ? cur.state : seed();
          return json(s.orders.slice(0, 200).map((o) => ({ ...pubOrder(o), name: o.name, email: o.email, phone: o.phone, notes: o.notes, paidAt: o.paidAt })));
        }
        if (path === "/api/admin/export" && method === "GET") {
          const cur = await read();
          const s = cur ? cur.state : seed();
          const rows = s.orders.map((o) => ({ ...pubOrder(o), name: o.name, email: o.email, phone: o.phone, notes: o.notes, display: (s.mats[o.mats[0]] && s.mats[o.mats[0]].order === o.id && s.mats[o.mats[0]].name) || "" }));
          return new Response(ordersToCsv(rows.reverse()), { status: 200, headers: { "Content-Type": "text/csv; charset=utf-8", "Cache-Control": "no-store" } });
        }
        let m;
        if ((m = path.match(/^\/api\/admin\/orders\/(\d+)\/cancel$/)) && method === "POST") {
          const id = Number(m[1]);
          const out = await mutate((s) => {
            const o = s.orders.find((x) => x.id === id);
            if (!o) return { abort: true, notFound: true };
            for (const n of o.mats) if (s.mats[n] && s.mats[n].order === id) delete s.mats[n];
            o.status = "cancelled";
            return { ok: true };
          });
          return out.notFound ? err("Order not found.", 404) : json({ ok: true });
        }
        if ((path === "/api/admin/fund" || path === "/api/admin/release") && method === "POST") {
          const b = await req.json().catch(() => ({}));
          const mats = parseMats(b.mats);
          if (!mats) return err("Invalid mat selection.");
          const typed = cleanName(b.name);
          await mutate((s) => {
            for (const n of mats) {
              if (path.endsWith("/fund")) s.mats[n] = { status: "funded", name: typed || s.mats[n]?.name || "", ...(s.mats[n]?.order ? { order: s.mats[n].order } : {}) };
              else delete s.mats[n];
            }
            return { ok: true };
          });
          return json({ ok: true, mats });
        }
      }
      return err("Not found", 404);
    } catch (e) {
      console.error(e);
      return err("Something went wrong. Please try again.", 500);
    }
  };
}
