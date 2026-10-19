// The marketplace-profile gate on the two paths that START Premium before any
// money moves: Paystack's startPremiumCheckout (assertCanStartPremium) and
// Pi's approvePiPremium (gatePiApproval). Both read the profile and the
// Premium row from the database and exempt renewals. Server functions compile
// to RPC stubs under the TanStack Start plugin, so the shared helpers they
// call are tested here, plus a guard that no post-payment path calls them.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  assertCanStartPremium,
  gatePiApproval,
  premiumStartGapsFor,
} from "../../src/lib/billing/listing-readiness.server";
import { FakeDb, premiumRow } from "./fakes";

const NOW = new Date("2026-10-19T12:00:00.000Z");
const USER = "u1";
const PAYMENT = "test-pi-payment-0001";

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
/** Like the production Pi creator that slipped through: a name and a short bio. */
const thinProfile = {
  ...completeProfile,
  avatar_url: null,
  bio: "Pi pioneer",
  niche: null,
  region: null,
  city: null,
  languages: [],
};
const NEEDS =
  "Complete your marketplace profile in Settings first: profile photo, bio (at least 30 characters), niche, region / country, city, at least one language.";

const premium = premiumRow({
  user_id: USER,
  plan: "premium",
  billing_interval: "monthly",
  payment_method: "pi_network",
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

/** A Pi payment as the Pi Platform reports it right before approval. */
function piPayment(over: { developer_approved?: boolean; txid?: string } = {}) {
  return {
    identifier: PAYMENT,
    transaction: over.txid ? { txid: over.txid, verified: false, _link: "" } : null,
    status: {
      developer_approved: over.developer_approved ?? false,
      transaction_verified: false,
      developer_completed: false,
      cancelled: false,
      user_cancelled: false,
    },
  };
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
      "Complete your marketplace profile in Settings first: profile photo.",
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

describe("gatePiApproval (Pi, before the pioneer signs)", () => {
  it("refuses a new Premium with an incomplete profile and cancels the payment at Pi", async () => {
    const { db, admin } = setup(thinProfile);
    const cancel = vi.fn(async () => ({}));
    await expect(
      gatePiApproval(admin, { userId: USER, payment: piPayment(), cancel, now: NOW }),
    ).rejects.toThrow(NEEDS);
    expect(cancel).toHaveBeenCalledWith(PAYMENT);
    expect(db.writes).toEqual([]);
  });

  it("still refuses when Pi's cancel call fails", async () => {
    const { admin } = setup(thinProfile);
    const cancel = vi.fn(async () => {
      throw new Error("Pi cancel failed: 500");
    });
    await expect(
      gatePiApproval(admin, { userId: USER, payment: piPayment(), cancel, now: NOW }),
    ).rejects.toThrow(NEEDS);
  });

  it("lets a new Premium with a complete profile through", async () => {
    const { admin } = setup(completeProfile);
    const cancel = vi.fn(async () => ({}));
    await expect(
      gatePiApproval(admin, { userId: USER, payment: piPayment(), cancel, now: NOW }),
    ).resolves.toBeUndefined();
    expect(cancel).not.toHaveBeenCalled();
  });

  it("lets a monthly Pi renewal through whatever the profile", async () => {
    for (const row of [premium, endedDaysAgo(2)]) {
      const { admin } = setup(thinProfile, row);
      const cancel = vi.fn(async () => ({}));
      await expect(
        gatePiApproval(admin, { userId: USER, payment: piPayment(), cancel, now: NOW }),
      ).resolves.toBeUndefined();
      expect(cancel).not.toHaveBeenCalled();
    }
  });

  it("never refuses or cancels a payment already approved or carrying a transaction", async () => {
    for (const payment of [
      piPayment({ developer_approved: true }),
      piPayment({ txid: "test-pi-txid-0001" }),
    ]) {
      const { admin } = setup(thinProfile);
      const cancel = vi.fn(async () => ({}));
      await expect(
        gatePiApproval(admin, { userId: USER, payment, cancel, now: NOW }),
      ).resolves.toBeUndefined();
      expect(cancel).not.toHaveBeenCalled();
    }
  });
});

describe("where the gate runs", () => {
  const src = (path: string) => readFileSync(resolve(__dirname, "../../src", path), "utf8");
  const GATE = /assertCanStartPremium|gatePiApproval|premiumStartGapsFor/g;
  const section = (text: string, from: string, to?: string) =>
    text.slice(text.indexOf(from), to ? text.indexOf(to, text.indexOf(from)) : undefined);

  it("runs once in startPremiumCheckout and once in approvePiPremium", () => {
    const billing = src("lib/billing.functions.ts");
    expect(billing.match(GATE)).toEqual(["assertCanStartPremium", "assertCanStartPremium"]);
    expect(
      section(billing, "export const startPremiumCheckout", "export const verifyPremiumPayment"),
    ).toMatch(/await assertCanStartPremium\(admin, userId/);

    const pi = src("lib/pi-payments.functions.ts");
    expect(section(pi, "export const approvePiPremium", "export const completePiPremium")).toMatch(
      /await gatePiApproval\(/,
    );
  });

  it("never runs after money moved: Pi completion and recovery, verify, fulfilment, webhooks", () => {
    const pi = src("lib/pi-payments.functions.ts");
    expect(
      section(pi, "async function grantPiPremium", "export const approvePiPremium"),
    ).not.toMatch(GATE);
    expect(section(pi, "export const completePiPremium")).not.toMatch(GATE);
    expect(
      section(src("lib/billing.functions.ts"), "export const verifyPremiumPayment"),
    ).not.toMatch(GATE);
    for (const path of [
      "lib/billing/fulfill.server.ts",
      "lib/billing/activate.server.ts",
      "lib/billing/events.server.ts",
      "lib/paystack.functions.ts",
      "components/PiAutoAuth.tsx",
    ]) {
      expect(src(path)).not.toMatch(GATE);
    }
  });
});
