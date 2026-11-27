async function request(url, { method = "GET", body, token } = {}) {
  const res = await fetch(url, {
    method,
    headers: {
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(token ? { "x-admin-token": token } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = null;
  try { data = await res.json(); } catch { /* empty body */ }
  if (!res.ok) {
    const err = new Error(data?.error || `Request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

export const getConfig = () => request("/api/config");
export const createOrder = (payload) => request("/api/orders", { method: "POST", body: payload });
export const adminState = (token) => request("/api/admin/state", { token });
export const adminFund = (token, mats, name) => request("/api/admin/fund", { method: "POST", body: { mats, name }, token });
export const adminRelease = (token, mats) => request("/api/admin/release", { method: "POST", body: { mats }, token });
export async function adminExport(token) {
  const res = await fetch("/api/admin/export", { headers: { "x-admin-token": token } });
  if (!res.ok) throw new Error(res.status === 401 ? "Unauthorized" : `Export failed (${res.status})`);
  return res.text();
}
export const adminOrders = (token) => request("/api/admin/orders", { token });
export const adminOrderPaid = (token, id) => request(`/api/admin/orders/${id}/paid`, { method: "POST", token });
export const adminOrderCancel = (token, id) => request(`/api/admin/orders/${id}/cancel`, { method: "POST", token });
