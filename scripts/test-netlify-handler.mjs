// Runs the Netlify handler against an in-memory store that mimics Blobs conditional writes.
import { createHandler } from "../netlify/lib/handler.mjs";
import assert from "node:assert/strict";

function fakeStore() {
  let data = null, etag = null, n = 0;
  const lag = () => new Promise((r) => setTimeout(r, Math.random() * 15));
  return {
    async getWithMetadata() { await lag(); return data === null ? null : { data: JSON.parse(data), etag, metadata: {} }; },
    async setJSON(_k, v, o = {}) {
      await lag();
      if (o.onlyIfNew && data !== null) return { modified: false };
      if (o.onlyIfMatch && o.onlyIfMatch !== etag) return { modified: false };
      data = JSON.stringify(v); etag = `"e${++n}"`; return { modified: true, etag };
    },
  };
}
const store = fakeStore();
const h = createHandler(() => store, { ADMIN_TOKEN: "secret", DONATE_URL: "https://pay.example/x", BANK_BSB: "123456" });
const call = (path, method = "GET", body, headers = {}) =>
  h(new Request("http://x" + path, { method, headers: { "content-type": "application/json", ...headers }, body: body ? JSON.stringify(body) : undefined }))
    .then(async (r) => ({ status: r.status, body: await r.json() }));
const order = (mats, extra = {}) => call("/api/orders", "POST", { mats, name: "Donor", email: "d@x.co", phone: "0400111222", agree: true, ...extra });

// 1. seed state
let r = await call("/api/state"); assert.equal(r.body.funded, 4); assert.equal(r.body.raised, 4000);

// 2. 25 people race for mats 10 and 11: exactly one wins
const race = await Promise.all(Array.from({ length: 25 }, (_, i) => order([10, 11], { name: "P" + i })));
const winners = race.filter((x) => x.status === 200), losers = race.filter((x) => x.status === 409);
assert.equal(winners.length, 1); assert.equal(losers.length, 24);
r = await call("/api/state"); assert.equal(r.body.funded, 6);

// 3. 30 people each take a different mat at once: all succeed, no lost updates, unique order numbers
const many = await Promise.all(Array.from({ length: 30 }, (_, i) => order([20 + i])));
assert.ok(many.every((x) => x.status === 200), "all distinct orders succeed");
assert.equal(new Set(many.map((x) => x.body.ref)).size, 30);
r = await call("/api/state"); assert.equal(r.body.funded, 36); assert.equal(r.body.raised, 36000);

// 4. partial overlap is all or nothing
r = await order([10, 60]); assert.equal(r.status, 409);
r = await call("/api/state"); assert.equal(r.body.mats["60"], undefined);

// 5. validation, privacy, auth
assert.equal((await order([1], { email: "bad" })).status, 400);
assert.equal((await order([1], { agree: false })).status, 400);
assert.equal((await order([0])).status, 400);
assert.equal(JSON.stringify((await call("/api/state")).body).includes("d@x.co"), false);
assert.equal((await call("/api/admin/orders")).status, 401);
assert.equal((await call("/api/admin/orders", "GET", null, { "x-admin-token": "wrong" })).status, 401);

// 6. admin sees orders, cancelling frees the mats and lowers the tally
const A = { "x-admin-token": "secret" };
const list = await call("/api/admin/orders", "GET", null, A); assert.equal(list.status, 200);
const mine = list.body.find((o) => o.mats.includes(10));
assert.ok(mine.email === "d@x.co");
assert.equal((await call(`/api/admin/orders/${mine.id}/cancel`, "POST", null, A)).status, 200);
r = await call("/api/state"); assert.equal(r.body.funded, 34); assert.equal(r.body.mats["10"], undefined);
assert.equal((await order([10, 11])).status, 200, "freed mats can be taken again");

// 7. manual fund/release and card order link
assert.equal((await call("/api/admin/release", "POST", { mats: [1] }, A)).status, 200);
const card = await order([90], { method: "card" }); assert.ok(card.body.payUrl.includes("reference=BZM-"));
// 8. bank details appear with the short variable names too
const h2 = createHandler(() => fakeStore(), { AccountName: "Bazm Inc", BSB: "066000", AccountNumber: "12345678" });
const b2 = await h2(new Request("http://x/api/orders", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ mats: [5], name: "D", email: "d@x.co", phone: "0400111222", agree: true }) })).then((r) => r.json());
assert.deepEqual(b2.bank, { accountName: "Bazm Inc", bsb: "066000", accountNumber: "12345678", reference: b2.ref });
// 9. CSV export: needs the token, includes every order, neutralises formulas
assert.equal((await h(new Request("http://x/api/admin/export"))).status, 401);
await order([95], { name: "=HYPERLINK(\"http://evil\")", phone: "+61 400 111 222", notes: 'He said "hi", ok' });
const csvRes = await h(new Request("http://x/api/admin/export", { headers: A }));
assert.equal(csvRes.status, 200); assert.match(csvRes.headers.get("content-type"), /text\/csv/);
const raw = new Uint8Array(await csvRes.arrayBuffer());
assert.deepEqual([...raw.slice(0, 3)], [0xef, 0xbb, 0xbf], "starts with a UTF-8 BOM so Excel reads it correctly");
const csv = new TextDecoder("utf-8", { ignoreBOM: true }).decode(raw).replace(/^\uFEFF/, "");
assert.ok(csv.startsWith('"Order","Status"'));
assert.ok(csv.includes('"\'=HYPERLINK'), "formula neutralised");
assert.ok(csv.includes('"+61 400 111 222"'), "normal phone untouched");
assert.ok(csv.includes('"He said ""hi"", ok"'), "quotes escaped");
const dataRows = csv.trim().split("\r\n").length - 1;
assert.ok(dataRows >= 30, "contains all orders, not just 200 or 1: " + dataRows);
console.log("all handler tests passed; final rev:", (await call("/api/state")).body.updatedAt);
