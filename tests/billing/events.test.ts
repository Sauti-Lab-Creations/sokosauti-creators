import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/directory.server", () => ({
  pushToDirectory: vi.fn(async () => true),
}));

import {
  handleCreatorsPaystackEvent,
  handleDirectWebhookRequest,
  handleRelayRequest,
  verifyRelaySignature,
} from "../../src/lib/billing/events.server";
import { FakeDb, ok, on, premiumRow, stubPaystack, type PaystackRoute } from "./fakes";

const RELAY_SECRET = "relay-secret-for-tests";
const PAYSTACK_SECRET = "sk_test_" + "abcdefghijklmnop";
const NOW = new Date("2026-10-19T10:00:00.000Z");

const CREATORS_PLAN_ROW = {
  plan: "premium",
  billing: "monthly",
  currency: "KES",
  mode: "test",
  plan_code: "PLN_cr_kes_m",
  amount_minor: 65_000,
  interval: "monthly",
  name: "SokoSauti Creators Premium · Monthly · KES",
};

async function hmacHex(secret: string, body: string, hash: "SHA-256" | "SHA-512") {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(body));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** What SokoSauti's relayToCreatorsApp sends. */
async function relayRequest(
  evt: unknown,
  opts: { ts?: number; secret?: string; signature?: string } = {},
) {
  const raw = JSON.stringify(evt);
  const ts = String(opts.ts ?? Date.now());
  const sig =
    opts.signature ?? (await hmacHex(opts.secret ?? RELAY_SECRET, `${ts}.${raw}`, "SHA-256"));
  return new Request("https://creators.sokosauti.com/api/public/webhooks/paystack-relay", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Relay-Signature": `sha256=${sig}`,
      "X-Relay-Timestamp": ts,
    },
    body: raw,
  });
}

function creatorsCharge(over: Record<string, unknown> = {}) {
  return {
    event: "charge.success",
    data: {
      status: "success",
      reference: "SSC-PREMIUM-MONTHLY-20261019-AAAAAAAAAA",
      amount: 65_000,
      currency: "KES",
      channel: "mobile_money",
      metadata: {
        app: "creators",
        purpose: "creator_premium",
        user_id: "u1",
        plan: "premium",
        billing: "monthly",
        currency: "KES",
        source: "creators_inline",
      },
      customer: { id: 42, customer_code: "CUS_1", email: "c@example.com" },
      authorization: {
        authorization_code: "AUTH_test_mm",
        reusable: false,
        channel: "mobile_money",
      },
      plan: {},
      ...over,
    },
  };
}

function setup(rows: Record<string, unknown>[] = [], ...routes: PaystackRoute[]) {
  const db = new FakeDb();
  db.seed("paystack_plans", { ...CREATORS_PLAN_ROW });
  for (const r of rows) db.seed("premium_subscriptions", r);
  const calls = stubPaystack(...routes);
  return { db, admin: db.client(), calls };
}

const row = (db: FakeDb, userId = "u1") =>
  db.rows("premium_subscriptions").find((r) => r["user_id"] === userId) ?? {};

beforeEach(() => {
  process.env.PAYSTACK_SECRET_KEY = PAYSTACK_SECRET;
  process.env.PAYSTACK_RELAY_SECRET = RELAY_SECRET;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("relay signature", () => {
  it("accepts SokoSauti's signed relay and fulfils a creators charge", async () => {
    const { db, admin } = setup([premiumRow({ user_id: "u1" })]);
    const res = await handleRelayRequest(await relayRequest(creatorsCharge()), admin);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toMatchObject({ received: true, outcome: "handled", event: "charge.success" });
    expect(body["fulfil"]).toMatchObject({ outcome: "granted", userId: "u1" });
    expect(row(db)["plan"]).toBe("premium");
    expect(db.rows("paystack_events")[0]).toMatchObject({
      event: "charge.success",
      reference: "SSC-PREMIUM-MONTHLY-20261019-AAAAAAAAAA",
      customer_code: "CUS_1",
      source: "relay",
    });
    expect(db.rows("payment_fulfillments")[0]).toMatchObject({ source: "relay" });
  });

  it("rejects a wrong signature with 401 and writes nothing", async () => {
    const { db, admin } = setup([premiumRow({ user_id: "u1" })]);
    const res = await handleRelayRequest(
      await relayRequest(creatorsCharge(), { secret: "not-the-secret" }),
      admin,
    );
    expect(res.status).toBe(401);
    expect(await res.text()).toBe("invalid signature");
    expect(db.writes).toHaveLength(0);
  });

  it("rejects a stale or missing timestamp with 401", async () => {
    const { admin } = setup();
    const stale = await handleRelayRequest(
      await relayRequest(creatorsCharge(), { ts: Date.now() - 6 * 60 * 1000 }),
      admin,
    );
    expect(stale.status).toBe(401);
    expect(await stale.text()).toBe("stale or missing timestamp");
    const raw = JSON.stringify(creatorsCharge());
    expect(await verifyRelaySignature(raw, "sha256=abc", null, RELAY_SECRET)).toBe("stale");
  });

  it("signs the timestamp too: a replayed body under a fresh timestamp fails", async () => {
    const raw = JSON.stringify(creatorsCharge());
    const oldTs = String(Date.now() - 60_000);
    const sig = await hmacHex(RELAY_SECRET, `${oldTs}.${raw}`, "SHA-256");
    expect(await verifyRelaySignature(raw, `sha256=${sig}`, oldTs, RELAY_SECRET)).toBe("ok");
    expect(await verifyRelaySignature(raw, `sha256=${sig}`, String(Date.now()), RELAY_SECRET)).toBe(
      "invalid",
    );
  });

  it("answers 503 when the relay secret is not configured", async () => {
    const { admin } = setup();
    delete process.env.PAYSTACK_RELAY_SECRET;
    const res = await handleRelayRequest(await relayRequest(creatorsCharge()), admin);
    expect(res.status).toBe(503);
    // Like any outage: no setting is named to the caller (user-safe-errors C48).
    await expect(res.text()).resolves.toBe("Unavailable");
  });

  it("answers 400 to a body that is not JSON", async () => {
    const { admin } = setup();
    const ts = String(Date.now());
    const raw = "not json";
    const req = new Request("https://x/relay", {
      method: "POST",
      headers: {
        "X-Relay-Signature": `sha256=${await hmacHex(RELAY_SECRET, `${ts}.${raw}`, "SHA-256")}`,
        "X-Relay-Timestamp": ts,
      },
      body: raw,
    });
    expect((await handleRelayRequest(req, admin)).status).toBe(400);
  });
});

describe("ownership", () => {
  it("ignores a SokoSauti-owned charge with 200 and no database writes", async () => {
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
    const brandPlan = creatorsCharge({
      reference: "SS-LITE-MONTHLY-20261019-BBBBBBBBBB",
      amount: 195_000,
      metadata: {
        user_id: "brand-1",
        plan: "lite",
        billing: "monthly",
        source: "sokosauti_inline",
      },
    });
    const brandRenewal = creatorsCharge({
      reference: "T_renewal",
      amount: 195_000,
      metadata: { invoice_action: "create" },
      plan: { id: 9, plan_code: "PLN_sokosauti_lite" },
    });
    const escrow = creatorsCharge({
      reference: "CAMP42-lx0abc",
      metadata: { purpose: "collab_escrow" },
    });
    for (const evt of [brandPlan, brandRenewal, escrow]) {
      const res = await handleRelayRequest(await relayRequest(evt), admin);
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ outcome: "ignored", reason: "not_creators" });
    }
    expect(db.writes).toHaveLength(0);
    expect(row(db)["plan"]).toBe("free");
  });

  it("ignores events it never handles", async () => {
    const { db, admin } = setup();
    const result = await handleCreatorsPaystackEvent(
      admin,
      { event: "transfer.success", data: { reference: "ss-payout-CAMP42" } },
      "relay",
    );
    expect(result).toEqual({
      outcome: "ignored",
      event: "transfer.success",
      reason: "unhandled_event",
    });
    expect(db.writes).toHaveLength(0);
  });
});

describe("subscription events", () => {
  const createEvent = (over: Record<string, unknown> = {}) => ({
    event: "subscription.create",
    data: {
      status: "active",
      subscription_code: "SUB_new",
      next_payment_date: "2026-11-19T10:00:00.000Z",
      plan: {
        plan_code: "PLN_cr_kes_m",
        name: "SokoSauti Creators Premium · Monthly · KES",
        amount: 65_000,
        interval: "monthly",
        currency: "KES",
      },
      authorization: {
        authorization_code: "AUTH_test_card",
        reusable: true,
        channel: "card",
        brand: "visa",
        last4: "4081",
      },
      customer: { customer_code: "CUS_1", email: "c@example.com" },
      ...over,
    },
  });

  it("subscription.create for a creators plan on a known customer writes the handle, auto_renew and card", async () => {
    const { db, admin } = setup(
      [
        premiumRow({
          user_id: "u1",
          plan: "premium",
          billing_interval: "monthly",
          current_period_end: "2026-11-19T10:00:00.000Z",
          paystack_customer_code: "CUS_1",
        }),
      ],
      on("GET", "/subscription/SUB_new", () =>
        ok({
          status: "active",
          email_token: "test-email-token-new",
          next_payment_date: "2026-11-19T10:00:00.000Z",
          plan: { plan_code: "PLN_cr_kes_m" },
        }),
      ),
    );
    const res = await handleRelayRequest(await relayRequest(createEvent()), admin);
    expect(res.status).toBe(200);
    expect(row(db)).toMatchObject({
      paystack_subscription_code: "SUB_new",
      paystack_email_token: "test-email-token-new",
      paystack_plan_code: "PLN_cr_kes_m",
      paystack_next_payment_date: "2026-11-19T10:00:00.000Z",
      auto_renew: true,
      cancel_at_period_end: false,
      payment_channel: "card",
      paystack_card_brand: "visa",
      paystack_card_last4: "4081",
    });
    expect(db.rows("premium_subscription_secrets")[0]).toMatchObject({
      user_id: "u1",
      paystack_authorization_code: "AUTH_test_card",
    });
  });

  it("subscription.create for a creators plan with no matching account answers 500 so it is retried", async () => {
    const { admin } = setup([]);
    const res = await handleRelayRequest(await relayRequest(createEvent()), admin);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ received: false, error: "processing_failed" });
  });

  it("subscription.create for a suspended account stops the subscription (token read from Paystack) and adopts nothing", async () => {
    const { db, admin, calls } = setup(
      [premiumRow({ user_id: "u1", plan: "free", paystack_customer_code: "CUS_1" })],
      on("GET", "/subscription/SUB_new", () =>
        ok({ status: "active", email_token: "test-email-token-new" }),
      ),
      on("POST", "/subscription/disable", () => ok(null, "Subscription disabled successfully")),
    );
    db.seed("account_suspensions", { user_id: "u1", report_id: "r1" });
    const res = await handleRelayRequest(await relayRequest(createEvent()), admin);
    expect(res.status).toBe(200);
    expect(calls.find((c) => c.path === "/subscription/disable")?.body).toEqual({
      code: "SUB_new",
      token: "test-email-token-new",
    });
    expect(row(db)["paystack_subscription_code"] ?? null).toBeNull();
    expect(row(db)["plan"]).toBe("free");
  });

  it("subscription.create for a suspended account answers 500 (retried) when Paystack won't stop it", async () => {
    const { db, admin } = setup(
      [premiumRow({ user_id: "u1", plan: "free", paystack_customer_code: "CUS_1" })],
      on("GET", "/subscription/SUB_new", () =>
        ok({ status: "active", email_token: "test-email-token-new" }),
      ),
      on("POST", "/subscription/disable", () => ({
        status: 400,
        json: { status: false, message: "Something went wrong" },
      })),
    );
    db.seed("account_suspensions", { user_id: "u1", report_id: "r1" });
    const res = await handleRelayRequest(await relayRequest(createEvent()), admin);
    expect(res.status).toBe(500);
    expect(row(db)["paystack_subscription_code"] ?? null).toBeNull();
  });

  it("subscription.not_renew schedules Free at the period end", async () => {
    const { db, admin } = setup([
      premiumRow({
        user_id: "u1",
        plan: "premium",
        auto_renew: true,
        current_period_end: "2026-11-19T10:00:00.000Z",
        paystack_subscription_code: "SUB_1",
        paystack_next_payment_date: "2026-11-19T10:00:00.000Z",
      }),
    ]);
    const res = await handleRelayRequest(
      await relayRequest({
        event: "subscription.not_renew",
        data: {
          status: "non-renewing",
          subscription_code: "SUB_1",
          plan: { plan_code: "PLN_cr_kes_m" },
          customer: { customer_code: "CUS_1" },
        },
      }),
      admin,
    );
    expect(res.status).toBe(200);
    expect(row(db)).toMatchObject({
      plan: "premium",
      cancel_at_period_end: true,
      auto_renew: false,
      pending_plan: "free",
      pending_billing: null,
      pending_effective_at: "2026-11-19T10:00:00.000Z",
      pending_requested_at: NOW.toISOString(),
      // not_renew keeps the date; only disable clears it.
      paystack_next_payment_date: "2026-11-19T10:00:00.000Z",
    });
  });

  it("subscription.disable on an ended period settles the account to Free at once", async () => {
    const { db, admin } = setup([
      premiumRow({
        user_id: "u1",
        plan: "premium",
        auto_renew: true,
        current_period_end: "2026-10-19T09:00:00.000Z",
        paystack_subscription_code: "SUB_1",
      }),
    ]);
    const res = await handleRelayRequest(
      await relayRequest({
        event: "subscription.disable",
        data: {
          status: "complete",
          subscription_code: "SUB_1",
          plan: { plan_code: "PLN_cr_kes_m" },
        },
      }),
      admin,
    );
    expect(res.status).toBe(200);
    expect(db.rpcCalls).toContainEqual({
      name: "settle_premium_periods",
      args: { _user_id: "u1" },
    });
    expect(row(db)).toMatchObject({ plan: "free", previous_plan: "premium" });
  });

  it("leaves the row alone for a late event about a retired subscription", async () => {
    const { db, admin } = setup([
      premiumRow({
        user_id: "u1",
        plan: "premium",
        auto_renew: true,
        current_period_end: "2026-11-19T10:00:00.000Z",
        paystack_subscription_code: "SUB_current",
      }),
    ]);
    const res = await handleRelayRequest(
      await relayRequest({
        event: "subscription.not_renew",
        data: { subscription_code: "SUB_retired", plan: { plan_code: "PLN_cr_kes_m" } },
      }),
      admin,
    );
    expect(res.status).toBe(200);
    expect(row(db)).toMatchObject({
      auto_renew: true,
      cancel_at_period_end: false,
      pending_plan: null,
    });
  });
});

describe("invoice events", () => {
  const failed = (createdAt: string) => ({
    event: "invoice.payment_failed",
    data: {
      status: "pending",
      paid: false,
      subscription: {
        status: "active",
        subscription_code: "SUB_1",
        email_token: "test-email-token-1",
        next_payment_date: "2026-11-19T10:00:00.000Z",
      },
      customer: { id: 42, customer_code: "CUS_1" },
      transaction: {},
      created_at: createdAt,
    },
  });

  it("marks a failed renewal", async () => {
    const { db, admin } = setup([
      premiumRow({
        user_id: "u1",
        plan: "premium",
        started_at: "2026-09-19T10:00:00.000Z",
        paystack_subscription_code: "SUB_1",
      }),
    ]);
    const res = await handleRelayRequest(
      await relayRequest(failed("2026-10-19T09:00:00.000Z")),
      admin,
    );
    expect(res.status).toBe(200);
    expect(row(db)).toMatchObject({
      payment_failed_at: "2026-10-19T09:00:00.000Z",
      paystack_email_token: "test-email-token-1",
      status: "active",
    });
  });

  it("does not mark a failure older than the last activation (a late redelivery)", async () => {
    const { db, admin } = setup([
      premiumRow({
        user_id: "u1",
        plan: "premium",
        started_at: "2026-10-19T09:30:00.000Z",
        paystack_subscription_code: "SUB_1",
      }),
    ]);
    const res = await handleRelayRequest(
      await relayRequest(failed("2026-10-19T09:00:00.000Z")),
      admin,
    );
    expect(res.status).toBe(200);
    expect(row(db)["payment_failed_at"]).toBeNull();
  });

  it("ignores an invoice for a subscription on somebody else's plan", async () => {
    const { db, admin } = setup(
      [],
      on("GET", "/subscription/SUB_1", () =>
        ok({ status: "active", plan: { plan_code: "PLN_sokosauti_lite" } }),
      ),
      on("GET", "/plan/PLN_sokosauti_lite", () =>
        ok({
          name: "SokoSauti Lite · Monthly · KES",
          amount: 195_000,
          interval: "monthly",
          currency: "KES",
        }),
      ),
    );
    const result = await handleCreatorsPaystackEvent(
      admin,
      failed("2026-10-19T09:00:00.000Z"),
      "relay",
    );
    expect(result).toMatchObject({ outcome: "ignored", reason: "not_creators" });
    expect(db.writes).toHaveLength(0);
  });
});

describe("failures", () => {
  it("answers 500 when the handler throws, so SokoSauti answers 500 and Paystack redelivers", async () => {
    const { db, admin } = setup([]);
    db.rpcs["ensure_premium_row"] = () => ({ data: null, error: { message: "db down" } });
    const res = await handleRelayRequest(await relayRequest(creatorsCharge()), admin);
    expect(res.status).toBe(500);
    expect(db.rows("payment_fulfillments")).toHaveLength(0);
  });

  it("answers 500 when Paystack cannot say whose plan a renewal is for", async () => {
    const { admin } = setup(
      [],
      on("GET", "/plan/PLN_unknown", () => ({
        status: 502,
        json: { status: false, message: "Bad gateway" },
      })),
    );
    const res = await handleRelayRequest(
      await relayRequest(
        creatorsCharge({
          reference: "T_r",
          metadata: { invoice_action: "create" },
          plan: { plan_code: "PLN_unknown" },
        }),
      ),
      admin,
    );
    expect(res.status).toBe(500);
  });
});

describe("direct webhook", () => {
  it("checks Paystack's HMAC-SHA512 signature and runs the same handler", async () => {
    const { db, admin } = setup([premiumRow({ user_id: "u1" })]);
    const raw = JSON.stringify(creatorsCharge());
    const good = new Request("https://x/api/public/webhooks/paystack", {
      method: "POST",
      headers: { "x-paystack-signature": await hmacHex(PAYSTACK_SECRET, raw, "SHA-512") },
      body: raw,
    });
    const res = await handleDirectWebhookRequest(good, admin);
    expect(res.status).toBe(200);
    expect(db.rows("paystack_events")[0]).toMatchObject({ source: "direct" });
    expect(row(db)["plan"]).toBe("premium");

    const bad = new Request("https://x/api/public/webhooks/paystack", {
      method: "POST",
      headers: { "x-paystack-signature": "deadbeef" },
      body: raw,
    });
    expect((await handleDirectWebhookRequest(bad, admin)).status).toBe(401);
  });
});
