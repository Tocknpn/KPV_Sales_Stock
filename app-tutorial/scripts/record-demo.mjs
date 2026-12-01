// Records the KPV Stock walkthrough on the LOCAL DEMO server (in-memory data,
// never the live database) as public/raw-demo.webm, plus src/demo-steps.json
// (when each step and each tap happened) for the Remotion composition.
//
//   1. In the repo root:   npx wrangler dev --port 8787   (no .dev.vars = demo data)
//      Restart it before each recording so the demo data starts fresh.
//   2. In app-tutorial:    node scripts/record-demo.mjs
//
// Phone screen: 432 x 768 CSS px at 2.5x = 1080 x 1920 video.
import { chromium } from "playwright";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const BASE = (process.env.KPV_URL || "http://127.0.0.1:8787").replace(/\/$/, "");
const TEXT = JSON.parse(readFileSync(join(ROOT, "scripts/narration.lo.json"), "utf8"));
const VOICE = existsSync(join(ROOT, "public/voice/durations.json"))
  ? JSON.parse(readFileSync(join(ROOT, "public/voice/durations.json"), "utf8"))
  : {};
const VIEW = { width: 432, height: 768 };
// The recording is captured at the CSS viewport (432 x 768) and blown up 2.5x on
// the way to the video, so the clip is exactly 1080 x 1920 -- the composition's
// frame -- and no part of the screen is lost to a gutter.
const SCALE = 2.5;
const AFTER_CLICK_MS = 2000; // the brief: pause 2 s after every tap
const TAP_LEAD_MS = 650; // the ring shows this long before the tap lands

const meta = await (await fetch(`${BASE}/api/meta`)).json();
if (meta.dataMode !== "demo") throw new Error(`Refusing to record: ${BASE} is in "${meta.dataMode}" mode, not demo.`);

const tmpDir = join(ROOT, ".recording");
rmSync(tmpDir, { recursive: true, force: true });
const browser = await chromium.launch({ channel: "chrome" });
const context = await browser.newContext({
  viewport: VIEW,
  deviceScaleFactor: SCALE,
  isMobile: true,
  hasTouch: true,
  locale: "lo-LA",
  timezoneId: "Asia/Vientiane",
  recordVideo: { dir: tmpDir, size: { width: VIEW.width * SCALE, height: VIEW.height * SCALE } },
});
const page = await context.newPage();
context.on("page", (p) => { if (p !== page) p.close().catch(() => {}); }); // print / PDF windows
const t0 = Date.now();
const now = () => Date.now() - t0;
page.on("dialog", (d) => d.accept());

// ---------------------------------------------------------------- touch ring
await context.addInitScript(() => {
  window.__kpvTap = (x, y) => {
    if (!document.getElementById("kpv-tap-style")) {
      const s = document.createElement("style");
      s.id = "kpv-tap-style";
      s.textContent = `
        .kpv-tap{position:fixed;z-index:2147483647;pointer-events:none;width:46px;height:46px;margin:-23px 0 0 -23px;border-radius:50%;
          background:radial-gradient(circle,rgba(255,40,40,.55) 0%,rgba(255,40,40,.25) 55%,rgba(255,40,40,0) 72%);
          border:3px solid rgba(255,30,30,.95);box-shadow:0 0 14px 6px rgba(255,0,0,.55),inset 0 0 8px rgba(255,255,255,.6);
          animation:kpv-tap-in .65s ease-out forwards, kpv-tap-out .5s ease-in 1.5s forwards}
        .kpv-tap::after{content:"";position:absolute;inset:-3px;border-radius:50%;border:3px solid rgba(255,40,40,.9);animation:kpv-tap-pulse 1s ease-out .5s 2}
        @keyframes kpv-tap-in{0%{transform:scale(2.2);opacity:0}60%{opacity:1}100%{transform:scale(1);opacity:1}}
        @keyframes kpv-tap-out{to{transform:scale(.6);opacity:0}}
        @keyframes kpv-tap-pulse{0%{transform:scale(1);opacity:.9}100%{transform:scale(2.4);opacity:0}}`;
      document.head.appendChild(s);
    }
    const d = document.createElement("div");
    d.className = "kpv-tap";
    d.style.left = `${x}px`;
    d.style.top = `${y}px`;
    document.body.appendChild(d);
    setTimeout(() => d.remove(), 2200);
  };
});

// ---------------------------------------------------------------- step log
const steps = [];
let cur = null;
function step(id) {
  if (!TEXT[id]) throw new Error(`No narration for step "${id}"`);
  cur = { id, text: TEXT[id], startMs: now(), clicks: [], voice: Boolean(VOICE[id]) };
  steps.push(cur);
  console.log(`▶ ${id}`);
}
// Hold a step long enough to read its subtitle (and hear its voice, if any).
async function endStep() {
  const readMs = 1800 + [...cur.text].length * 55;
  const need = Math.max(readMs, (VOICE[cur.id] ?? 0) * 1000 + 600);
  const left = need - (now() - cur.startMs);
  if (left > 0) await page.waitForTimeout(left);
  cur.endMs = now();
}
async function settle(ms = 400) {
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.waitForTimeout(ms);
}
const pause = (ms) => page.waitForTimeout(ms);

// Tap an element: ring at its centre, then a real tap, then 2 s to watch.
async function tap(target, label, opts = {}) {
  const loc = typeof target === "string" ? page.locator(target).first() : target;
  try {
    await loc.waitFor({ state: "visible", timeout: 15000 });
  } catch (e) {
    await page.screenshot({ path: join(ROOT, "record-error.png") });
    console.log("URL at failure:", page.url());
    throw e;
  }
  await loc.scrollIntoViewIfNeeded().catch(() => {});
  await pause(150);
  const b = await loc.boundingBox();
  if (!b) throw new Error(`No box for ${label}`);
  const x = Math.round(b.x + b.width / 2);
  const y = Math.round(b.y + b.height / 2);
  await page.evaluate(([x, y]) => window.__kpvTap(x, y), [x, y]);
  cur.clicks.push({ tMs: now(), x: x * SCALE, y: y * SCALE, label });
  await pause(TAP_LEAD_MS);
  await page.mouse.click(x, y);
  if (opts.type !== undefined) {
    await page.keyboard.press("Control+A").catch(() => {});
    await page.keyboard.type(String(opts.type), { delay: 140 });
  }
  await pause(opts.after ?? AFTER_CLICK_MS);
}

async function scrollGrid(where) {
  await page.evaluate((where) => {
    for (const el of document.querySelectorAll("*")) {
      if (el.scrollWidth > el.clientWidth + 4 && getComputedStyle(el).overflowX !== "visible")
        el.scrollTo({ left: where === "end" ? el.scrollWidth : 0, behavior: "smooth" });
    }
  }, where);
  await pause(900);
}

async function login(user, pass, stepId) {
  step(stepId);
  await tap("#login-username", "ຊື່ຜູ້ໃຊ້", { type: user, after: 700 });
  await tap("#login-password", "ລະຫັດຜ່ານ", { type: pass, after: 700 });
  await tap("#login-submit", "ເຂົ້າສູ່ລະບົບ");
  await page.waitForSelector("#login-form", { state: "detached", timeout: 15000 }).catch(() => {});
  await settle();
  await endStep();
}
async function logout() {
  step("logout");
  await tap("[data-view=settings]", "ຕັ້ງຄ່າ");
  await settle();
  await tap("#settings-logout", "ອອກຈາກລະບົບ");
  await page.waitForSelector("#login-username", { timeout: 15000 });
  await settle();
  await endStep();
}
const card = (deskId) => page.locator(`[data-card="${deskId}"]`);

// ================================================================= the tour
await page.goto(`${BASE}/`);
await page.evaluate(() => localStorage.clear());
await page.goto(`${BASE}/`);
await settle(1200);

// ---- Staff: one day of one case
await login("noy", "1234", "login");

step("home");
await pause(1500);
await endStep();

step("checkin");
await tap(card("MM-D02").locator("[data-step=checkIn]"), "① ເຂົ້າວຽກ");
await settle();
await endStep();

step("opening");
await pause(1200);
await page.mouse.wheel(0, 250);
await pause(1200);
await page.mouse.wheel(0, -250);
await endStep();

step("confirmCheckin");
await tap("[data-act=confirm-check-in]", "✓ ຢືນຢັນເຂົ້າວຽກ");
await settle();
await endStep();

step("closeStep");
await tap(card("MM-D02").locator("[data-step=close]"), "② ປິດມື້");
await settle();
await endStep();

const row = (i) => page.locator("[data-field=stock_in]").nth(i).locator("xpath=ancestor::*[.//*[@data-field='withdraw']][1]");
step("stockIn");
await tap(row(0).locator("[data-field=stock_in]"), "ເຂົ້າ", { type: 3 });
await endStep();

step("sales");
await tap(row(0).locator("[data-field=retail_sale]"), "ຂາຍຍ່ອຍ", { type: 2 });
await tap(row(0).locator("[data-field=wholesale]"), "ຂາຍສົ່ງ", { type: 1 });
await endStep();

step("returnWithdraw");
await tap(row(1).locator("[data-field=destock]"), "ສົ່ງຄືນ", { type: 1 });
await tap(row(1).locator("[data-field=withdraw]"), "ຖອນ", { type: 1 });
await page.keyboard.press("Tab");
await endStep();

step("closing");
await page.locator(":focus").evaluate((el) => el.blur()).catch(() => {});
await scrollGrid("end");
await pause(1500);
await endStep();

step("closeButton");
await tap("[data-act=close]", "✓ ປິດມື້");
await settle();
await endStep();

step("confirmClose");
await tap("[data-confirm]", "✓ ຢືນຢັນປິດມື້");
await settle(800);
await endStep();

// ---- Staff: new case
step("newCase");
if (!page.url().endsWith("/daily_stock")) { await page.goto(`${BASE}/daily_stock`); await settle(); }
await tap("#new-case", "+ ຕູ້ໃໝ່");
await tap("#case-name", "ຊື່ຕູ້", { type: "ຕູ້ 05" });
await endStep();

step("caseSku");
await tap("#case-add-sku", "+ ເພີ່ມ SKU");
await tap("[data-pick-sku=GB-001]", "ເລືອກສິນຄ້າ", { after: 900 });
await tap("[data-pick-sku=NK-011]", "ເລືອກສິນຄ້າ", { after: 900 });
await tap("#pick-add", "ເລືອກ SKU");
await endStep();

step("caseOpening");
await tap(page.locator("[data-opening-input]").nth(0), "ຍອດເປີດ", { type: 5, after: 900 });
await tap(page.locator("[data-opening-input]").nth(1), "ຍອດເປີດ", { type: 3, after: 900 });
await tap("#create-case-submit", "ສ້າງຕູ້");
await page.waitForSelector("#case-name", { state: "detached", timeout: 15000 }).catch(() => {});
await settle();
await endStep();

// ---- Staff: reorder proposal
step("proposal");
await tap("[data-view=documents]", "ເອກະສານ");
await settle();
await tap("#new-proposal", "+ ຂໍ້ສະເໜີ");
await endStep();

step("proposalCase");
await tap("#case-pick, #empty-pick", "ເລືອກຕູ້", { after: 1000 });
await tap("[data-case=MM-D01]", "Desk 01", { after: 800 });
await tap("#cases-done", "ຕົກລົງ");
await settle();
// The order quantity must be typed on the case's rows: saving with every qty at 0
// is refused ("Case MM-D01 has no order quantity yet"), so the confirm sheet
// would never open. Two lines, as the narration says.
await tap(page.locator("[data-field=qty]").nth(0), "ຈຳນວນ", { type: 6, after: 900 });
await tap(page.locator("[data-field=qty]").nth(1), "ຈຳນວນ", { type: 4, after: 900 });
await endStep();

step("proposalSave");
await tap("#save-doc", "ບັນທຶກ");
await tap("#confirm-save", "ຢືນຢັນ ແລະ ບັນທຶກ");
await settle();
await endStep();

// ---- Staff: dashboard + report
step("dashboard");
await tap("[data-view=dashboard]", "ພາບລວມ");
await settle(800);
await page.mouse.wheel(0, 500);
await pause(1600);
await endStep();

step("report");
await tap("[data-view=report]", "ລາຍງານ");
await settle(800);
await page.mouse.wheel(0, 450);
await pause(1600);
await endStep();

await logout();

// ---- Sales Sup
await login("manivone", "5678", "supLogin");

step("supPending");
await tap("[data-view=documents]", "ເອກະສານ");
await settle();
await tap("[data-status-tab=pending]", "ລໍຖ້າອະນຸມັດ");
await settle();
await tap(page.locator("[data-doc]").filter({ hasText: "MM-D01" }), "ຂໍ້ສະເໜີ");
await endStep();

step("supApprove");
await tap("#approve-btn", "ອະນຸມັດ");
await settle();
await endStep();

step("supReceive");
await tap("[data-status-tab=approved]", "ລໍຖ້າເຄື່ອງ");
await settle();
await tap(page.locator("[data-doc]").filter({ hasText: "MM-D01" }), "ຂໍ້ສະເໜີ");
await tap("#receive-btn", "ບັນທຶກການຮັບເຄື່ອງ");
await tap("#receive-all", "ໄດ້ຮັບຄົບ", { after: 1000 });
await tap("#receive-save", "ບັນທຶກ");
await settle();
await endStep();

step("supReopen");
await tap("[data-view=stock]", "ສະຕັອກ");
await settle();
await tap(card("MM-D02").locator("h2, h3, .font-extrabold").first(), "Desk 02");
await settle();
await tap("#day-reopen", "ເປີດມື້ນີ້ຄືນ");
await endStep();

step("supReason");
await tap("#reopen-reason", "ເຫດຜົນ", { type: "ໃສ່ຈຳນວນຂາຍຜິດ", after: 900 });
await tap("[data-confirm]", "ເປີດມື້ນີ້ຄືນ");
await settle();
await endStep();

await logout();

// ---- Admin
await login("owner", "9999", "adminLogin");

step("adminUsers");
await tap("[data-view=settings]", "ຕັ້ງຄ່າ");
await settle();
await tap("[data-menu=users]", "ຕັ້ງຄ່າຜູ້ໃຊ້");
await settle();
await tap("#add-user", "+ ເພີ່ມຜູ້ໃຊ້");
await endStep();

step("adminUserForm");
await tap("#user-name", "ຊື່", { type: "ພະນັກງານໃໝ່", after: 800 });
await tap("#user-username", "ຊື່ຜູ້ໃຊ້", { type: "new.staff", after: 800 });
await page.selectOption("#user-branch", "B-MM").catch(() => {});
await tap("#user-password", "ລະຫັດຜ່ານ", { type: "Kpv-2026", after: 800 });
await tap("#user-save", "ບັນທຶກ");
await settle();
await endStep();

step("adminSku");
await tap("#settings-back", "ກັບຄືນ");
await settle();
await tap("[data-menu=sku]", "ຕັ້ງຄ່າ SKU");
await settle();
await tap(page.locator("[data-type-toggle]").first(), "ເປີດກຸ່ມ");
await endStep();

await pause(800);
const totalMs = now();
await page.close();
await context.close();
await browser.close();

// ---------------------------------------------------------------- outputs
// 1. the recording must be the composition's full 1080 x 1920. The webm header is
// EBML (variable-length sizes), so instead of parsing it: extract one frame with
// the ffmpeg that ships with Playwright and read the PNG's dimensions.
const frames = readdirSync(tmpDir).filter((f) => f.endsWith(".webm"));
if (!frames.length) throw new Error("Playwright wrote no webm");
const clip = join(tmpDir, frames[0]);
const pixelSize = (() => {
  const ff = join(process.env.LOCALAPPDATA ?? "", "ms-playwright");
  if (!existsSync(ff)) return null;
  const dir = readdirSync(ff).find((d) => d.startsWith("ffmpeg-"));
  if (!dir) return null;
  const exe = join(ff, dir, process.platform === "win32" ? "ffmpeg-win64.exe" : "ffmpeg");
  const png = join(tmpDir, "probe.png");
  const r = spawnSync(exe, ["-hide_banner", "-y", "-i", clip, "-frames:v", "1", "-update", "1", png], { encoding: "utf8" });
  if (r.status !== 0 || !existsSync(png)) return null;
  const b = readFileSync(png);
  const size = [b.readUInt32BE(16), b.readUInt32BE(20)];
  rmSync(png, { force: true });
  return size;
})();
if (pixelSize) {
  const [w, h] = pixelSize;
  if (w !== VIEW.width * SCALE || h !== VIEW.height * SCALE) {
    throw new Error(`recorded ${w}x${h}, expected ${VIEW.width * SCALE}x${VIEW.height * SCALE}`);
  }
  console.log(`video ${w}x${h}`);
} else {
  console.log("could not measure the clip (no ffmpeg); skipping the size check");
}

mkdirSync(join(ROOT, "public"), { recursive: true });
rmSync(join(ROOT, "public/raw-demo.webm"), { force: true });
renameSync(clip, join(ROOT, "public/raw-demo.webm"));
rmSync(tmpDir, { recursive: true, force: true });
writeFileSync(
  join(ROOT, "src/demo-steps.json"),
  JSON.stringify({ width: VIEW.width * SCALE, height: VIEW.height * SCALE, totalMs, steps }, null, 2)
);
console.log(`saved public/raw-demo.webm (${(totalMs / 1000).toFixed(1)} s, ${steps.length} steps, ${steps.reduce((n, s) => n + s.clicks.length, 0)} taps)`);
