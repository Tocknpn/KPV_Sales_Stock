// A 503 must say WHICH failure it is. The screens showed a bare
// "Request failed (503)" for every one of them: a dropped connection, a database
// that never answered, a Cloudflare edge page, and a missing migration all
// looked the same. These tests pin the split:
//   - a transport failure, a timeout, and a Supabase 5xx/429 are UNAVAILABLE
//     (retryable), named in the message so the Worker log says which table;
//   - a missing column/function is still SCHEMA (SCHEMA_OUTDATED);
//   - a read is retried once, a write is never retried (it could apply twice);
//   - the browser keeps the status and the raw body of a non-JSON answer.
import { afterEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getStore, StoreError } from "../src/store";
import { storeErrorResponse } from "../src/storeErrors";

const real = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = real;
});

const liveStore = () => getStore({ SUPABASE_URL: "https://x.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "k" } as any, { id: "u1" });

function stub(handler: (url: string, init: RequestInit) => Promise<Response>) {
  const calls: { url: string; init: RequestInit }[] = [];
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return handler(url, init);
  }) as any;
  return calls;
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

describe("a database that cannot be reached", () => {
  it("a connection failure is UNAVAILABLE, naming the read and its table", async () => {
    const calls = stub(async () => {
      throw new TypeError("fetch failed: getaddrinfo ENOTFOUND");
    });
    const err = await liveStore().branches().catch((e) => e);
    expect(err).toBeInstanceOf(StoreError);
    expect(err.code).toBe("UNAVAILABLE");
    expect(err.message).toContain("branches");
    // A read is tried twice, so one blip does not reach the screen.
    expect(calls).toHaveLength(2);
  });

  it("a read that fails once and then answers is a success, not an error", async () => {
    let n = 0;
    stub(async () => {
      n++;
      if (n === 1) throw new TypeError("fetch failed");
      return json(200, [{ branch_id: "B-MM" }]);
    });
    await expect(liveStore().branches()).resolves.toEqual([{ branch_id: "B-MM" }]);
    expect(n).toBe(2);
  });

  it("a write is never retried: it could apply twice", async () => {
    const calls = stub(async () => {
      throw new TypeError("fetch failed");
    });
    await expect(liveStore().createStaffAccount({} as any)).rejects.toMatchObject({ code: "UNAVAILABLE" });
    expect(calls).toHaveLength(1);
  });

  it.each([500, 502, 503, 504, 429])("a Supabase %i is retryable UNAVAILABLE, not a bare 500", async (status) => {
    stub(async () => new Response(status === 429 ? "" : "<html>upstream</html>", { status }));
    const err = await liveStore().branches().catch((e) => e);
    expect(err).toBeInstanceOf(StoreError);
    expect(err.code).toBe("UNAVAILABLE");
    expect(err.message).toContain(String(status));
  });

  it("UNAVAILABLE answers 503 with a code the screens translate", () => {
    expect(storeErrorResponse(new StoreError("UNAVAILABLE", "x"))).toEqual({
      status: 503,
      body: { code: "UNAVAILABLE", error: "The database cannot be reached. Try again." },
    });
  });
});

describe("a missing migration is still a different 503", () => {
  it("PGRST204 stays SCHEMA, so the screen says 'update the database'", async () => {
    stub(async () => json(400, { code: "PGRST204", message: "Could not find the 'min_qty' column" }));
    await expect(liveStore().branches()).rejects.toMatchObject({ code: "SCHEMA" });
  });

  it("and the write path keeps its 409/422 meanings", async () => {
    stub(async () => json(400, { code: "23505", message: "duplicate key" }));
    // 23505 on a non-409 status is still a conflict, as before.
    await expect(liveStore().branches()).rejects.toMatchObject({ code: "CONFLICT" });
  });
});

// ---------------------------------------------------------------------------
// The browser's error, from public/js/api.js. Pure text scan (no DOM), like
// test/appName.test.ts: the module cannot be imported outside a browser.
// ---------------------------------------------------------------------------
describe("the browser keeps what a failed request actually said", () => {
  const api = readFileSync(join(process.cwd(), "public", "js", "api.js"), "utf8");
  const i18n = readFileSync(join(process.cwd(), "public", "js", "i18n.js"), "utf8");
  const enAt = i18n.indexOf("\n  en: {");

  it("reads the body as text first, so a non-JSON 5xx still has one", () => {
    expect(api).toContain("await res.text()");
    expect(api).not.toContain("await res.json()");
  });

  it("keeps the status, the code and the raw body on the error", () => {
    expect(api).toContain("err.status = res.status");
    expect(api).toContain("err.code = body?.code ?? null");
    expect(api).toContain("raw:");
  });

  it("never shows a bare 'Request failed (503)': a 5xx without a code is translated", () => {
    expect(api).toContain('if (status >= 500) return t("err.SERVER_ERROR")');
    expect(api).toContain('t("err.GENERIC")');
    for (const code of ["SERVER_ERROR", "GENERIC", "UNAVAILABLE", "SCHEMA_OUTDATED"]) {
      expect(i18n.slice(0, enAt), `${code} lo`).toContain(`"err.${code}":`);
      expect(i18n.slice(enAt), `${code} en`).toContain(`"err.${code}":`);
    }
  });

  it("leaves retry ownership to the Worker and exposes the readiness probe", () => {
    expect(api).not.toContain('const SAFE_READ_RETRIES = 1');
    expect(api).not.toContain('const isSafeRead = (options) => !options.method || options.method === "GET"');
    expect(api).toContain('ready: () => request("/ready")');
  });

  it("emits structured slow or failed Supabase timing logs", () => {
    const store = readFileSync(join(process.cwd(), "src", "store.ts"), "utf8");
    expect(store).toContain('console.warn("[supabase]"');
    expect(store).toContain('elapsedMs');
  });
});
