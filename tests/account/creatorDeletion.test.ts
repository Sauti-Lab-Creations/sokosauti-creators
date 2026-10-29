// Creator account deletion: the blocker refuses without changing anything; the order is
// blocker, Paystack (each subscription stopped and confirmed), one database call, then the
// auth user; a failure after the Paystack stop says so; an unconfirmed stop deletes nothing.
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  AccountDeletionError,
  SUPPORT_EMAIL,
  billingStopped,
  deleteCreatorAccount,
  stopCreatorBilling,
} from "../../src/lib/account-deletion.server";
import { FakeDb, ok, on, stubPaystack, type PaystackRoute } from "../billing/fakes";

const CREATOR = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

interface Harness {
  db: FakeDb;
  order: string[];
  deleteUser: ReturnType<typeof vi.fn>;
  admin: SupabaseClient;
}

function harness(opts: { blocker?: Record<string, unknown> } = {}): Harness {
  const db = new FakeDb();
  const order: string[] = [];
  db.rpcs["creator_deletion_blocker"] = () => {
    order.push("blocker");
    return {
      data: opts.blocker ?? {
        blocked: false,
        escrow_funded: 0,
        escrow_release_pending: 0,
        payouts_pending: 0,
      },
      error: null,
    };
  };
  db.rpcs["delete_creator_account_data"] = () => {
    order.push("delete");
    return { data: { ok: true, deleted: {} }, error: null };
  };
  const deleteUser = vi.fn(async () => {
    order.push("auth");
    return { error: null };
  });
  const admin = Object.assign(db.client(), {
    auth: { admin: { deleteUser, getUserById: vi.fn() } },
  }) as unknown as SupabaseClient;
  return { db, order, deleteUser, admin };
}

function premium(over: Record<string, unknown>) {
  return {
    user_id: CREATOR,
    environment: "live",
    plan: "premium",
    status: "active",
    auto_renew: true,
    paystack_customer_code: "CUS_A",
    paystack_subscription_code: "SUB_A",
    paystack_email_token: "tok_a",
    paystack_plan_code: "PLN_creators",
    ...over,
  };
}

/** A capture for the order of Paystack calls, added to the stub routes. */
function trace(order: string[], route: PaystackRoute): PaystackRoute {
  return (call) => {
    const reply = route(call);
    if (reply) order.push(`paystack:${call.method} ${call.path.split("?")[0]}`);
    return reply;
  };
}

async function rejectionOf(p: Promise<unknown>): Promise<AccountDeletionError> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(AccountDeletionError);
    return e as AccountDeletionError;
  }
  throw new Error("expected the deletion to be refused");
}

beforeEach(() => {
  vi.stubEnv("PAYSTACK_SECRET_KEY", "sk_test_not_real");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("billingStopped: what Paystack's status says", () => {
  it("is stopped only for statuses that will not bill again", () => {
    for (const s of ["not_found", "non-renewing", "cancelled", "completed", "NON-RENEWING"]) {
      expect(billingStopped(s)).toBe(true);
    }
    for (const s of ["active", "attention", "", "something-new"]) {
      expect(billingStopped(s)).toBe(false);
    }
  });
});

describe("blocker refusal changes nothing", () => {
  it("refuses with 409 and no Paystack call, no delete, no auth delete, no write", async () => {
    const h = harness({
      blocker: { blocked: true, escrow_funded: 1, escrow_release_pending: 0, payouts_pending: 0 },
    });
    h.db.seed("premium_subscriptions", premium({}));
    const calls = stubPaystack();

    const err = await rejectionOf(deleteCreatorAccount(h.admin, CREATOR));

    expect(err.status).toBe(409);
    expect(err.outcome).toEqual({ subscriptionCancelled: false, accountDeleted: false });
    expect(err.message).toContain("1 collaboration payment is still held or being released");
    expect(err.message).toContain("Nothing has been changed");
    expect(err.message).toContain(SUPPORT_EMAIL);
    expect(calls).toHaveLength(0);
    expect(h.order).toEqual(["blocker"]);
    expect(h.deleteUser).not.toHaveBeenCalled();
    expect(h.db.writes).toEqual([]);
    expect(h.db.rpcCalls.map((c) => c.name)).toEqual(["creator_deletion_blocker"]);
    expect(h.db.tables.premium_subscriptions).toEqual([premium({})]);
  });

  it("refuses for pending payouts too, with a readable count", async () => {
    const h = harness({
      blocker: { blocked: true, escrow_funded: 0, escrow_release_pending: 0, payouts_pending: 2 },
    });
    const err = await rejectionOf(deleteCreatorAccount(h.admin, CREATOR));
    expect(err.status).toBe(409);
    expect(err.message).toContain("2 payouts are still pending");
  });

  it("answers 503 and deletes nothing when the blocker cannot be read", async () => {
    const h = harness();
    h.db.rpcs["creator_deletion_blocker"] = () => ({ data: null, error: { message: "down" } });
    const err = await rejectionOf(deleteCreatorAccount(h.admin, CREATOR));
    expect(err.status).toBe(503);
    expect(h.deleteUser).not.toHaveBeenCalled();
    expect(h.db.rpcCalls.map((c) => c.name)).toEqual(["creator_deletion_blocker"]);
  });
});

describe("route order on success", () => {
  it("runs blocker, then Paystack stop and confirm, then the data delete, then the auth user", async () => {
    const h = harness();
    h.db.seed("premium_subscriptions", premium({}));
    stubPaystack(
      trace(
        h.order,
        on("POST", "/subscription/disable", () => ok({}, "Subscription disabled")),
      ),
      trace(
        h.order,
        on("GET", "/subscription/SUB_A", () =>
          ok({ status: "non-renewing", email_token: "tok_a" }),
        ),
      ),
    );

    await deleteCreatorAccount(h.admin, CREATOR);

    expect(h.order).toEqual([
      "blocker",
      "paystack:POST /subscription/disable",
      "paystack:GET /subscription/SUB_A",
      "delete",
      "auth",
    ]);
    expect(h.deleteUser).toHaveBeenCalledWith(CREATOR);
  });

  it("with no Premium rows makes no Paystack call and still deletes", async () => {
    const h = harness();
    const calls = stubPaystack();
    await deleteCreatorAccount(h.admin, CREATOR);
    expect(calls).toHaveLength(0);
    expect(h.order).toEqual(["blocker", "delete", "auth"]);
  });
});

describe("failure after the Paystack stop", () => {
  it("says the subscription was cancelled and the account was not deleted, with the support address", async () => {
    const h = harness();
    h.db.rpcs["delete_creator_account_data"] = () => ({
      data: null,
      error: { message: "deadlock" },
    });
    h.db.seed("premium_subscriptions", premium({}));
    stubPaystack(
      on("POST", "/subscription/disable", () => ok({})),
      on("GET", "/subscription/SUB_A", () => ok({ status: "cancelled", email_token: "tok_a" })),
    );

    const err = await rejectionOf(deleteCreatorAccount(h.admin, CREATOR));

    expect(err.status).toBe(500);
    expect(err.outcome).toEqual({ subscriptionCancelled: true, accountDeleted: false });
    expect(err.message).toContain("Your Premium subscription was cancelled");
    expect(err.message).toContain("your account was not deleted");
    expect(err.message).toContain(SUPPORT_EMAIL);
    expect(h.deleteUser).not.toHaveBeenCalled();
  });

  it("the same message when the auth user cannot be deleted after the data is gone", async () => {
    const h = harness();
    h.db.seed("premium_subscriptions", premium({}));
    h.deleteUser.mockImplementationOnce(async () => {
      h.order.push("auth");
      return { error: { message: "auth down" } };
    });
    stubPaystack(
      on("POST", "/subscription/disable", () => ok({})),
      on("GET", "/subscription/SUB_A", () => ok({ status: "non-renewing", email_token: "tok_a" })),
    );

    const err = await rejectionOf(deleteCreatorAccount(h.admin, CREATOR));

    expect(err.status).toBe(500);
    expect(err.outcome).toEqual({ subscriptionCancelled: true, accountDeleted: false });
    expect(err.message).toContain("Your Premium subscription was cancelled");
    expect(err.message).toContain(SUPPORT_EMAIL);
  });

  it("reports no cancellation when there was no subscription to stop", async () => {
    const h = harness();
    h.db.rpcs["delete_creator_account_data"] = () => ({ data: null, error: { message: "boom" } });
    const err = await rejectionOf(deleteCreatorAccount(h.admin, CREATOR));
    expect(err.outcome).toEqual({ subscriptionCancelled: false, accountDeleted: false });
    expect(err.message).not.toContain("cancelled");
    expect(err.message).toContain("Your account was not deleted");
  });

  it("a delete refused as blocked (money appeared after the check) keeps the cancellation honest", async () => {
    const h = harness();
    h.db.seed("premium_subscriptions", premium({}));
    h.db.rpcs["delete_creator_account_data"] = () => ({
      data: { ok: false, reason: "blocked", blocker: { blocked: true, escrow_funded: 1 } },
      error: null,
    });
    stubPaystack(
      on("POST", "/subscription/disable", () => ok({})),
      on("GET", "/subscription/SUB_A", () => ok({ status: "non-renewing", email_token: "tok_a" })),
    );

    const err = await rejectionOf(deleteCreatorAccount(h.admin, CREATOR));

    expect(err.status).toBe(409);
    expect(err.outcome).toEqual({ subscriptionCancelled: true, accountDeleted: false });
    expect(h.deleteUser).not.toHaveBeenCalled();
  });
});

describe("Paystack stop is fail-closed", () => {
  it("refuses with 503 and deletes nothing when the disable fails and Paystack still shows it active", async () => {
    const h = harness();
    h.db.seed("premium_subscriptions", premium({}));
    stubPaystack(
      on("POST", "/subscription/disable", () => ({
        status: 400,
        json: { status: false, message: "Could not disable" },
      })),
      on("GET", "/subscription/SUB_A", () => ok({ status: "active", email_token: "tok_a" })),
    );

    const err = await rejectionOf(deleteCreatorAccount(h.admin, CREATOR));

    expect(err.status).toBe(503);
    expect(err.outcome).toEqual({ subscriptionCancelled: false, accountDeleted: false });
    expect(err.message).toContain("nothing was removed");
    expect(h.db.rpcCalls.map((c) => c.name)).toEqual(["creator_deletion_blocker"]);
    expect(h.deleteUser).not.toHaveBeenCalled();
  });

  it("refuses with 503 when the status read cannot reach Paystack, even after a clean disable", async () => {
    const h = harness();
    h.db.seed("premium_subscriptions", premium({}));
    const fetchStub = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (init?.method === "POST")
        return new Response(JSON.stringify({ status: true, message: "ok" }), { status: 200 });
      throw new TypeError("fetch failed");
    });
    vi.stubGlobal("fetch", fetchStub);

    const err = await rejectionOf(deleteCreatorAccount(h.admin, CREATOR));

    expect(err.status).toBe(503);
    expect(err.outcome.accountDeleted).toBe(false);
    expect(h.deleteUser).not.toHaveBeenCalled();
    expect(h.db.rpcCalls.map((c) => c.name)).toEqual(["creator_deletion_blocker"]);
  });

  it("refuses while the subscription is attention (a failed charge still retrying)", async () => {
    const h = harness();
    h.db.seed("premium_subscriptions", premium({}));
    stubPaystack(
      on("POST", "/subscription/disable", () => ok({})),
      on("GET", "/subscription/SUB_A", () => ok({ status: "attention", email_token: "tok_a" })),
    );
    const err = await rejectionOf(deleteCreatorAccount(h.admin, CREATOR));
    expect(err.status).toBe(503);
    expect(h.deleteUser).not.toHaveBeenCalled();
  });

  it("treats a subscription Paystack no longer knows as stopped", async () => {
    const h = harness();
    h.db.seed("premium_subscriptions", premium({}));
    stubPaystack(
      on("POST", "/subscription/disable", () => ({
        status: 404,
        json: { status: false, message: "Subscription not found" },
      })),
      on("GET", "/subscription/SUB_A", () => ({
        status: 404,
        json: { status: false, message: "Not found" },
      })),
    );
    await deleteCreatorAccount(h.admin, CREATOR);
    expect(h.deleteUser).toHaveBeenCalledWith(CREATOR);
  });

  it("refuses with 503 when a shared customer code is the only handle", async () => {
    const h = harness();
    h.db.seed(
      "premium_subscriptions",
      premium({ paystack_subscription_code: null, paystack_email_token: null }),
      premium({
        user_id: OTHER,
        paystack_customer_code: "CUS_A",
        paystack_subscription_code: null,
      }),
    );
    const calls = stubPaystack();

    const err = await rejectionOf(deleteCreatorAccount(h.admin, CREATOR));

    expect(err.status).toBe(503);
    expect(calls).toHaveLength(0);
    expect(h.deleteUser).not.toHaveBeenCalled();
  });

  it("refuses with 503 when auto-renew is on but there is no code to stop", async () => {
    const h = harness();
    h.db.seed(
      "premium_subscriptions",
      premium({ paystack_subscription_code: null, paystack_customer_code: null }),
    );
    const err = await rejectionOf(deleteCreatorAccount(h.admin, CREATOR));
    expect(err.status).toBe(503);
    expect(h.deleteUser).not.toHaveBeenCalled();
  });

  it("refuses with 503 when the Paystack key is missing and a subscription must be stopped", async () => {
    vi.stubEnv("PAYSTACK_SECRET_KEY", undefined);
    const h = harness();
    h.db.seed("premium_subscriptions", premium({}));
    const err = await rejectionOf(deleteCreatorAccount(h.admin, CREATOR));
    expect(err.status).toBe(503);
    expect(h.deleteUser).not.toHaveBeenCalled();
  });

  it("with auto-renew and no subscription code: stops the creators plan, leaves the SokoSauti plan alone", async () => {
    const h = harness();
    h.db.seed(
      "premium_subscriptions",
      premium({ paystack_subscription_code: null, paystack_email_token: null }),
    );
    h.db.seed("paystack_plans", {
      plan: "premium",
      billing: "monthly",
      currency: "KES",
      plan_code: "PLN_creators",
      amount_minor: 60000,
    });
    const calls = stubPaystack(
      on("GET", "/customer/CUS_A", () => ok({ id: 123 })),
      on("GET", "/subscription?customer=123&perPage=50", () =>
        ok([
          {
            subscription_code: "SUB_C",
            status: "active",
            email_token: "tok_c",
            plan: { plan_code: "PLN_creators" },
          },
          {
            subscription_code: "SUB_S",
            status: "active",
            email_token: "tok_s",
            plan: { plan_code: "PLN_sokosauti" },
          },
        ]),
      ),
      on("GET", "/plan/PLN_sokosauti", () => ({
        status: 404,
        json: { status: false, message: "Plan not found" },
      })),
      on("POST", "/subscription/disable", () => ok({})),
      on("GET", "/subscription/SUB_C", () => ok({ status: "non-renewing", email_token: "tok_c" })),
    );

    const result = await stopCreatorBilling(h.admin, CREATOR);

    expect(result).toEqual({ ok: true, subscriptions: 1 });
    const disabled = calls.filter((c) => c.method === "POST").map((c) => c.body?.code);
    expect(disabled).toEqual(["SUB_C"]);
  });

  it("refuses when a live subscription on the customer cannot be attributed to a plan", async () => {
    const h = harness();
    h.db.seed(
      "premium_subscriptions",
      premium({ paystack_subscription_code: null, paystack_email_token: null }),
    );
    stubPaystack(
      on("GET", "/customer/CUS_A", () => ok({ id: 123 })),
      on("GET", "/subscription?customer=123&perPage=50", () =>
        ok([{ subscription_code: "SUB_X", status: "active", email_token: "tok_x", plan: null }]),
      ),
    );
    const result = await stopCreatorBilling(h.admin, CREATOR);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain("could not be attributed");
  });

  it("without any Premium rows, no Paystack call is needed", async () => {
    const h = harness();
    vi.stubEnv("PAYSTACK_SECRET_KEY", undefined);
    const calls = stubPaystack();
    await expect(stopCreatorBilling(h.admin, CREATOR)).resolves.toEqual({
      ok: true,
      subscriptions: 0,
    });
    expect(calls).toHaveLength(0);
  });
});
