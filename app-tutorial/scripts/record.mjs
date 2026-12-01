// Starts a fresh local demo server (in-memory data), runs record-demo.mjs
// against it, then stops the server. Usage (in app-tutorial): node scripts/record.mjs
import { spawn } from "node:child_process";
import { existsSync, openSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, "../..");
const PORT = 8799;
const URL = `http://127.0.0.1:${PORT}`;
if (existsSync(join(REPO, ".dev.vars"))) {
  console.error(".dev.vars exists: the server could reach a real database. Record against the demo store only.");
  process.exit(1);
}

const LOG = join(HERE, "../.wrangler-demo.log");
const log = openSync(LOG, "w");
const server = spawn(`npx wrangler dev --port ${PORT} --ip 127.0.0.1`, { cwd: REPO, shell: true, stdio: ["pipe", log, log] });
const stop = () => { if (process.platform === "win32") spawn("taskkill", ["/pid", String(server.pid), "/T", "/F"], { stdio: "ignore" }); else server.kill(); };
// A failed start is usually a compile error in the Worker build, so show what wrangler said.
const tailOfLog = () => {
  try { return readFileSync(LOG, "utf8").split("\n").slice(-40).join("\n"); } catch { return "(no log)"; }
};
// Resolves with the /api/meta body once the worker answers, or null after the deadline.
async function waitForServer(deadlineMs) {
  const started = Date.now();
  let lastNote = 0;
  let attempts = 0;
  while (Date.now() - started < deadlineMs) {
    attempts++;
    try {
      const res = await fetch(`${URL}/api/meta`, { signal: AbortSignal.timeout(3000) });
      if (res.ok) {
        console.log(`… /api/meta answered 200 after ${attempts} attempt(s)`);
        return await res.json();
      }
      if (attempts % 20 === 0) console.log(`… /api/meta ${res.status} (attempt ${attempts})`);
    } catch (e) {
      if (attempts % 20 === 0) console.log(`… wait (attempt ${attempts}): ${e.name}: ${e.message}`);
    }
    // The first start also runs `npm run build`; say so instead of looking stuck.
    const waited = Date.now() - started;
    if (waited - lastNote >= 15000) {
      lastNote = waited;
      console.log(`… waiting for ${URL} (${Math.round(waited / 1000)} s, attempt ${attempts})`);
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  return null;
}
try {
  const meta = await waitForServer(300000);
  if (!meta) throw new Error(`demo server did not start\n--- .wrangler-demo.log (tail) ---\n${tailOfLog()}`);
  if (meta.dataMode !== "demo") {
    throw new Error(`refusing to record: ${URL} is in "${meta.dataMode}" mode, not demo`);
  }
  console.log(`demo server up at ${URL}`);
  const code = await new Promise((res) => spawn(process.execPath, [join(HERE, "record-demo.mjs")], { stdio: "inherit", env: { ...process.env, KPV_URL: URL } }).on("exit", res));
  process.exitCode = code ?? 1;
} finally {
  stop();
}
