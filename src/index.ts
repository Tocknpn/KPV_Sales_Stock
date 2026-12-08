import { HttpError, newRouter } from "./app";
import { StoreError } from "./store";
import { storeErrorResponse } from "./storeErrors";
import { requireAuth } from "./auth";
import metaRoutes from "./routes/meta";
import authRoutes from "./routes/auth";
import stockRoutes from "./routes/stock";
import transferRoutes from "./routes/transfers";
import moveRoutes from "./routes/moves";
import documentRoutes from "./routes/documents";
import insightRoutes from "./routes/insights";
import settingsRoutes from "./routes/settings";
import closedDayRoutes from "./routes/closedDays";
import replenishmentRoutes from "./routes/replenishment";
import auditRoutes from "./routes/audit";
import { beat } from "./heartbeat";
import type { Env } from "./types";

// The SPA and the API are served from the same origin, so no CORS headers are
// sent: other websites cannot call this API from a browser.
export const app = newRouter();

// One compact line per API request makes Cloudflare's free observability useful
// without storing customer data.  The request ID is also returned to the
// browser, so a user can include it in a support report.
app.use("/api/*", async (c, next) => {
  const requestId = crypto.randomUUID();
  const started = Date.now();
  c.set("requestId", requestId);
  c.set("dbCalls", 0);
  c.header("X-Request-ID", requestId);
  try {
    await next();
  } finally {
    console.info("[request]", {
      requestId,
      route: c.req.path,
      method: c.req.method,
      status: c.res.status,
      elapsedMs: Date.now() - started,
      dbCalls: c.get("dbCalls") ?? 0,
    });
  }
});

// Public + login routes first (each guards itself), then everything else
// sits behind one requireAuth.
app.route("/api", authRoutes);
app.route("/api", metaRoutes);
app.use("/api/*", requireAuth);
app.route("/api", stockRoutes);
app.route("/api", transferRoutes);
app.route("/api", moveRoutes);
app.route("/api", documentRoutes);
app.route("/api", insightRoutes);
app.route("/api", settingsRoutes);
app.route("/api", closedDayRoutes);
app.route("/api", replenishmentRoutes);
app.route("/api", auditRoutes);

app.onError((err, c) => {
  if (err instanceof HttpError) {
    return c.json({ error: err.message, code: err.code ?? null, ...(err.extra ?? {}) }, err.status as 400);
  }
  if (err instanceof StoreError) {
    console.error(`[store ${err.code}] ${err.message}`);
    const { status, body } = storeErrorResponse(err);
    return c.json(body, status as 400);
  }
  console.error(err);
  return c.json({ error: "Something went wrong on the server", code: "SERVER_ERROR" }, 500);
});

app.notFound((c) => c.json({ error: "Not found", code: "NOT_FOUND" }, 404));

// fetch serves the app; scheduled is the heartbeat cron (wrangler.jsonc).
export default {
  fetch: app.fetch,
  scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(beat(env));
  },
};
