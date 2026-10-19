import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  fetchPaystackPlanId,
  findPaystackPlanByCode,
  getOrCreatePaystackPlan,
} from "../../src/lib/billing/paystack-plans.server";
import {
  chooseRowForAuthorization,
  disableAllActiveSubscriptions,
  disableSubscription,
  findActiveSubscriptions,
  isAlreadyDisabledMessage,
  isSupersededSubscription,
  nextWholeHour,
  retireSupersededSubscription,
  subscribeCard,
} from "../../src/lib/billing/paystack-subscriptions.server";
import { paystackRequest, toPaystackDate } from "../../src/lib/paystack.server";
import { FakeDb, ok, on, premiumRow, stubPaystack } from "./fakes";

const CREATORS_PLAN = {
  id: 11,
  plan_code: "PLN_creators_usd_m",
  name: "SokoSauti Creators Premium · Monthly · USD",
  amount: 500,
  interval: "monthly",
  currency: "USD",
};
// A SokoSauti plan on the same merchant, priced like ours on purpose.
const SOKOSAUTI_PLAN = {
  id: 22,
  plan_code: "PLN_sokosauti_premium",
  name: "SokoSauti Premium · Monthly · USD",
  amount: 500,
  interval: "monthly",
  currency: "USD",
};

const planRoutes = [
  on("GET", `/plan/${CREATORS_PLAN.plan_code}`, () => ok(CREATORS_PLAN)),
  on("GET", `/plan/${SOKOSAUTI_PLAN.plan_code}`, () => ok(SOKOSAUTI_PLAN)),
];

beforeEach(() => {
  process.env.PAYSTACK_SECRET_KEY = "sk_test_" + "abcdefghijklmnop";
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("paystackRequest", () => {
  it("never throws on an API refusal and reports Paystack's message", async () => {
    stubPaystack(
      on("GET", "/plan/PLN_x", () => ({ status: 400, json: { status: false, message: "Nope" } })),
    );
    const res = await paystackRequest("/plan/PLN_x");
    expect(res).toEqual({ ok: false, status: 400, data: null, message: "Nope" });
  });
  it("formats start dates with an offset", () => {
    expect(toPaystackDate(new Date("2026-11-19T13:00:00.000Z"))).toBe("2026-11-19T13:00:00+00:00");
  });
});

describe("findPaystackPlanByCode", () => {
  it("returns null for a SokoSauti-named plan even at a creators price, and caches nothing", async () => {
    const db = new FakeDb();
    stubPaystack(...planRoutes);
    expect(await findPaystackPlanByCode(db.client(), SOKOSAUTI_PLAN.plan_code)).toBeNull();
    expect(db.rows("paystack_plans")).toHaveLength(0);
    expect(db.writes).toHaveLength(0);
  });
  it("accepts a creators-named plan at a creators price and caches it", async () => {
    const db = new FakeDb();
    const calls = stubPaystack(...planRoutes);
    const known = await findPaystackPlanByCode(db.client(), CREATORS_PLAN.plan_code);
    expect(known).toEqual({
      plan: "premium",
      billing: "monthly",
      currency: "USD",
      amountMinor: 500,
    });
    expect(db.rows("paystack_plans")[0]).toMatchObject({
      plan: "premium",
      billing: "monthly",
      currency: "USD",
      mode: "test",
      plan_code: CREATORS_PLAN.plan_code,
      amount_minor: 500,
      interval: "monthly",
    });
    // The second lookup is served from the cache.
    await findPaystackPlanByCode(db.client(), CREATORS_PLAN.plan_code);
    expect(calls).toHaveLength(1);
  });
  it("returns null for a code Paystack does not know, and throws when Paystack cannot answer", async () => {
    const db = new FakeDb();
    stubPaystack(
      on("GET", "/plan/PLN_down", () => ({
        status: 503,
        json: { status: false, message: "down" },
      })),
    );
    expect(await findPaystackPlanByCode(db.client(), "PLN_unknown")).toBeNull();
    await expect(findPaystackPlanByCode(db.client(), "PLN_down")).rejects.toThrow(/lookup failed/);
  });
  it("reads Paystack's numeric plan id", async () => {
    stubPaystack(...planRoutes);
    expect(await fetchPaystackPlanId(CREATORS_PLAN.plan_code)).toBe(11);
    expect(await fetchPaystackPlanId("PLN_missing")).toBeNull();
  });
});

describe("getOrCreatePaystackPlan", () => {
  it("creates the creators plan once, at today's price, then reuses it", async () => {
    const db = new FakeDb();
    const calls = stubPaystack(
      on("POST", "/plan", () => ok({ id: 33, plan_code: "PLN_new_kes_y" })),
    );
    const first = await getOrCreatePaystackPlan(db.client(), {
      billing: "yearly",
      currency: "KES",
    });
    expect(first).toEqual({ planCode: "PLN_new_kes_y", amountMinor: 624_000 });
    expect(calls[0]?.body).toEqual({
      name: "SokoSauti Creators Premium · Yearly · KES",
      interval: "annually",
      amount: 624_000,
      currency: "KES",
      send_invoices: true,
      send_sms: false,
    });
    const again = await getOrCreatePaystackPlan(db.client(), {
      billing: "yearly",
      currency: "KES",
    });
    expect(again.planCode).toBe("PLN_new_kes_y");
    expect(calls).toHaveLength(1);
  });
  it("throws paystack_plan_unavailable when Paystack refuses", async () => {
    const db = new FakeDb();
    stubPaystack(
      on("POST", "/plan", () => ({ status: 400, json: { status: false, message: "Currency" } })),
    );
    await expect(
      getOrCreatePaystackPlan(db.client(), { billing: "monthly", currency: "USD" }),
    ).rejects.toThrow("paystack_plan_unavailable");
  });
});

describe("customer-wide calls only touch creators plans", () => {
  const listRoute = on("GET", "/subscription?customer=42*", () =>
    ok([
      {
        subscription_code: "SUB_creators",
        status: "active",
        email_token: "test-email-token-c",
        plan: { id: 11, plan_code: CREATORS_PLAN.plan_code },
      },
      {
        subscription_code: "SUB_sokosauti",
        status: "active",
        email_token: "test-email-token-s",
        plan: { id: 22, plan_code: SOKOSAUTI_PLAN.plan_code },
      },
      {
        subscription_code: "SUB_noplan",
        status: "active",
        email_token: "test-email-token-n",
        plan: null,
      },
      {
        subscription_code: "SUB_done",
        status: "complete",
        email_token: "test-email-token-d",
        plan: { id: 11, plan_code: CREATORS_PLAN.plan_code },
      },
    ]),
  );

  it("disableAllActiveSubscriptions skips the SokoSauti subscription and disables ours", async () => {
    const db = new FakeDb();
    const calls = stubPaystack(
      listRoute,
      ...planRoutes,
      on("POST", "/subscription/disable", () => ok(null, "Subscription disabled successfully")),
    );
    const result = await disableAllActiveSubscriptions(db.client(), { customerId: 42 });
    expect(result).toEqual({ disabled: 1, failed: 0 });
    const disabled = calls.filter((c) => c.path === "/subscription/disable").map((c) => c.body);
    expect(disabled).toEqual([{ code: "SUB_creators", token: "test-email-token-c" }]);
  });

  it("findActiveSubscriptions leaves out what it cannot prove is ours", async () => {
    const db = new FakeDb();
    stubPaystack(
      listRoute,
      on("GET", `/plan/${CREATORS_PLAN.plan_code}`, () => ok(CREATORS_PLAN)),
      on("GET", `/plan/${SOKOSAUTI_PLAN.plan_code}`, () => ({
        status: 500,
        json: { status: false, message: "boom" },
      })),
    );
    const subs = await findActiveSubscriptions(db.client(), { customerId: 42 });
    expect(subs.map((s) => s.subscriptionCode)).toEqual(["SUB_creators"]);
  });

  it("passes Paystack's numeric customer and plan ids", async () => {
    const db = new FakeDb();
    const calls = stubPaystack(on("GET", "/subscription?*", () => ok([])));
    await findActiveSubscriptions(db.client(), { customerId: 42, planId: 11 });
    expect(calls[0]?.path).toBe("/subscription?customer=42&perPage=50&plan=11");
  });
});

describe("disableSubscription", () => {
  it("counts an 'already disabled' answer as success", async () => {
    stubPaystack(
      on("POST", "/subscription/disable", () => ({
        status: 400,
        json: { status: false, message: "Subscription is already disabled" },
      })),
    );
    expect((await disableSubscription("SUB_1", "tok")).ok).toBe(true);
  });
  it("settles any other refusal by asking whether the subscription still bills", async () => {
    stubPaystack(
      on("POST", "/subscription/disable", () => ({
        status: 400,
        json: { status: false, message: "Invalid token" },
      })),
      on("GET", "/subscription/SUB_done", () => ok({ status: "complete" })),
      on("GET", "/subscription/SUB_live", () => ok({ status: "active" })),
    );
    expect((await disableSubscription("SUB_done", "tok")).ok).toBe(true);
    expect(await disableSubscription("SUB_live", "tok")).toEqual({
      ok: false,
      message: "Invalid token",
    });
  });
  it('reads only the narrow "already done" wording as success', () => {
    expect(isAlreadyDisabledMessage("Subscription is already disabled")).toBe(true);
    expect(isAlreadyDisabledMessage("Subscription not found")).toBe(true);
    expect(isAlreadyDisabledMessage("Invalid key")).toBe(false);
    expect(isAlreadyDisabledMessage("Could not cancel subscription: invalid email token")).toBe(
      false,
    );
  });
});

describe("subscribing a saved card", () => {
  it("starts the subscription at the period end, rounded up to the whole hour", async () => {
    const calls = stubPaystack(
      on("POST", "/subscription", () =>
        ok({
          subscription_code: "SUB_new",
          email_token: "test-email-token-new",
          next_payment_date: null,
        }),
      ),
    );
    const handle = await subscribeCard({
      customerCode: "CUS_1",
      planCode: CREATORS_PLAN.plan_code,
      authorizationCode: "AUTH_test_1",
      startAt: new Date("2026-11-19T12:34:56.000Z"),
    });
    expect(handle).toEqual({
      subscriptionCode: "SUB_new",
      emailToken: "test-email-token-new",
      nextPaymentDate: null,
    });
    expect(calls[0]?.body).toEqual({
      customer: "CUS_1",
      plan: CREATORS_PLAN.plan_code,
      authorization: "AUTH_test_1",
      start_date: "2026-11-19T13:00:00+00:00",
    });
  });
  it("rounds a start date up to the next whole UTC hour", () => {
    expect(nextWholeHour(new Date("2026-10-20T14:00:00.000Z")).toISOString()).toBe(
      "2026-10-20T14:00:00.000Z",
    );
    expect(nextWholeHour(new Date("2026-10-20T14:00:00.001Z")).toISOString()).toBe(
      "2026-10-20T15:00:00.000Z",
    );
    expect(nextWholeHour(new Date("2026-10-20T23:30:00.000Z")).toISOString()).toBe(
      "2026-10-21T00:00:00.000Z",
    );
  });
});

describe("superseded subscriptions", () => {
  it("retires a previous subscription on another plan code", () => {
    expect(
      isSupersededSubscription(
        { paystack_subscription_code: "SUB_a", paystack_plan_code: "PLN_m" },
        { planCode: "PLN_y" },
      ),
    ).toBe(true);
    expect(
      isSupersededSubscription(
        { paystack_subscription_code: "SUB_a", paystack_plan_code: "PLN_m" },
        { planCode: "PLN_m" },
      ),
    ).toBe(false);
  });
  it("retires any card subscription when the payment has no Paystack plan (mobile money, Pi)", () => {
    expect(
      isSupersededSubscription(
        { paystack_subscription_code: "SUB_a", paystack_plan_code: "PLN_m" },
        { planCode: null },
      ),
    ).toBe(true);
    expect(
      isSupersededSubscription(
        { paystack_subscription_code: "SUB_a", paystack_plan_code: null },
        { planCode: null },
      ),
    ).toBe(true);
  });
  it("leaves a legacy handle alone when a card charge arrives for it", () => {
    expect(
      isSupersededSubscription(
        { paystack_subscription_code: "SUB_a", paystack_plan_code: null },
        { planCode: "PLN_m" },
      ),
    ).toBe(false);
    expect(
      isSupersededSubscription(
        { paystack_subscription_code: null, paystack_plan_code: null },
        { planCode: null },
      ),
    ).toBe(false);
  });
  it("disables the old subscription and clears its handle from the row", async () => {
    const db = new FakeDb().seed(
      "premium_subscriptions",
      premiumRow({
        user_id: "u1",
        plan: "premium",
        paystack_subscription_code: "SUB_old",
        paystack_email_token: "test-email-token-old",
        paystack_plan_code: "PLN_old",
        paystack_next_payment_date: "2026-11-01T00:00:00Z",
      }),
    );
    const calls = stubPaystack(on("POST", "/subscription/disable", () => ok(null)));
    await retireSupersededSubscription(
      db.client(),
      {
        userId: "u1",
        paystack_subscription_code: "SUB_old",
        paystack_email_token: "test-email-token-old",
        paystack_plan_code: "PLN_old",
      },
      { planCode: null },
    );
    expect(calls.map((c) => c.body)).toEqual([{ code: "SUB_old", token: "test-email-token-old" }]);
    expect(db.rows("premium_subscriptions")[0]).toMatchObject({
      paystack_subscription_code: null,
      paystack_email_token: null,
      paystack_next_payment_date: null,
      paystack_plan_code: null,
    });
  });
});

describe("accounts sharing one Paystack customer", () => {
  const a = { user_id: "A" };
  const b = { user_id: "B" };
  it("is unambiguous with one row", () => {
    expect(chooseRowForAuthorization([a], new Map(), null)).toBe(a);
    expect(chooseRowForAuthorization([], new Map(), "AUTH_test_1")).toBeNull();
  });
  it("picks the row whose saved card authorization matches", () => {
    const secrets = new Map([
      ["A", "AUTH_test_a"],
      ["B", "AUTH_test_b"],
    ]);
    expect(chooseRowForAuthorization([a, b], secrets, "AUTH_test_b")).toBe(b);
    expect(chooseRowForAuthorization([a, b], secrets, "AUTH_test_x")).toBeNull();
    expect(chooseRowForAuthorization([a, b], secrets, null)).toBeNull();
  });
  it("picks the only row with no saved authorization when none matches (its first charge is still to come)", () => {
    const secrets = new Map([["A", "AUTH_test_a"]]);
    expect(chooseRowForAuthorization([a, b], secrets, "AUTH_test_new")).toBe(b);
    expect(chooseRowForAuthorization([a, b], new Map(), "AUTH_test_new")).toBeNull();
  });
});
