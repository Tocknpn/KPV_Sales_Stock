// The two server calls behind ✓ on a draft (public/js/views/day/draft.js).
// The day must exist only if BOTH calls succeed, and a refusal must say why.
import { afterEach, describe, expect, it } from "vitest";
// @ts-expect-error plain browser ES module without types
import { confirmDraft } from "../public/js/views/day/draft.js";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
  delete (globalThis as any).window;
});

// Answer the app's own API with a scripted list of [status, body].
function scripted(responses: [number, unknown][]) {
  const calls: { url: string; body: unknown }[] = [];
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null });
    const [status, body] = responses[Math.min(calls.length - 1, responses.length - 1)];
    return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  }) as any;
  return calls;
}

describe("✓ on a draft", () => {
  it("checks in, then moves the day to selling", async () => {
    const calls = scripted([
      [200, { ok: true, detail: { status: "opening" } }],
      [200, { ok: true }],
    ]);
    await expect(confirmDraft("MM-D06", "2026-12-01")).resolves.toEqual({ ok: true, alreadyCheckedIn: false });
    expect(calls.map((c) => [c.url.replace(/^.*\/api/, ""), c.body])).toEqual([
      ["/stock/desk/MM-D06/checkin", { date: "2026-12-01" }],
      ["/stock/desk/MM-D06/transition", { date: "2026-12-01", toStatus: "check_in" }],
    ]);
  });

  it("another device confirmed it first: no second transition", async () => {
    const calls = scripted([[200, { ok: true, alreadyCheckedIn: true, detail: { status: "check_in" } }]]);
    await expect(confirmDraft("MM-D06", "2026-12-01")).resolves.toEqual({ ok: true, alreadyCheckedIn: true });
    expect(calls).toHaveLength(1);
  });

  it("an earlier day still open: the refusal comes back with its date, nothing written", async () => {
    scripted([[409, { error: "Finish 2026-11-30 first", code: "EARLIER_DAY_OPEN", openDate: "2026-11-30" }]]);
    const res = await confirmDraft("MM-D06", "2026-12-01");
    expect(res.ok).toBe(false);
    expect(res.openDate).toBe("2026-11-30");
    expect(res.error.code).toBe("EARLIER_DAY_OPEN");
  });

  it("the check-in landed but the confirm did not: the day exists, so it is recoverable", async () => {
    scripted([
      [200, { ok: true, detail: { status: "opening" } }],
      [409, { error: "This desk was changed on another device — reload", code: "STALE" }],
    ]);
    const res = await confirmDraft("MM-D06", "2026-12-01");
    expect(res).toMatchObject({ ok: false, dayCreated: true });
  });
});
