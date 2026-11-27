import { useEffect, useMemo, useState } from "react";
import Defs from "./Defs.jsx";
import { useTally } from "./useTally.js";
import { createOrder, adminState, adminFund, adminRelease, adminOrders, adminOrderPaid, adminOrderCancel, adminExport } from "./api.js";

const clean = (n, d) => n.toFixed(d).replace(/\.?0+$/, "");

export default function App() {
  const { config, state, conn, refresh } = useTally();
  const [selected, setSelected] = useState(() => new Set());
  const [panel, setPanel] = useState(null); // { kind: 'pledge' | 'fund' | 'release' | 'done', ... }
  const [name, setName] = useState("");
  const [form, setForm] = useState({ name: "", email: "", phone: "", displayName: "", notes: "", method: "bank", agree: false });
  const setF = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value }));
  const [orders, setOrders] = useState([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  // Admin (committee) mode, opened with /#admin
  const [token, setToken] = useState(() => sessionStorage.getItem("bazmAdminToken") || "");
  const [tokenInput, setTokenInput] = useState("");
  const [showLogin, setShowLogin] = useState(() => window.location.hash === "#admin");
  const [adminData, setAdminData] = useState(null);
  const [loginErr, setLoginErr] = useState("");
  const adminOn = !!adminData;

  useEffect(() => {
    const onHash = () => setShowLogin(window.location.hash === "#admin");
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  // Fetch (and keep fresh) the admin view whenever the public tally changes.
  useEffect(() => {
    if (!token || !showLogin) return;
    let cancelled = false;
    Promise.all([adminState(token), adminOrders(token)])
      .then(([d, o]) => { if (!cancelled) { setAdminData(d); setOrders(o); setLoginErr(""); } })
      .catch((e) => {
        if (cancelled) return;
        if (e.status === 401) {
          sessionStorage.removeItem("bazmAdminToken");
          setToken("");
          setAdminData(null);
          setLoginErr("That token wasn't accepted.");
        }
      });
    return () => { cancelled = true; };
  }, [token, showLogin, state?.updatedAt]);

  const mats = (adminOn ? adminData.mats : state?.mats) || {};

  // Drop selections that someone else just took (public mode only).
  useEffect(() => {
    if (adminOn || !state) return;
    setSelected((prev) => {
      const next = new Set([...prev].filter((n) => !state.mats[n]));
      return next.size === prev.size ? prev : next;
    });
  }, [state, adminOn]);

  const fmt = useMemo(
    () => (n) =>
      new Intl.NumberFormat("en-AU", { style: "currency", currency: config?.currency || "AUD", maximumFractionDigits: 0 }).format(n),
    [config]
  );

  if (!config || !state) {
    return (
      <main className="wrap">
        <Defs />
        <p className="status">{conn === "offline" ? "The live tally is unavailable right now." : "Loading live tally…"}</p>
      </main>
    );
  }

  const N = config.totalMats;
  const PRICE = config.pricePerMat;
  const goal = N * PRICE;
  const raised = state.funded * PRICE;
  const ids = [...selected].sort((a, b) => a - b);
  const total = ids.length * PRICE;

  const toggle = (n) => {
    if (!adminOn && mats[n]) return;
    setPanel(null);
    setMsg("");
    setSelected((prev) => {
      const next = new Set(prev);
      next.has(n) ? next.delete(n) : next.add(n);
      return next;
    });
  };

  // Quantity stepper (like the quantity box on the committee's donation page): adds the lowest free mats.
  const stepQty = (delta) => {
    setPanel(null); setMsg("");
    setSelected((prev) => {
      const next = new Set(prev);
      if (delta > 0) {
        for (let n = 1; n <= N; n++) if (!mats[n] && !next.has(n)) { next.add(n); break; }
      } else if (next.size) next.delete(Math.max(...next));
      return next;
    });
  };

  const clear = () => { setSelected(new Set()); setPanel(null); setMsg(""); };

  const openPanel = (kind) => {
    setMsg("");
    setPanel({ kind });
    requestAnimationFrame(() => document.getElementById("panel")?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };

  async function submitOrder(e) {
    e.preventDefault();
    setBusy(true); setMsg("");
    try {
      const order = await createOrder({ mats: ids, ...form });
      refresh();
      setSelected(new Set());
      setPanel({ kind: "done", order });
      setForm((f) => ({ ...f, notes: "", agree: false }));
    } catch (err) {
      setMsg(err.message);
      refresh();
    } finally { setBusy(false); }
  }

  async function orderAction(id, action) {
    setBusy(true); setMsg("");
    try {
      await (action === "paid" ? adminOrderPaid(token, id) : adminOrderCancel(token, id));
      setOrders(await adminOrders(token));
      refresh();
    } catch (err) {
      setMsg(err.message);
    } finally { setBusy(false); }
  }

  async function submitAdmin(kind) {
    setBusy(true); setMsg("");
    try {
      if (kind === "fund") await adminFund(token, ids, name.trim());
      else await adminRelease(token, ids);
      setMsg(kind === "fund" ? `Mats ${ids.join(", ")} marked as funded.` : `Mats ${ids.join(", ")} released.`);
      setSelected(new Set());
      setPanel(null);
      setName("");
      refresh();
    } catch (e) {
      setMsg(e.message);
    } finally { setBusy(false); }
  }

  async function downloadCsv() {
    setBusy(true); setMsg("");
    try {
      const text = await adminExport(token);
      const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = `bazm-orders-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch (err) {
      setMsg(err.message);
    } finally { setBusy(false); }
  }

  function login(e) {
    e.preventDefault();
    const t = tokenInput.trim();
    if (!t) return;
    sessionStorage.setItem("bazmAdminToken", t);
    setToken(t);
    setTokenInput("");
  }

  function logout() {
    sessionStorage.removeItem("bazmAdminToken");
    setToken(""); setAdminData(null); clear();
    window.history.replaceState(null, "", window.location.pathname);
    setShowLogin(false);
  }

  const statusText =
    conn === "live"
      ? `Live tally. Updates automatically.${state.pending ? ` ${state.pending} ${state.pending === 1 ? "mat is" : "mats are"} reserved, awaiting payment.` : ""}`
      : conn === "connecting"
      ? "Reconnecting to the live tally…"
      : "The live tally is unavailable right now.";

  return (
    <>
      <Defs />
      <main className={`wrap${adminOn ? " admin-on" : ""}`}>
        <header className="top">
          <div className="brand">
            <img src={`${import.meta.env.BASE_URL}logo.png`} alt={config.org} />
          </div>
          <div className="live"><i className={conn === "live" ? "" : "off"} />{conn === "live" ? "Live tally" : "Reconnecting"}</div>
        </header>

        {import.meta.env.VITE_MOCK && (
          <p className="demo">Preview with sample data. Nothing here is real. Placing an order counts it straight away. Committee view: add <b>#admin</b> to the address and use token <b>demo</b>.</p>
        )}

        <section className="hero">
          <div className="eyebrow">{config.eyebrow}</div>
          <h1>{config.title.replace(/[.]?$/, "")}<span className="dot">.</span></h1>
          <p className="sub">{N} prayer mats. <b>{fmt(PRICE)} each.</b> One lasting impact.</p>
        </section>

        <section>
          <div className="counter">
            <div>
              <p className="label">Mats funded</p>
              <div className="shares"><span>{state.funded}</span><small>/ {N}</small></div>
            </div>
            <p className="note">{config.note}</p>
          </div>
          <div
            className="bar"
            role="progressbar"
            aria-label="Funding progress"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Number((raised / goal * 100).toFixed(2))}
            style={{ "--pct": `${state.funded / N * 100}%`, "--pend": `${state.pending / N * 100}%` }}
          >
            <span className="done" /><span className="pend" />
          </div>
          <div className="bar-meta">
            <b>{clean(raised / goal * 100, 2)}% funded</b>
            <span>{fmt(Math.max(goal - raised, 0))} to go</span>
          </div>
        </section>

        <section className="money">
          <div className="raised"><p>Total raised</p><strong>{fmt(raised)}</strong></div>
          <div><p>Our goal</p><strong>{fmt(goal)}</strong></div>
        </section>

        <section>
          <div className="grid-head">
            <h2>{adminOn ? "Manage mats" : "Choose your mats"}</h2>
            <p>{adminOn ? "Tap any mat to select it, then mark it funded or release it." : `Tap a mat to select it. Each mat is ${fmt(PRICE)}.`}</p>
          </div>
          {!adminOn && (
            <div className="qty" role="group" aria-label="Quick pick">
              <span>Quick pick</span>
              <button type="button" aria-label="Fewer mats" onClick={() => stepQty(-1)} disabled={ids.length === 0}>−</button>
              <output aria-live="polite">{ids.length}</output>
              <button type="button" aria-label="More mats" onClick={() => stepQty(1)}>+</button>
              <small>or tap mats below</small>
            </div>
          )}
          <div className="mats">
            {Array.from({ length: N }, (_, i) => {
              const n = i + 1;
              const m = mats[n];
              const isSel = selected.has(n);
              const locked = !!m && !adminOn;
              const label = `Mat ${n}${m ? (m.status === "funded" ? `: funded${m.name ? " by " + m.name : ""}` : `: reserved${adminOn && m.name ? " by " + m.name : ""}, awaiting payment`) : `: ${fmt(PRICE)}`}`;
              return (
                <button
                  key={n}
                  type="button"
                  className="mat"
                  disabled={locked}
                  aria-pressed={isSel}
                  title={label}
                  aria-label={label}
                  onClick={() => toggle(n)}
                >
                  <svg viewBox="0 0 60 84" aria-hidden="true"><use href="#mat-off" /></svg>
                  {m?.status === "pending" && <svg viewBox="0 0 60 84" aria-hidden="true"><use href="#mat-pending" /></svg>}
                  {m?.status === "funded" && <svg viewBox="0 0 60 84" aria-hidden="true"><use href="#mat-on" /></svg>}
                  {isSel && (
                    <>
                      <svg viewBox="0 0 60 84" aria-hidden="true"><use href="#mat-sel" /></svg>
                      <svg className="tick" viewBox="0 0 24 24" aria-hidden="true">
                        <path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="#171717" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    </>
                  )}
                </button>
              );
            })}
          </div>
          <div className="key">
            <span><i className="k-on" />Funded</span>
            {state.pending > 0 && <span><i className="k-pend" />Reserved, awaiting payment</span>}
            <span><i className="k-sel" />Your selection</span>
            <span><i className="k-off" />Available</span>
          </div>
          <p className="status" aria-live="polite">{statusText}</p>
          {msg && !panel && <p className="c-msg">{msg}</p>}
        </section>

        {panel && (
          <section className="confirm show" id="panel" aria-live="polite">
            {panel.kind === "checkout" && (
              <form onSubmit={submitOrder}>
                <h3>Your order</h3>
                <p>{ids.length} {ids.length === 1 ? "mat" : "mats"} × {fmt(PRICE)} = <b>{fmt(total)}</b>. Mats {ids.join(", ")}.</p>
                <div className="form-grid">
                  <div><label className="field" htmlFor="f-name">Full name *</label>
                    <input id="f-name" type="text" required maxLength={60} autoComplete="name" value={form.name} onChange={setF("name")} /></div>
                  <div><label className="field" htmlFor="f-phone">Phone *</label>
                    <input id="f-phone" type="tel" required maxLength={30} autoComplete="tel" value={form.phone} onChange={setF("phone")} /></div>
                  <div className="span2"><label className="field" htmlFor="f-email">Email address *</label>
                    <input id="f-email" type="email" required maxLength={120} autoComplete="email" value={form.email} onChange={setF("email")} /></div>
                  <div className="span2"><label className="field" htmlFor="f-display">Name shown on your mats (optional)</label>
                    <input id="f-display" type="text" maxLength={60} placeholder="Leave blank to stay anonymous" value={form.displayName} onChange={setF("displayName")} /></div>
                  <div className="span2"><label className="field" htmlFor="f-notes">Order notes (optional)</label>
                    <input id="f-notes" type="text" maxLength={500} value={form.notes} onChange={setF("notes")} /></div>
                </div>
                <fieldset className="pay">
                  <legend>Payment method</legend>
                  <label className="opt"><input type="radio" name="method" value="bank" checked={form.method === "bank"} onChange={setF("method")} />
                    <span><b>Bank transfer</b><small>Pay directly into our bank account using your order number as the reference.</small></span></label>
                  {config.donateUrl && (
                    <label className="opt"><input type="radio" name="method" value="card" checked={form.method === "card"} onChange={setF("method")} />
                      <span><b>{config.donateLabel}</b><small>You will be taken to a secure payment page after placing the order.</small></span></label>
                  )}
                </fieldset>
                <label className="agree"><input type="checkbox" required checked={form.agree} onChange={setF("agree")} />
                  <span>I agree to the terms and conditions and the privacy policy. My details are used only to process this donation.</span></label>
                <div className="c-actions">
                  <button type="submit" className="btn btn-go" disabled={busy}>{busy ? "Placing order…" : `Place order ${fmt(total)}`}</button>
                </div>
              </form>
            )}
            {panel.kind === "done" && (
              <>
                <h3>Thank you. Order {panel.order.ref} placed.</h3>
                <p>
                  Mats {panel.order.mats.join(", ")} ({fmt(panel.order.total)}) are now on the tally.
                  {panel.order.bank ? " Please complete your bank transfer using the details below." : " Please complete your payment using the button below."}
                </p>
                {panel.order.bank && (
                  <dl className="bank">
                    {panel.order.bank.accountName && (<><dt>Account name</dt><dd>{panel.order.bank.accountName}</dd></>)}
                    {panel.order.bank.bsb && (<><dt>BSB</dt><dd>{panel.order.bank.bsb}</dd></>)}
                    {panel.order.bank.accountNumber && (<><dt>Account number</dt><dd>{panel.order.bank.accountNumber}</dd></>)}
                    <dt>Amount</dt><dd>{fmt(panel.order.total)}</dd>
                    <dt>Reference</dt><dd><b>{panel.order.bank.reference}</b></dd>
                  </dl>
                )}
                {panel.order.bank && !panel.order.bank.accountNumber && <p>{config.payInstructions}</p>}
                {panel.order.payUrl && (
                  <div className="c-actions">
                    <a className="btn btn-go" href={panel.order.payUrl} target="_blank" rel="noreferrer">Pay {fmt(panel.order.total)} now</a>
                  </div>
                )}
                <p className="c-msg">Please keep your order number: {panel.order.ref}.</p>
              </>
            )}
            {panel.kind === "fund" && (
              <>
                <h3>Mark {ids.length} {ids.length === 1 ? "mat" : "mats"} as funded</h3>
                <p>Mats {ids.join(", ")} ({fmt(total)}). Leave the name blank to keep any name already on the mat.</p>
                <label className="field" htmlFor="donor">Donor name</label>
                <input type="text" id="donor" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
                <div className="c-actions">
                  <button type="button" className="btn btn-go" disabled={busy} onClick={() => submitAdmin("fund")}>{busy ? "Saving…" : "Confirm payment received"}</button>
                </div>
              </>
            )}
            {panel.kind === "release" && (
              <>
                <h3>Release {ids.length} {ids.length === 1 ? "mat" : "mats"}</h3>
                <p>Mats {ids.join(", ")} will become available again for anyone to choose.</p>
                <div className="c-actions">
                  <button type="button" className="btn btn-go" disabled={busy} onClick={() => submitAdmin("release")}>{busy ? "Saving…" : "Release mats"}</button>
                </div>
              </>
            )}
            {msg && <p className="c-msg">{msg}</p>}
          </section>
        )}

        {showLogin && !adminOn && (
          <form className="admin show" onSubmit={login}>
            <h3>Committee sign in</h3>
            <p>Enter the admin token to confirm payments and release mats.</p>
            <input type="password" placeholder="Admin token" autoComplete="current-password" value={tokenInput} onChange={(e) => setTokenInput(e.target.value)} />
            <div className="c-actions" style={{ marginTop: 12 }}>
              <button type="submit" className="btn btn-go">Sign in</button>
            </div>
            {loginErr && <p className="c-msg">{loginErr}</p>}
          </form>
        )}

        {adminOn && (
          <section className="admin show">
            <div className="admin-head">
              <h3>Orders ({orders.length})</h3>
              {!import.meta.env.VITE_MOCK && (
                <button type="button" className="btn btn-ghost" disabled={busy} onClick={downloadCsv}>Download CSV</button>
              )}
            </div>
            {msg && <p className="c-msg">{msg}</p>}
            {orders.length === 0 ? (
              <p>No orders yet.</p>
            ) : (
              <ul className="pend-list">
                {orders.map((o) => (
                  <li key={o.id}>
                    <div>
                      <strong>{o.ref} · {o.name} <em className={`tag ${o.status}`}>{o.status}</em></strong>
                      <span>Mats {o.mats.join(", ")} · {fmt(o.total)} · {o.method === "bank" ? "Bank transfer" : "Card / PayPal"}</span>
                      <span>{o.email} · {o.phone}</span>
                      {o.notes && <span>Note: {o.notes}</span>}
                      <span>{new Date(o.createdAt).toLocaleString("en-AU")}</span>
                    </div>
                    <div className="row-actions">
                      {o.status === "pending" && <button type="button" className="btn btn-go sm" disabled={busy} onClick={() => orderAction(o.id, "paid")}>Mark paid</button>}
                      {o.status !== "cancelled" && <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => orderAction(o.id, "cancel")}>Cancel and free mats</button>}
                    </div>
                  </li>
                ))}
              </ul>
            )}
            <button type="button" className="btn btn-ghost" style={{ marginTop: 14 }} onClick={logout}>Sign out</button>
          </section>
        )}
      </main>

      <div className={`tray${ids.length > 0 && !panel ? " open" : ""}`}>
        <div className="tray-in">
          <div className="tray-txt">
            <strong>{fmt(total)}</strong>
            <span>{ids.length} {ids.length === 1 ? "mat" : "mats"}: {ids.join(", ")}</span>
          </div>
          <div className="tray-btns">
            <button type="button" className="btn btn-clear" onClick={clear}>Clear</button>
            {adminOn ? (
              <>
                <button type="button" className="btn btn-unpay" onClick={() => openPanel("release")}>Release</button>
                <button type="button" className="btn btn-give" onClick={() => openPanel("fund")}>Mark funded</button>
              </>
            ) : (
              <button type="button" className="btn btn-give" onClick={() => openPanel("checkout")}>Give {fmt(total)}</button>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
