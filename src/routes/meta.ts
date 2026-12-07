// Public: which data mode this deployment runs in, so the app can show a banner.
// seedRows (how many mock rows are still loaded) is only revealed to an admin.
import { newRouter } from "../app";
import { getStore } from "../store";
import { authSecret, verifyToken } from "../auth";
import { dataMode } from "../dataMode";

const r = newRouter();

r.get("/meta", async (c) => {
  // null = unknown: only an authenticated admin is told how many mock rows remain.
  const body: { dataMode: ReturnType<typeof dataMode>; seedRows: number | null } = { dataMode: dataMode(c.env), seedRows: null };
  const header = c.req.header("Authorization") || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;
  const payload = token ? await verifyToken(token, authSecret(c.env)) : null;
  if (!payload) return c.json(body);
  const store = getStore(c.env);
  // This endpoint runs on every app boot, and the client swallows its failure. A
  // database that is briefly unreachable must not fail the whole boot, so it only
  // costs the extra figure an admin sees; the data mode is still answered.
  try {
    const account = await store.staffAccount(payload.sub);
    const isAdmin = Boolean(account && account.active && account.token_version === payload.tokenVersion && account.role === "admin");
    if (isAdmin) body.seedRows = (await store.seedCounts()).reduce((sum, row) => sum + Number(row.seed_rows), 0);
  } catch (err) {
    console.error("[meta] database unavailable; answering the data mode alone", err);
  }
  return c.json(body);
});

// Small public probe used by the browser before retrying a failed read. It
// deliberately returns no tenant data: success proves both the Worker and its
// database connection are usable; failure distinguishes an upstream outage.
r.get("/ready", async (c) => {
  const started = Date.now();
  try {
    await getStore(c.env).branches();
    return c.json({ ok: true, worker: "ready", database: "ready", latencyMs: Date.now() - started });
  } catch (err) {
    console.error("[ready] database unavailable", err);
    return c.json({ ok: false, worker: "ready", database: "unavailable", latencyMs: Date.now() - started }, 503);
  }
});

export default r;
