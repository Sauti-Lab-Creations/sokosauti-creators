// The directory-profile gate on the path that STARTS Premium before any money
// moves: Paystack's startPremiumCheckout (assertCanStartPremium). It reads the
// profile and the Premium row from the database and exempts renewals. Server
// functions compile to RPC stubs under the TanStack Start plugin, so the shared
// helpers they call are tested here, plus a guard that no post-payment path
// calls them.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  assertCanStartPremium,
  premiumStartGapsFor,
} from "../../src/lib/billing/listing-readiness.server";
import { FakeDb, premiumRow } from "./fakes";

const NOW = new Date("2026-10-19T12:00:00.000Z");
const USER = "u1";

const completeProfile = {
  id: USER,
  display_name: "Test Creator",
  avatar_url: "https://example.supabase.co/storage/v1/object/public/creator-media/u1/a.jpg",
  bio: "Fashion and lifestyle creator based in Nairobi.",
  niche: "Fashion",
  region: "Kenya",
  city: "Nairobi",
  languages: ["English"],
};
/** Like the production creator that slipped through: a name and a short bio. */
const thinProfile = {
  ...completeProfile,
  avatar_url: null,
  bio: "Content creator",
  niche: null,
  region: null,
  city: null,
  languages: [],
};
const NEEDS =
  "Complete your directory profile in Settings first: profile photo, bio (at least 30 characters), niche, region / country, city, at least one language.";

const premium = premiumRow({
  user_id: USER,
  plan: "premium",
  billing_interval: "monthly",
  payment_method: "paystack",
  current_period_end: "2026-10-25T12:00:00.000Z",
  expires_at: "2026-10-25T12:00:00.000Z",
});
const endedDaysAgo = (days: number) =>
  premiumRow({
    user_id: USER,
    plan: "free",
    previous_plan: "premium",
    previous_plan_ended_at: new Date(NOW.getTime() - days * 86_400_000).toISOString(),
  });

function setup(profile: Record<string, unknown>, row?: Record<string, unknown>) {
  const db = new FakeDb();
  db.seed("profiles", { ...profile });
  if (row) db.seed("premium_subscriptions", { ...row });
  return { db, admin: db.client() };
}

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("assertCanStartPremium (Paystack checkout gate)", () => {
  it("refuses a first Premium with an incomplete profile", async () => {
    const { admin } = setup(thinProfile);
    await expect(assertCanStartPremium(admin, USER, NOW)).rejects.toThrow(NEEDS);
  });

  it("names only what is missing: a photo-less profile", async () => {
    const { admin } = setup({ ...completeProfile, avatar_url: null });
    await expect(assertCanStartPremium(admin, USER, NOW)).rejects.toThrow(
      "Complete your directory profile in Settings first: profile photo.",
    );
  });

  it("passes a first Premium with a complete profile", async () => {
    const { admin } = setup(completeProfile, premiumRow({ user_id: USER }));
    await expect(assertCanStartPremium(admin, USER, NOW)).resolves.toBeUndefined();
  });

  it("refuses when there is no profile row at all", async () => {
    const { admin } = setup({ id: "someone-else" });
    const gaps = await premiumStartGapsFor(admin, USER, NOW);
    expect(gaps.map((g) => g.key)).toEqual([
      "avatar",
      "display_name",
      "bio",
      "niche",
      "region",
      "city",
      "languages",
    ]);
  });

  it("never holds a renewal to it: Premium now, or ended within 14 days", async () => {
    for (const row of [premium, endedDaysAgo(13)]) {
      const { admin } = setup(thinProfile, row);
      await expect(assertCanStartPremium(admin, USER, NOW)).resolves.toBeUndefined();
    }
  });

  it("treats Premium that ended more than 14 days ago as a new start", async () => {
    const { admin } = setup(thinProfile, endedDaysAgo(20));
    await expect(assertCanStartPremium(admin, USER, NOW)).rejects.toThrow(NEEDS);
  });

  it("reads only the database: another creator's complete profile does not count", async () => {
    const { db, admin } = setup(thinProfile);
    db.seed("profiles", { ...completeProfile, id: "u2" });
    await expect(assertCanStartPremium(admin, USER, NOW)).rejects.toThrow(NEEDS);
    await expect(assertCanStartPremium(admin, "u2", NOW)).resolves.toBeUndefined();
  });
});

describe("where the gate runs", () => {
  const src = (path: string) => readFileSync(resolve(__dirname, "../../src", path), "utf8");
  const GATE = /assertCanStartPremium|premiumStartGapsFor/g;
  const section = (text: string, from: string, to?: string) =>
    text.slice(text.indexOf(from), to ? text.indexOf(to, text.indexOf(from)) : undefined);

  it("runs once, in startPremiumCheckout", () => {
    const billing = src("lib/billing.functions.ts");
    expect(billing.match(GATE)).toEqual(["assertCanStartPremium", "assertCanStartPremium"]);
    expect(
      section(billing, "export const startPremiumCheckout", "export const verifyPremiumPayment"),
    ).toMatch(/await assertCanStartPremium\(admin, userId/);
  });

  it("never runs after money moved: verify, fulfilment, webhooks", () => {
    expect(
      section(src("lib/billing.functions.ts"), "export const verifyPremiumPayment"),
    ).not.toMatch(GATE);
    for (const path of [
      "lib/billing/fulfill.server.ts",
      "lib/billing/activate.server.ts",
      "lib/billing/events.server.ts",
      "lib/billing/paystack-subscriptions.server.ts",
      "lib/paystack.functions.ts",
      "routes/api/public/webhooks/paystack.ts",
      "routes/api/public/webhooks/paystack-relay.ts",
    ]) {
      expect(src(path)).not.toMatch(GATE);
    }
  });
});
