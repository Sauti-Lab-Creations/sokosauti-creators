// Where a suspended account (src/lib/reports.server.ts) is refused, read from the source: the
// paid-plan entry points, the Paystack subscription webhook and brand sign-in.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";

const src = (path: string) => readFileSync(resolve(__dirname, "../../src", path), "utf8");
const section = (text: string, from: string, to?: string) =>
  text.slice(text.indexOf(from), to ? text.indexOf(to, text.indexOf(from)) : undefined);

describe("a suspended account", () => {
  it("can't start, change or manage Premium", () => {
    const billing = src("lib/billing.functions.ts");
    for (const [from, to] of [
      ["export const startPremiumCheckout", "export const verifyPremiumPayment"],
      ["export const changePremium", "export const premiumManageLink"],
      ["export const premiumManageLink", undefined],
    ] as const) {
      const body = section(billing, from, to);
      expect(body, from).toMatch(/await refuseIfSuspended\(/);
      // Refused before any Paystack call or row read.
      expect(body.indexOf("refuseIfSuspended("), from).toBeLessThan(
        Math.min(
          ...["loadLiveSubscription(", "paystackRequest", ".from(TABLE)"]
            .map((k) => body.indexOf(k))
            .filter((i) => i >= 0),
        ),
      );
    }
  });

  it("has a payment held, not applied, and its new subscription stopped", () => {
    const fulfil = src("lib/billing/fulfill.server.ts");
    const hold = fulfil.indexOf('claim("suspended_hold"');
    expect(hold).toBeGreaterThan(0);
    expect(hold).toBeLessThan(fulfil.indexOf('rpc("ensure_premium_row"'));
    expect(hold).toBeLessThan(fulfil.indexOf("activatePremium("));
    const create = section(
      src("lib/billing/events.server.ts"),
      "async function handleSubscriptionCreate",
    );
    expect(create).toMatch(/account_suspensions/);
  });

  it("can't sign in as a brand, and sign-in never brings back a logo a moderator cleared", () => {
    const brand = src("lib/brand-auth.functions.ts");
    expect(brand).toMatch(/await refuseIfSuspended\(/);
    expect(brand).toMatch(
      /\.contains\("history", JSON\.stringify\(\[\{ action: "removed" \}\]\)\)/,
    );
    expect(brand).toMatch(/keepLogoOff \? \{\} : \{ avatar_url:/);
  });

  it("asks PostgREST for the cleared logo with a jsonb value it accepts", async () => {
    // An array would go out as a Postgres array literal (cs.{[object Object]}), which fails.
    const urls: string[] = [];
    const client = createClient("https://project.supabase.co", "service-key", {
      auth: { persistSession: false },
      global: {
        fetch: async (input: RequestInfo | URL) => {
          urls.push(String(input));
          return new Response(null, { status: 200, headers: { "content-range": "*/0" } });
        },
      },
    });
    const { error } = await client
      .from("content_reports")
      .select("id", { count: "exact", head: true })
      .eq("target_type", "profile")
      .contains("history", JSON.stringify([{ action: "removed" }]));
    expect(error).toBeNull();
    expect(new URL(urls[0]!).searchParams.get("history")).toBe('cs.[{"action":"removed"}]');
  });
});
