// user-safe-errors C23-C28: billing's server reads log the database's words and throw a plain
// error, so nothing of a table, policy or setting name can reach the person even before the
// server-function boundary replaces it.
import { readFileSync } from "node:fs";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { accountKind } from "../../src/lib/account-kind.server";
import { readListingProfile } from "../../src/lib/billing/listing-readiness.server";
import { loadLiveSubscription } from "../../src/lib/billing/paystack-subscriptions.server";

const DB_WORDS = 'permission denied for table "brand_identities" (42501)';

/** A client whose every read fails with the database's own words. */
function failingClient(): SupabaseClient {
  const result = {
    data: null,
    error: { code: "42501", message: DB_WORDS, details: "d", hint: "h" },
  };
  const chain: Record<string, unknown> = {};
  for (const k of ["select", "eq", "neq", "in", "order", "limit", "maybeSingle", "single"]) {
    chain[k] = () => chain;
  }
  chain.then = (resolve: (v: unknown) => unknown) => resolve(result);
  return { from: () => chain } as unknown as SupabaseClient;
}

afterEach(() => vi.restoreAllMocks());

describe("billing reads that fail", () => {
  for (const [name, read] of [
    ["accountKind", (db: SupabaseClient) => accountKind(db, "u1")],
    ["readListingProfile", (db: SupabaseClient) => readListingProfile(db, "u1")],
    ["loadLiveSubscription", (db: SupabaseClient) => loadLiveSubscription(db, "u1")],
  ] as const) {
    it(`${name} logs the database's words and throws a plain error`, async () => {
      const log = vi.spyOn(console, "error").mockImplementation(() => {});
      const e = await (read as (db: SupabaseClient) => Promise<unknown>)(failingClient()).catch(
        (x: unknown) => x,
      );
      expect(e).toBeInstanceOf(Error);
      expect((e as Error).message).not.toMatch(/permission|brand_identities|user_roles|42501/);
      expect(JSON.stringify(log.mock.calls)).toContain("permission denied");
    });
  }
});

describe("Premium payment verify", () => {
  it("calls Paystack inside a try that answers with our sentence (C23)", () => {
    const src = readFileSync("src/lib/billing.functions.ts", "utf8");
    const body = src.slice(src.indexOf("export const verifyPremiumPayment"));
    const call = body.indexOf("await paystackRequest<VerifyData>(");
    expect(call).toBeGreaterThan(0);
    expect(body.lastIndexOf("try {", call)).toBeGreaterThan(0);
    expect(body.slice(call, call + 600)).toContain(
      "We couldn't confirm this payment yet. Check back in a few minutes.",
    );
  });

  it("names a missing secret in the log only", async () => {
    vi.stubEnv("PAYSTACK_SECRET_KEY", "");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const { paystackRequest } = await import("../../src/lib/paystack.server");
    await expect(paystackRequest("/transaction/verify/x")).rejects.toThrow();
    expect(log).toHaveBeenCalledWith("[config] PAYSTACK_SECRET_KEY is not set");
    vi.unstubAllEnvs();
  });
});

describe("an uploaded file the server can't read (C32)", () => {
  it("says so in our words; the storage status goes to the log", async () => {
    const { validateStoredMedia } = await import("../../src/lib/media/validateStored.server");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const bucket = {
      list: async () => ({
        data: [{ name: "a.png", metadata: { size: 10, mimetype: "image/png" } }],
      }),
      createSignedUrl: async () => ({
        data: { signedUrl: "https://storage.test/a.png" },
        error: null,
      }),
      download: async () => ({ data: null, error: null }),
      upload: async () => ({ error: null }),
      remove: async () => ({}),
    };
    const fetch503 = (async () => new Response(null, { status: 503 })) as unknown as typeof fetch;
    const e = await validateStoredMedia(bucket, "u1/a.png", fetch503).catch((x: unknown) => x);
    expect((e as Error).message).toBe(
      "We couldn't read the uploaded file. Try uploading it again.",
    );
    expect(log).toHaveBeenCalledWith("[media] uploaded file head read failed", 503);
  });
});

describe("staff pages that weren't gated before their first read (C49, C50)", () => {
  it("a failed moderator check counts as not a moderator and is logged", async () => {
    const { isModerator } = await import("../../src/lib/reports.server");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(isModerator(failingClient(), "u1")).resolves.toBe(false);
    expect(log).toHaveBeenCalled();
  });

  it("the beta-50 audit says only that the page is for the team before its admin check", () => {
    const src = readFileSync("src/lib/audit.functions.ts", "utf8");
    expect(src).not.toMatch(/roleErr\.message/);
    expect(src).toContain('"This page is for the SokoSauti team."');
  });
});
