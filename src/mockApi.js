// Preview only: stands in for the Node server so the app can run inside a static page.
// Mirrors the server's rules (all or nothing holds, order numbers, admin actions).
export function installMock() {
  const CONFIG = {
    org: "Bazm-e-Ahlebait of WA", eyebrow: "Centre Project Fundraiser", title: "Help us build our centre",
    note: "Every mat brings us closer.", totalMats: 100, pricePerMat: 1000, currency: "AUD",
    donateUrl: "https://example.com/pay", donateLabel: "Card or PayPal",
    payInstructions: "Please pay by bank transfer and use your order number as the reference.",
  };
  const BANK = { accountName: "Bazm-e-Ahlebait of WA Inc. (sample)", bsb: "000-000", accountNumber: "00000000" };
  const TOKEN = "demo";
  const N = CONFIG.totalMats;
  const now = () => Date.now();

  let db = {
    mats: { 1: { status: "funded", name: "Syed Hussain" }, 6: { status: "funded", name: "Syed Hussain" }, 8: { status: "funded", name: "Syed Hussain" }, 63: { status: "funded", name: "" } },
    orders: [],
  };
  try { const saved = JSON.parse(localStorage.getItem("bazm-demo-db")); if (saved && saved.mats) db = saved; } catch { /* storage may be unavailable */ }
  const bc = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("bazm-demo") : null;
  const sources = new Set();

  const ref = (id) => "BZM-" + String(id).padStart(4, "0");
  const pub = (o) => ({ id: o.id, ref: ref(o.id), status: o.status, method: o.method, total: o.total, mats: o.mats, createdAt: o.createdAt });
  function state(admin) {
    const mats = {}; let funded = 0, pending = 0;
    for (const [n, m] of Object.entries(db.mats)) {
      if (m.status === "funded") { funded++; mats[n] = { status: "funded", name: m.name }; }
      else { pending++; mats[n] = admin ? { status: "pending", name: m.name, at: m.at } : { status: "pending" }; }
    }
    return { mats, funded, pending, raised: funded * CONFIG.pricePerMat, goal: N * CONFIG.pricePerMat, updatedAt: now() };
  }
  function emit() {
    const data = JSON.stringify(state(false));
    sources.forEach((s) => s._fire("state", { data }));
  }
  function save() { try { localStorage.setItem("bazm-demo-db", JSON.stringify(db)); } catch { /* ignore */ } }
  function changed() { save(); emit(); bc && bc.postMessage({ db }); }
  if (bc) {
    bc.onmessage = (e) => {
      if (e.data.hello) { bc.postMessage({ db }); return; }   // a new tab asked for the current data
      db = e.data.db; save(); emit();
    };
    bc.postMessage({ hello: true });
  }

  class FakeEventSource {
    static CONNECTING = 0; static OPEN = 1; static CLOSED = 2;
    constructor() {
      this.readyState = 0; this._l = {}; sources.add(this);
      setTimeout(() => { this.readyState = 1; this.onopen && this.onopen(); this._fire("state", { data: JSON.stringify(state(false)) }); }, 150);
    }
    addEventListener(t, f) { (this._l[t] ||= []).push(f); }
    _fire(t, ev) { (this._l[t] || []).forEach((f) => f(ev)); }
    close() { this.readyState = 2; sources.delete(this); }
  }
  window.EventSource = FakeEventSource;

  const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
  const err = (m, status = 400, extra = {}) => json({ error: m, ...extra }, status);
  const parseMats = (v) => {
    if (!Array.isArray(v) || !v.length || v.length > N) return null;
    const s = new Set();
    for (const x of v) { if (!Number.isInteger(x) || x < 1 || x > N) return null; s.add(x); }
    return [...s].sort((a, b) => a - b);
  };
  const clean = (v) => String(v ?? "").replace(/[<>]/g, "").trim().slice(0, 60);

  function handle(url, method, body, headers) {
    const admin = headers["x-admin-token"] === TOKEN;
    const need = () => (admin ? null : err("Unauthorized", 401));
    if (url === "/api/config") return json(CONFIG);
    if (url === "/api/state") return json(state(false));
    if (url === "/api/orders" && method === "POST") {
      const mats = parseMats(body.mats); if (!mats) return err("Invalid mat selection.");
      const name = clean(body.name), email = String(body.email || "").trim(), phone = String(body.phone || "").trim();
      if (!name) return err("Please enter your name.");
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return err("Please enter a valid email address.");
      if (phone.replace(/\D/g, "").length < 8) return err("Please enter a valid phone number.");
      if (body.agree !== true) return err("Please agree to the terms to continue.");
      const taken = mats.filter((n) => db.mats[n]);
      if (taken.length) return err(`Mat${taken.length > 1 ? "s" : ""} ${taken.join(", ")} ${taken.length > 1 ? "were" : "was"} just taken. Please choose other mats.`, 409, { taken });
      const id = db.orders.reduce((m, o) => Math.max(m, o.id), 0) + 1;
      const method2 = body.method === "card" ? "card" : "bank";
      const o = { id, status: "paid", method: method2, name, email, phone, notes: clean(body.notes), mats, total: mats.length * CONFIG.pricePerMat, createdAt: now() };
      db.orders.unshift(o);
      mats.forEach((n) => { db.mats[n] = { status: "funded", name: clean(body.displayName), order: id }; });
      changed();
      const out = { ...pub(o) };
      if (method2 === "bank") out.bank = { ...BANK, reference: ref(id) };
      else out.payUrl = `${CONFIG.donateUrl}?amount=${o.total}&reference=${ref(id)}&mats=${mats.join(",")}`;
      return json(out);
    }
    if (url === "/api/admin/state") return need() || json(state(true));
    if (url === "/api/admin/orders") return need() || json(db.orders.map((o) => ({ ...pub(o), name: o.name, email: o.email, phone: o.phone, notes: o.notes })));
    let m;
    if ((m = url.match(/^\/api\/admin\/orders\/(\d+)\/(paid|cancel)$/))) {
      const d = need(); if (d) return d;
      const o = db.orders.find((x) => x.id === Number(m[1])); if (!o) return err("Order not found.", 404);
      if (m[2] === "paid") { o.mats.forEach((n) => { db.mats[n] = { status: "funded", name: db.mats[n]?.name || "" }; }); o.status = "paid"; }
      else {
        o.mats.forEach((n) => { if (db.mats[n]?.order === o.id) delete db.mats[n]; }); o.status = "cancelled";
      }
      changed(); return json({ ok: true });
    }
    if (url === "/api/admin/fund" || url === "/api/admin/release") {
      const d = need(); if (d) return d;
      const mats = parseMats(body.mats); if (!mats) return err("Invalid mat selection.");
      mats.forEach((n) => { if (url.endsWith("fund")) db.mats[n] = { status: "funded", name: clean(body.name) || db.mats[n]?.name || "" }; else delete db.mats[n]; });
      changed(); return json({ ok: true, mats });
    }
    return err("Not found", 404);
  }

  const realFetch = window.fetch.bind(window);
  window.fetch = (input, init = {}) => {
    const url = typeof input === "string" ? input : input.url;
    if (!url.startsWith("/api/")) return realFetch(input, init);
    const headers = Object.fromEntries(Object.entries(init.headers || {}).map(([k, v]) => [k.toLowerCase(), v]));
    let body = {}; try { body = init.body ? JSON.parse(init.body) : {}; } catch { /* ignore */ }
    return new Promise((r) => setTimeout(() => r(handle(url, (init.method || "GET").toUpperCase(), body, headers)), 120));
  };
}
