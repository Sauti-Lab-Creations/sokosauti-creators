import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/directory.server", () => ({
  pushToDirectory: vi.fn(async () => true),
}));

import { pushToDirectory } from "@/lib/directory.server";
import { fulfillPremiumPayment, type PaystackTx } from "../../src/lib/billing/fulfill.server";
import { FakeDb, ok, on, premiumRow, stubPaystack, type PaystackRoute } from "./fakes";

const NOW = new Date("2026-10-19T10:00:00.000Z");
const IN_TEN_DAYS = "2026-10-29T10:00:00.000Z";

const KES_MONTHLY_PLAN = {
  plan: "premium",
  billing: "monthly",
  currency: "KES",
  mode: "test",
  plan_code: "PLN_cr_kes_m",
  amount_minor: 65_000,
  interval: "monthly",
  name: "SokoSauti Creators Premium · Monthly · KES",
};
const KES_YEARLY_PLAN = {
  ...KES_MONTHLY_PLAN,
  billing: "yearly",
  plan_code: "PLN_cr_kes_y",
  amount_minor: 624_000,
  interval: "annually",
  name: "SokoSauti Creators Premium · Yearly · KES",
};

const creatorsMeta = (over: Record<string, unknown> = {}) => ({
  app: "creators",
  purpose: "creator_premium",
  user_id: "u1",
  plan: "premium",
  billing: "monthly",
  currency: "KES",
  source: "creators_inline",
  ...over,
});

function mpesa(over: Partial<PaystackTx> = {}): PaystackTx {
  return {
    reference: "SSC-PREMIUM-MONTHLY-20261019-AAAAAAAAAA",
    status: "success",
    amount: 65_000,
    currency: "KES",
    channel: "mobile_money",
    metadata: creatorsMeta(),
    customer: { id: 42, customer_code: "CUS_1" },
    authorization: { authorization_code: "AUTH_test_mm", reusable: false, channel: "mobile_money" },
    ...over,
  };
}

function setup(rows: Record<string, unknown>[] = [], ...routes: PaystackRoute[]) {
  const db = new FakeDb();
  db.seed("paystack_plans", { ...KES_MONTHLY_PLAN }, { ...KES_YEARLY_PLAN });
  for (const r of rows) db.seed("premium_subscriptions", r);
  const calls = stubPaystack(...routes);
  return { db, admin: db.client(), calls };
}

const row = (db: FakeDb, userId = "u1") =>
  db.rows("premium_subscriptions").find((r) => r["user_id"] === userId) ?? {};

beforeEach(() => {
  process.env.PAYSTACK_SECRET_KEY = "sk_test_" + "abcdefghijklmnop";
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.mocked(pushToDirectory).mockClear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("amount and ownership checks", () => {
  it("rejects an underpaid KES 64,999 charge without claiming it", async () => {
    const { db, admin } = setup([premiumRow({ user_id: "u1" })]);
    const result = await fulfillPremiumPayment(admin, {
      tx: mpesa({ amount: 64_999 }),
      source: "relay",
    });
    expect(result).toEqual({ outcome: "rejected", reason: "amount_mismatch", userId: "u1" });
    expect(db.rows("payment_fulfillments")).toHaveLength(0);
    expect(row(db)["plan"]).toBe("free");
  });

  it("rejects a currency that disagrees with the checkout metadata", async () => {
    const { admin } = setup([premiumRow({ user_id: "u1" })]);
    const result = await fulfillPremiumPayment(admin, {
      tx: mpesa({ currency: "USD", amount: 500 }),
      source: "relay",
    });
    expect(result).toEqual({ outcome: "rejected", reason: "currency_mismatch" });
  });

  it("rejects a verify for somebody else's payment", async () => {
    const { admin } = setup([premiumRow({ user_id: "u1" })]);
    const result = await fulfillPremiumPayment(admin, {
      tx: mpesa(),
      source: "verify",
      expectedUserId: "u2",
    });
    expect(result).toEqual({ outcome: "rejected", reason: "user_mismatch", userId: "u1" });
  });

  it("ignores, never throws on, a charge for a SokoSauti plan code", async () => {
    const { db, admin } = setup(
      [premiumRow({ user_id: "u1", paystack_customer_code: "CUS_1" })],
      on("GET", "/plan/PLN_sokosauti_lite", () =>
        ok({
          id: 9,
          plan_code: "PLN_sokosauti_lite",
          name: "SokoSauti Lite · Monthly · KES",
          amount: 195_000,
          interval: "monthly",
          currency: "KES",
        }),
      ),
    );
    const result = await fulfillPremiumPayment(admin, {
      tx: {
        reference: "T123",
        status: "success",
        amount: 195_000,
        currency: "KES",
        channel: "card",
        metadata: { invoice_action: "create" },
        customer: { id: 42, customer_code: "CUS_1" },
        authorization: { authorization_code: "AUTH_test_1", reusable: true },
        plan: { id: 9, plan_code: "PLN_sokosauti_lite" },
      },
      source: "relay",
    });
    expect(result).toEqual({ outcome: "ignored", reason: "unknown_plan_code" });
    expect(db.writes).toHaveLength(0);
  });

  it("does not take a user from SokoSauti metadata", async () => {
    const { db, admin } = setup([premiumRow({ user_id: "u1" })]);
    const result = await fulfillPremiumPayment(admin, {
      tx: mpesa({ metadata: { user_id: "u1", plan: "lite", billing: "monthly", currency: "KES" } }),
      source: "relay",
    });
    expect(result).toEqual({ outcome: "ignored", reason: "unknown_purchase" });
    expect(db.writes).toHaveLength(0);
  });
});

describe("exactly once", () => {
  it("applies the same reference once: the second delivery is a duplicate", async () => {
    const { db, admin } = setup([premiumRow({ user_id: "u1" })]);
    const first = await fulfillPremiumPayment(admin, { tx: mpesa(), source: "relay" });
    expect(first.outcome).toBe("granted");
    const second = await fulfillPremiumPayment(admin, { tx: mpesa(), source: "verify" });
    expect(second).toEqual({ outcome: "duplicate", userId: "u1" });

    expect(row(db)).toMatchObject({
      plan: "premium",
      status: "active",
      billing_interval: "monthly",
      current_period_start: NOW.toISOString(),
      current_period_end: "2026-11-19T10:00:00.000Z",
      expires_at: "2026-11-19T10:00:00.000Z",
      auto_renew: false,
      payment_method: "paystack",
      payment_channel: "mobile_money",
      currency: "KES",
      amount_paid: 650,
      last_payment_reference: "SSC-PREMIUM-MONTHLY-20261019-AAAAAAAAAA",
    });
    expect(db.rows("payment_fulfillments")).toHaveLength(1);
    expect(db.rows("payment_fulfillments")[0]).toMatchObject({
      purpose: "plan",
      source: "relay",
      amount_minor: 65_000,
      user_id: "u1",
    });
    // One ledger row, valid to the new period end.
    expect(db.rows("premium_grants")).toHaveLength(1);
    expect(db.rows("premium_grants")[0]).toMatchObject({
      creator_id: "u1",
      grant_type: "paid",
      paystack_reference: "SSC-PREMIUM-MONTHLY-20261019-AAAAAAAAAA",
      amount_cents: 65_000,
      currency: "KES",
      expires_at: "2026-11-19T10:00:00.000Z",
    });
    expect(pushToDirectory).toHaveBeenCalledTimes(1);
    expect(pushToDirectory).toHaveBeenCalledWith("u1", "upserted");
  });

  it("does not extend twice when a released claim is retried for the same reference", async () => {
    const { db, admin } = setup([
      premiumRow({
        user_id: "u1",
        plan: "premium",
        billing_interval: "monthly",
        current_period_end: "2026-11-19T10:00:00.000Z",
        expires_at: "2026-11-19T10:00:00.000Z",
        last_payment_reference: "SSC-PREMIUM-MONTHLY-20261019-AAAAAAAAAA",
      }),
    ]);
    const result = await fulfillPremiumPayment(admin, { tx: mpesa(), source: "relay" });
    expect(result.outcome).toBe("granted");
    expect(row(db)["current_period_end"]).toBe("2026-11-19T10:00:00.000Z");
  });

  it("neither claims nor activates when the row cannot be ensured", async () => {
    const { db, admin } = setup([]);
    db.rpcs["ensure_premium_row"] = () => ({ data: null, error: { message: "db down" } });
    await expect(fulfillPremiumPayment(admin, { tx: mpesa(), source: "relay" })).rejects.toEqual({
      message: "db down",
    });
    expect(db.rows("payment_fulfillments")).toHaveLength(0);
    expect(db.writes.filter((w) => w.table === "payment_fulfillments")).toHaveLength(0);
    expect(pushToDirectory).not.toHaveBeenCalled();
  });

  it("releases the claim and rethrows when activation fails", async () => {
    const { db, admin } = setup([premiumRow({ user_id: "u1" })]);
    const from = admin.from.bind(admin);
    (admin as unknown as { from: (t: string) => unknown }).from = (table: string) =>
      table === "premium_grants"
        ? { insert: async () => ({ data: null, error: { message: "ledger down" } }) }
        : from(table);
    await expect(fulfillPremiumPayment(admin, { tx: mpesa(), source: "relay" })).rejects.toEqual({
      message: "ledger down",
    });
    expect(db.writes.filter((w) => w.table === "payment_fulfillments").map((w) => w.op)).toEqual([
      "upsert",
      "delete",
    ]);
    expect(db.rows("payment_fulfillments")).toHaveLength(0);
    expect(pushToDirectory).not.toHaveBeenCalled();
  });

  it("creates the Free row through ensure_premium_row, never by INSERT", async () => {
    const { db, admin } = setup([]);
    const result = await fulfillPremiumPayment(admin, { tx: mpesa(), source: "relay" });
    expect(result.outcome).toBe("granted");
    expect(db.rpcCalls.map((c) => c.name)).toContain("ensure_premium_row");
    expect(
      db.writes.filter((w) => w.table === "premium_subscriptions" && w.op === "insert"),
    ).toHaveLength(0);
    expect(row(db)["plan"]).toBe("premium");
  });
});

describe("renewals", () => {
  it("resolves a renewal charge with a creators plan code and no metadata by customer code, extending from the current end", async () => {
    const { db, admin, calls } = setup([
      premiumRow({
        user_id: "u1",
        plan: "premium",
        billing_interval: "monthly",
        auto_renew: true,
        currency: "KES",
        current_period_end: IN_TEN_DAYS,
        expires_at: IN_TEN_DAYS,
        paystack_customer_code: "CUS_1",
        paystack_subscription_code: "SUB_1",
        paystack_email_token: "test-email-token-1",
        paystack_plan_code: "PLN_cr_kes_m",
      }),
    ]);
    const result = await fulfillPremiumPayment(admin, {
      tx: {
        reference: "PSK_renewal_1",
        status: "success",
        amount: 65_000,
        currency: "KES",
        channel: "card",
        metadata: { invoice_action: "create" },
        customer: { id: 42, customer_code: "CUS_1" },
        authorization: {
          authorization_code: "AUTH_test_1",
          reusable: true,
          brand: "visa",
          last4: "4242",
          channel: "card",
        },
        plan: { id: 11, plan_code: "PLN_cr_kes_m" },
      },
      source: "relay",
      event: "charge.success",
    });
    expect(result.outcome).toBe("granted");
    expect(row(db)).toMatchObject({
      plan: "premium",
      current_period_start: IN_TEN_DAYS,
      current_period_end: "2026-11-29T10:00:00.000Z",
      auto_renew: true,
      paystack_plan_code: "PLN_cr_kes_m",
      paystack_subscription_code: "SUB_1",
      paystack_card_brand: "visa",
      paystack_card_last4: "4242",
    });
    // No second subscription for a charge that already came from one.
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(0);
  });

  it("keeps a backfilled promo year when the creator pays monthly", async () => {
    const { db, admin } = setup([
      premiumRow({
        user_id: "u1",
        plan: "premium",
        billing_interval: "yearly",
        payment_method: "promo",
        current_period_end: "2027-06-06T00:00:00.000Z",
        expires_at: "2027-06-06T00:00:00.000Z",
      }),
    ]);
    await fulfillPremiumPayment(admin, { tx: mpesa(), source: "verify", expectedUserId: "u1" });
    expect(row(db)["current_period_end"]).toBe("2027-07-06T00:00:00.000Z");
    expect(row(db)["billing_interval"]).toBe("monthly");
  });

  it("extends the launch row ensure_premium_row creates for a legacy holder with no row yet", async () => {
    // Until 0011, a creator who still holds Premium from the previous build has
    // no lifecycle row; ensure_premium_row backfills the launch year.
    const { db, admin } = setup([]);
    db.rpcs["ensure_premium_row"] = (args) => {
      const launch = premiumRow({
        user_id: String(args["_user_id"]),
        plan: "premium",
        billing_interval: "yearly",
        payment_method: "promo",
        started_at: "2026-06-06T00:00:00.000Z",
        current_period_start: "2026-06-06T00:00:00.000Z",
        current_period_end: "2027-06-06T00:00:00.000Z",
        expires_at: "2027-06-06T00:00:00.000Z",
      });
      db.rows("premium_subscriptions").push(launch);
      return { data: launch, error: null };
    };
    const result = await fulfillPremiumPayment(admin, {
      tx: mpesa(),
      source: "verify",
      expectedUserId: "u1",
    });
    expect(result.outcome).toBe("granted");
    // Ensured before the claim, so the renewal is computed from the launch row.
    const names = db.rpcCalls.map((c) => c.name);
    expect(names).toEqual(["ensure_premium_row"]);
    expect(db.writes.findIndex((w) => w.table === "payment_fulfillments")).toBeGreaterThanOrEqual(
      0,
    );
    expect(row(db)).toMatchObject({
      plan: "premium",
      billing_interval: "monthly",
      current_period_start: "2027-06-06T00:00:00.000Z",
      current_period_end: "2027-07-06T00:00:00.000Z",
    });
  });

  it("treats the legacy purpose as one month of Premium", async () => {
    const { db, admin } = setup([premiumRow({ user_id: "u1" })]);
    const result = await fulfillPremiumPayment(admin, {
      tx: mpesa({
        reference: "ss_premium_u1_1760000000000",
        metadata: { user_id: "u1", purpose: "premium_subscription_1mo" },
      }),
      source: "relay",
    });
    expect(result.outcome).toBe("granted");
    expect(row(db)).toMatchObject({ plan: "premium", billing_interval: "monthly" });
  });

  it("does not apply a stale charge from the monthly subscription after a switch to yearly", async () => {
    const { db, admin, calls } = setup(
      [
        premiumRow({
          user_id: "u1",
          plan: "premium",
          billing_interval: "yearly",
          auto_renew: true,
          currency: "KES",
          current_period_end: "2027-10-19T10:00:00.000Z",
          paystack_customer_code: "CUS_1",
          paystack_subscription_code: "SUB_y",
          paystack_plan_code: "PLN_cr_kes_y",
        }),
      ],
      on("GET", "/subscription?customer=42&perPage=50&plan=11", () =>
        ok([
          {
            subscription_code: "SUB_m",
            status: "active",
            email_token: "test-email-token-m",
            plan: { id: 11, plan_code: "PLN_cr_kes_m" },
          },
        ]),
      ),
      on("POST", "/subscription/disable", () => ok(null)),
    );
    const result = await fulfillPremiumPayment(admin, {
      tx: {
        reference: "PSK_stale",
        status: "success",
        amount: 65_000,
        currency: "KES",
        channel: "card",
        metadata: { invoice_action: "create" },
        customer: { id: 42, customer_code: "CUS_1" },
        authorization: { authorization_code: "AUTH_test_1", reusable: true },
        plan: { id: 11, plan_code: "PLN_cr_kes_m" },
      },
      source: "relay",
    });
    expect(result).toEqual({ outcome: "ignored", reason: "stale_subscription" });
    expect(db.rows("payment_fulfillments")[0]).toMatchObject({ purpose: "stale_subscription" });
    expect(row(db)["current_period_end"]).toBe("2027-10-19T10:00:00.000Z");
    expect(calls.find((c) => c.path === "/subscription/disable")?.body).toEqual({
      code: "SUB_m",
      token: "test-email-token-m",
    });
  });
});

describe("how the next period is paid", () => {
  it("subscribes a reusable card paid without a plan, starting at the period end", async () => {
    const { db, admin, calls } = setup(
      [premiumRow({ user_id: "u1", paystack_customer_code: "CUS_1" })],
      on("POST", "/subscription", () =>
        ok({
          subscription_code: "SUB_new",
          email_token: "test-email-token-new",
          next_payment_date: "2026-11-19T10:00:00.000Z",
        }),
      ),
    );
    const result = await fulfillPremiumPayment(admin, {
      tx: mpesa({
        channel: "card",
        authorization: {
          authorization_code: "AUTH_test_card",
          reusable: true,
          brand: "visa",
          last4: "4081",
          channel: "card",
        },
      }),
      source: "verify",
      expectedUserId: "u1",
    });
    expect(result).toMatchObject({
      outcome: "granted",
      detail: { autoRenew: true, periodEnd: "2026-11-19T10:00:00.000Z" },
    });
    const subscribe = calls.find((c) => c.method === "POST" && c.path === "/subscription");
    expect(subscribe?.body).toEqual({
      customer: "CUS_1",
      plan: "PLN_cr_kes_m",
      authorization: "AUTH_test_card",
      start_date: "2026-11-19T10:00:00+00:00",
    });
    expect(row(db)).toMatchObject({
      auto_renew: true,
      paystack_subscription_code: "SUB_new",
      paystack_email_token: "test-email-token-new",
      paystack_plan_code: "PLN_cr_kes_m",
      paystack_card_last4: "4081",
    });
    expect(db.rows("premium_subscription_secrets")[0]).toMatchObject({
      user_id: "u1",
      paystack_authorization_code: "AUTH_test_card",
    });
  });

  it("counts down when the card subscription cannot be created", async () => {
    const { db, admin } = setup(
      [premiumRow({ user_id: "u1", paystack_customer_code: "CUS_1" })],
      on("POST", "/subscription", () => ({ status: 400, json: { status: false, message: "No" } })),
    );
    const result = await fulfillPremiumPayment(admin, {
      tx: mpesa({
        channel: "card",
        authorization: { authorization_code: "AUTH_test_card", reusable: true, channel: "card" },
      }),
      source: "relay",
    });
    expect(result).toMatchObject({ outcome: "granted", detail: { autoRenew: false } });
    expect(row(db)["auto_renew"]).toBe(false);
  });

  it("mobile money counts down and retires the old card subscription", async () => {
    const { db, admin, calls } = setup(
      [
        premiumRow({
          user_id: "u1",
          plan: "premium",
          billing_interval: "monthly",
          auto_renew: true,
          currency: "KES",
          current_period_end: IN_TEN_DAYS,
          paystack_customer_code: "CUS_1",
          paystack_subscription_code: "SUB_old",
          paystack_email_token: "test-email-token-old",
          paystack_plan_code: "PLN_cr_kes_m",
        }),
      ],
      on("POST", "/subscription/disable", () => ok(null)),
    );
    const result = await fulfillPremiumPayment(admin, { tx: mpesa(), source: "relay" });
    expect(result).toMatchObject({ outcome: "granted", detail: { autoRenew: false } });
    expect(calls.find((c) => c.path === "/subscription/disable")?.body).toEqual({
      code: "SUB_old",
      token: "test-email-token-old",
    });
    expect(row(db)).toMatchObject({
      auto_renew: false,
      payment_channel: "mobile_money",
      paystack_subscription_code: null,
      paystack_email_token: null,
      paystack_plan_code: null,
      // Paying early extends from the current end.
      current_period_end: "2026-11-29T10:00:00.000Z",
    });
  });
});

describe("a suspended account (child safety moderation)", () => {
  const card = {
    channel: "card",
    authorization: {
      authorization_code: "AUTH_test_card",
      reusable: true,
      brand: "visa",
      last4: "4081",
      channel: "card",
    },
  };

  it("records a payment for a refund and applies nothing: no Premium, no card subscription, no listing", async () => {
    const { db, admin, calls } = setup([
      premiumRow({ user_id: "u1", paystack_customer_code: "CUS_1" }),
    ]);
    db.seed("account_suspensions", {
      user_id: "u1",
      report_id: "rep1",
      created_at: NOW.toISOString(),
    });
    const result = await fulfillPremiumPayment(admin, {
      tx: mpesa(card),
      source: "relay",
      event: "charge.success",
    });
    expect(result).toEqual({ outcome: "rejected", reason: "account_suspended", userId: "u1" });
    expect(db.rows("payment_fulfillments")).toEqual([
      expect.objectContaining({
        reference: "SSC-PREMIUM-MONTHLY-20261019-AAAAAAAAAA",
        user_id: "u1",
        purpose: "suspended_hold",
        amount_minor: 65_000,
        currency: "KES",
        details: expect.objectContaining({ refund_due: true, report_id: "rep1" }),
      }),
    ]);
    expect(row(db)).toMatchObject({ plan: "free" });
    expect(calls.some((c) => c.method === "POST" && c.path === "/subscription")).toBe(false);
    expect(db.rows("premium_grants")).toEqual([]);
    expect(db.rows("premium_subscription_secrets")).toEqual([]);
    expect(pushToDirectory).not.toHaveBeenCalled();
    // A second delivery of the same charge answers the same, and records nothing more.
    const again = await fulfillPremiumPayment(admin, {
      tx: mpesa(card),
      source: "verify",
      expectedUserId: "u1",
    });
    expect(again).toEqual(result);
    expect(db.rows("payment_fulfillments")).toHaveLength(1);
  });

  it("stops the subscription a renewal charge came from", async () => {
    const { db, admin, calls } = setup(
      [
        premiumRow({
          user_id: "u1",
          plan: "premium",
          billing_interval: "monthly",
          currency: "KES",
          current_period_end: IN_TEN_DAYS,
          expires_at: IN_TEN_DAYS,
          paystack_customer_code: "CUS_1",
          paystack_subscription_code: "SUB_1",
          paystack_plan_code: "PLN_cr_kes_m",
        }),
      ],
      on("GET", "/subscription?customer=42&perPage=50&plan=11", () =>
        ok([
          {
            subscription_code: "SUB_1",
            email_token: "tok",
            status: "active",
            plan: { id: 11, plan_code: "PLN_cr_kes_m" },
          },
        ]),
      ),
      on("POST", "/subscription/disable", () => ok({})),
    );
    db.seed("account_suspensions", {
      user_id: "u1",
      report_id: "rep1",
      created_at: NOW.toISOString(),
    });
    const result = await fulfillPremiumPayment(admin, {
      tx: {
        reference: "PSK_renewal_s",
        status: "success",
        amount: 65_000,
        currency: "KES",
        channel: "card",
        metadata: {},
        customer: { id: 42, customer_code: "CUS_1" },
        authorization: { authorization_code: "AUTH_test_1", reusable: true, channel: "card" },
        plan: { id: 11, plan_code: "PLN_cr_kes_m" },
      },
      source: "relay",
      event: "charge.success",
    });
    expect(result).toMatchObject({ outcome: "rejected", reason: "account_suspended" });
    expect(row(db)).toMatchObject({ current_period_end: IN_TEN_DAYS });
    expect(calls.find((c) => c.path === "/subscription/disable")?.body).toEqual({
      code: "SUB_1",
      token: "tok",
    });
  });

  it("is retried, with nothing claimed, when the suspension can't be read", async () => {
    const { db, admin } = setup([premiumRow({ user_id: "u1" })]);
    const real = admin.from.bind(admin);
    (admin as unknown as { from: (t: string) => unknown }).from = (t: string) =>
      t === "account_suspensions"
        ? {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: null, error: { message: "timeout" } }),
              }),
            }),
          }
        : real(t);
    await expect(
      fulfillPremiumPayment(admin, { tx: mpesa(), source: "relay" }),
    ).rejects.toBeTruthy();
    expect(db.rows("payment_fulfillments")).toEqual([]);
  });
});
