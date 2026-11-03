// Creator account deletion: the blocker (the local mirror and SokoSauti's booking list)
// refuses without changing anything; the order is blocker, Paystack (each subscription
// stopped and confirmed), one database call, the auth user, then SokoSauti's directory; a
// failure after the Paystack stop says so; an unconfirmed stop deletes nothing.
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sokosauti = vi.hoisted(() => ({
  listBookingsForUser: vi.fn(),
  pushToDirectory: vi.fn(),
}));

vi.mock("@/lib/collab.server", () => ({ listBookingsForUser: sokosauti.listBookingsForUser }));
vi.mock("@/lib/directory.server", () => ({ pushToDirectory: sokosauti.pushToDirectory }));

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

const NOTHING_CHANGED = {
  subscriptionCancelled: false,
  subscriptionMayHaveStopped: false,
  dataDeleted: false,
  accountDeleted: false,
};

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
  sokosauti.listBookingsForUser.mockReset().mockImplementation(async () => {
    order.push("relay");
    return { ok: true, bookings: [] };
  });
  sokosauti.pushToDirectory.mockReset().mockImplementation(async (_id: string, event: string) => {
    order.push(`directory:${event}`);
    return true;
  });
  return { db, order, deleteUser, admin };
}

function premium(over: Record<string, unknown>) {
  return {
    user_id: CREATOR,
    environment: "live",
    plan: "premium",
    status: "active",
    auto_renew: true,
    pending_plan: null,
    paystack_customer_code: "CUS_A",
    paystack_subscription_code: "SUB_A",
    paystack_email_token: "tok_a",
    paystack_plan_code: "PLN_creators",
    ...over,
  };
}

const CREATORS_PLAN = {
  plan: "premium",
  billing: "monthly",
  currency: "KES",
  plan_code: "PLN_creators",
  amount_minor: 60000,
};

/** The customer sweep: CUS_A is customer 123, holding `subs`. */
function customer(subs: unknown[] = []): PaystackRoute[] {
  return [
    on("GET", "/customer/CUS_A", () => ok({ id: 123 })),
    on("GET", "/subscription?customer=123&perPage=50", () => ok(subs)),
  ];
}

/** SUB_A as the sweep sees it after its own disable. */
const SUB_A_STOPPED = {
  subscription_code: "SUB_A",
  status: "non-renewing",
  email_token: "tok_a",
  plan: { plan_code: "PLN_creators" },
};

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
  vi.restoreAllMocks();
  vi.useRealTimers();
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

describe("a suspended account", () => {
  it("can't be deleted from the app: its evidence is held for the safety report", async () => {
    const h = harness();
    h.db.seed("account_suspensions", { user_id: CREATOR, report_id: "r1" });
    const calls = stubPaystack();

    const err = await rejectionOf(deleteCreatorAccount(h.admin, CREATOR));

    expect(err.status).toBe(409);
    expect(err.outcome).toEqual(NOTHING_CHANGED);
    expect(err.message).toMatch(/suspended/);
    expect(err.message).toContain(SUPPORT_EMAIL);
    expect(calls).toHaveLength(0);
    expect(h.order).toEqual([]);
    expect(h.deleteUser).not.toHaveBeenCalled();
    expect(h.db.rpcCalls).toEqual([]);
  });

  it("refuses with 503, changing nothing, when the suspension can't be checked", async () => {
    const h = harness();
    const from = h.admin.from.bind(h.admin);
    (h.admin as unknown as { from: unknown }).from = (table: string) =>
      table === "account_suspensions"
        ? { select: () => ({ in: async () => ({ data: null, error: { message: "timeout" } }) }) }
        : from(table);

    const err = await rejectionOf(deleteCreatorAccount(h.admin, CREATOR));

    expect(err.status).toBe(503);
    expect(err.outcome).toEqual(NOTHING_CHANGED);
    expect(h.order).toEqual([]);
  });

  it("doesn't stop an account that isn't suspended", async () => {
    const h = harness();
    h.db.seed("account_suspensions", { user_id: OTHER, report_id: "r1" });
    stubPaystack();
    await deleteCreatorAccount(h.admin, CREATOR);
    expect(h.order).toContain("delete");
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
    expect(err.outcome).toEqual(NOTHING_CHANGED);
    expect(err.message).toContain("1 collaboration payment is still held or being released");
    expect(err.message).toContain("Nothing has been changed");
    expect(err.message).toContain(SUPPORT_EMAIL);
    expect(calls).toHaveLength(0);
    expect(h.order).toEqual(["blocker"]);
    expect(h.deleteUser).not.toHaveBeenCalled();
    expect(h.db.writes).toEqual([]);
    expect(h.db.rpcCalls.map((c) => c.name)).toEqual(["creator_deletion_blocker"]);
    expect(h.db.tables.premium_subscriptions).toEqual([premium({})]);
    expect(sokosauti.pushToDirectory).not.toHaveBeenCalled();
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

describe("SokoSauti's own bookings also block (the local mirror can miss a push)", () => {
  /** A refusal from the relay that changed nothing at all. */
  async function refusedByRelay(bookings: unknown[]): Promise<AccountDeletionError> {
    const h = harness();
    h.db.seed("premium_subscriptions", premium({}));
    sokosauti.listBookingsForUser.mockImplementation(async () => ({ ok: true, bookings }));
    const calls = stubPaystack();

    const err = await rejectionOf(deleteCreatorAccount(h.admin, CREATOR));

    expect(err.outcome).toEqual(NOTHING_CHANGED);
    expect(calls).toHaveLength(0);
    expect(h.db.writes).toEqual([]);
    expect(h.db.rpcCalls.map((c) => c.name)).toEqual(["creator_deletion_blocker"]);
    expect(h.deleteUser).not.toHaveBeenCalled();
    expect(sokosauti.pushToDirectory).not.toHaveBeenCalled();
    expect(sokosauti.listBookingsForUser).toHaveBeenCalledWith(CREATOR);
    return err;
  }

  it("refuses with 409 for a funded booking the local mirror does not have", async () => {
    const err = await refusedByRelay([
      { id: "b1", status: "in_progress", escrow_status: "funded", escrow_funded: true },
    ]);
    expect(err.status).toBe(409);
    expect(err.message).toContain("1 collaboration payment is still held or being released");
    expect(err.message).toContain("Nothing has been changed");
  });

  it("refuses for a release in progress", async () => {
    const err = await refusedByRelay([
      { id: "b1", status: "in_progress", escrow_status: "release_pending", escrow_funded: true },
      { id: "b2", status: "in_progress", escrow_status: "funded", escrow_funded: true },
    ]);
    expect(err.status).toBe(409);
    expect(err.message).toContain("2 collaboration payments are still held or being released");
  });

  it("refuses for funding evidence without a status, and for a nested escrow", async () => {
    expect((await refusedByRelay([{ id: "b1", escrow_funded: true }])).status).toBe(409);
    expect((await refusedByRelay([{ id: "b1", escrow: { status: "funded" } }])).status).toBe(409);
  });

  it("refuses for a payout still on its way when the booking carries one", async () => {
    const err = await refusedByRelay([
      { id: "b1", status: "completed", escrow_status: "released", payout_status: "processing" },
    ]);
    expect(err.status).toBe(409);
    expect(err.message).toContain("1 payout is still pending");
  });

  it("does not refuse for settled, refunded, unfunded or declined bookings", async () => {
    const h = harness();
    sokosauti.listBookingsForUser.mockImplementation(async () => ({
      ok: true,
      bookings: [
        { id: "b1", status: "completed", escrow_status: "released", escrow_funded: true },
        { id: "b2", status: "cancelled", escrow_status: "refunded", escrow_funded: false },
        { id: "b3", status: "pending", escrow_status: "not_funded", escrow_funded: false },
        { id: "b4", status: "declined", escrow_status: "not_funded" },
        {
          id: "b5",
          status: "completed",
          escrow_status: "released",
          escrow_funded: true,
          payout_status: "paid",
        },
      ],
    }));
    await deleteCreatorAccount(h.admin, CREATOR);
    expect(h.deleteUser).toHaveBeenCalledWith(CREATOR);
  });

  it("answers 503 and changes nothing when SokoSauti cannot be reached", async () => {
    const h = harness();
    h.db.seed("premium_subscriptions", premium({}));
    sokosauti.listBookingsForUser.mockImplementation(async () => {
      throw new Error("Relay bookings.list failed: HTTP 502");
    });
    const calls = stubPaystack();

    const err = await rejectionOf(deleteCreatorAccount(h.admin, CREATOR));

    expect(err.status).toBe(503);
    expect(err.outcome).toEqual(NOTHING_CHANGED);
    expect(err.message).toContain("couldn't check your account");
    expect(err.message).toContain("nothing was deleted");
    expect(calls).toHaveLength(0);
    expect(h.db.rpcCalls.map((c) => c.name)).toEqual(["creator_deletion_blocker"]);
    expect(h.deleteUser).not.toHaveBeenCalled();
  });

  it("answers 503 for an answer it cannot read", async () => {
    for (const answer of [{ ok: true }, null, { ok: true, bookings: ["b1"] }]) {
      const h = harness();
      sokosauti.listBookingsForUser.mockImplementation(async () => answer);
      const err = await rejectionOf(deleteCreatorAccount(h.admin, CREATOR));
      expect(err.status).toBe(503);
      expect(h.deleteUser).not.toHaveBeenCalled();
    }
  });

  it("a creator SokoSauti never listed has no bookings there, so deletion goes on", async () => {
    const h = harness();
    sokosauti.listBookingsForUser.mockImplementation(async () => {
      throw new Error("Relay bookings.list failed: creator_not_synced");
    });
    await deleteCreatorAccount(h.admin, CREATOR);
    expect(h.deleteUser).toHaveBeenCalledWith(CREATOR);
  });

  it("does not believe creator_not_synced for a creator this app listed there (503)", async () => {
    const h = harness();
    h.db.seed(
      "directory_sync_log",
      { creator_id: CREATOR, event: "upserted", status_code: 200, sent_at: "2026-10-01T00:00:00Z" },
      { creator_id: CREATOR, event: "upserted", status_code: 500, sent_at: "2026-10-02T00:00:00Z" },
      { creator_id: OTHER, event: "deleted", status_code: 200, sent_at: "2026-10-03T00:00:00Z" },
    );
    sokosauti.listBookingsForUser.mockImplementation(async () => {
      throw new Error("Relay bookings.list failed: creator_not_synced");
    });
    const err = await rejectionOf(deleteCreatorAccount(h.admin, CREATOR));
    expect(err.status).toBe(503);
    expect(err.outcome).toEqual(NOTHING_CHANGED);
    expect(h.deleteUser).not.toHaveBeenCalled();
  });

  it("believes creator_not_synced once the listing was deleted there", async () => {
    const h = harness();
    h.db.seed(
      "directory_sync_log",
      { creator_id: CREATOR, event: "upserted", status_code: 200, sent_at: "2026-10-01T00:00:00Z" },
      { creator_id: CREATOR, event: "deleted", status_code: 200, sent_at: "2026-10-02T00:00:00Z" },
    );
    sokosauti.listBookingsForUser.mockImplementation(async () => {
      throw new Error("Relay bookings.list failed: creator_not_synced");
    });
    await deleteCreatorAccount(h.admin, CREATOR);
    expect(h.deleteUser).toHaveBeenCalledWith(CREATOR);
  });
});

describe("route order on success", () => {
  it("runs blocker, relay, Paystack stop and confirm, the sweep, the data delete, the auth user, then the directory", async () => {
    const h = harness();
    h.db.seed("premium_subscriptions", premium({}));
    stubPaystack(
      ...[
        on("POST", "/subscription/disable", () => ok({}, "Subscription disabled")),
        on("GET", "/subscription/SUB_A", () =>
          ok({ status: "non-renewing", email_token: "tok_a" }),
        ),
        ...customer([SUB_A_STOPPED]),
      ].map((route) => trace(h.order, route)),
    );

    await deleteCreatorAccount(h.admin, CREATOR);

    expect(h.order).toEqual([
      "blocker",
      "relay",
      "paystack:POST /subscription/disable",
      "paystack:GET /subscription/SUB_A",
      "paystack:GET /customer/CUS_A",
      "paystack:GET /subscription",
      "delete",
      "auth",
      "directory:deleted",
    ]);
    expect(h.deleteUser).toHaveBeenCalledWith(CREATOR);
    expect(sokosauti.pushToDirectory).toHaveBeenCalledTimes(1);
    // The push comes after the account's rows are gone: its log rows carry no creator_id.
    expect(sokosauti.pushToDirectory).toHaveBeenCalledWith(CREATOR, "deleted", {
      logCreatorId: false,
    });
  });

  it("with no Premium rows makes no Paystack call and still deletes", async () => {
    const h = harness();
    const calls = stubPaystack();
    await deleteCreatorAccount(h.admin, CREATOR);
    expect(calls).toHaveLength(0);
    expect(h.order).toEqual(["blocker", "relay", "delete", "auth", "directory:deleted"]);
  });
});

describe("SokoSauti's directory is told, best effort", () => {
  it("a failed push is logged and the deletion still succeeds", async () => {
    const h = harness();
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    sokosauti.pushToDirectory.mockImplementation(async () => false);

    await deleteCreatorAccount(h.admin, CREATOR);

    expect(h.deleteUser).toHaveBeenCalledWith(CREATOR);
    expect(logged).toHaveBeenCalledWith(
      "[account deletion] SokoSauti directory not confirmed",
      expect.objectContaining({ userId: CREATOR, result: "failed" }),
    );
  });

  it("a push that throws is logged and the deletion still succeeds", async () => {
    const h = harness();
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    sokosauti.pushToDirectory.mockImplementation(async () => {
      throw new Error("boom");
    });
    await deleteCreatorAccount(h.admin, CREATOR);
    expect(h.deleteUser).toHaveBeenCalledWith(CREATOR);
    expect(logged).toHaveBeenCalled();
  });

  it("a push still retrying does not hold the answer past the wait", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const h = harness();
    vi.spyOn(console, "error").mockImplementation(() => {});
    sokosauti.pushToDirectory.mockImplementation(() => new Promise<boolean>(() => {}));

    const done = deleteCreatorAccount(h.admin, CREATOR);
    await vi.advanceTimersByTimeAsync(5000);
    await expect(done).resolves.toBeUndefined();
    expect(h.deleteUser).toHaveBeenCalledWith(CREATOR);
  });

  it("is not told when the data delete fails", async () => {
    const h = harness();
    h.db.rpcs["delete_creator_account_data"] = () => ({ data: null, error: { message: "boom" } });
    await rejectionOf(deleteCreatorAccount(h.admin, CREATOR));
    expect(sokosauti.pushToDirectory).not.toHaveBeenCalled();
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
      ...customer([SUB_A_STOPPED]),
    );

    const err = await rejectionOf(deleteCreatorAccount(h.admin, CREATOR));

    expect(err.status).toBe(500);
    expect(err.outcome).toEqual({ ...NOTHING_CHANGED, subscriptionCancelled: true });
    expect(err.message).toContain("Your Premium subscription was cancelled");
    expect(err.message).toContain("your account was not deleted");
    expect(err.message).toContain(SUPPORT_EMAIL);
    expect(h.deleteUser).not.toHaveBeenCalled();
  });

  it("when the auth user cannot be deleted after the data is gone, says the data was deleted and a retry finishes", async () => {
    const h = harness();
    h.db.seed("premium_subscriptions", premium({}));
    h.deleteUser.mockImplementationOnce(async () => {
      h.order.push("auth");
      return { error: { message: "auth down" } };
    });
    stubPaystack(
      on("POST", "/subscription/disable", () => ok({})),
      on("GET", "/subscription/SUB_A", () => ok({ status: "non-renewing", email_token: "tok_a" })),
      ...customer([SUB_A_STOPPED]),
    );

    const err = await rejectionOf(deleteCreatorAccount(h.admin, CREATOR));

    expect(err.status).toBe(500);
    expect(err.outcome).toEqual({
      ...NOTHING_CHANGED,
      subscriptionCancelled: true,
      dataDeleted: true,
    });
    expect(err.message).toContain("Your Premium subscription was cancelled");
    expect(err.message).toContain("your creator data was deleted");
    expect(err.message).toContain("Delete your account again to finish");
    expect(err.message).not.toContain("your account was not deleted");
    expect(err.message).toContain(SUPPORT_EMAIL);
    // The data is gone either way, so the listing goes too.
    expect(h.order).toEqual(["blocker", "relay", "delete", "auth", "directory:deleted"]);

    // Trying again finishes: nothing left to stop, the data call runs on an empty account.
    h.db.tables.premium_subscriptions = [];
    await deleteCreatorAccount(h.admin, CREATOR);
    expect(h.deleteUser).toHaveBeenCalledTimes(2);
  });

  it("the auth failure without a subscription says only that the data was deleted", async () => {
    const h = harness();
    h.deleteUser.mockImplementationOnce(async () => ({ error: { message: "auth down" } }));
    const err = await rejectionOf(deleteCreatorAccount(h.admin, CREATOR));
    expect(err.outcome).toEqual({ ...NOTHING_CHANGED, dataDeleted: true });
    expect(err.message).toMatch(/^Your creator data was deleted/);
    expect(err.message).not.toContain("cancelled");
  });

  it("reports no cancellation when there was no subscription to stop", async () => {
    const h = harness();
    h.db.rpcs["delete_creator_account_data"] = () => ({ data: null, error: { message: "boom" } });
    const err = await rejectionOf(deleteCreatorAccount(h.admin, CREATOR));
    expect(err.outcome).toEqual(NOTHING_CHANGED);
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
      ...customer([SUB_A_STOPPED]),
    );

    const err = await rejectionOf(deleteCreatorAccount(h.admin, CREATOR));

    expect(err.status).toBe(409);
    expect(err.outcome).toEqual({ ...NOTHING_CHANGED, subscriptionCancelled: true });
    expect(h.deleteUser).not.toHaveBeenCalled();
    expect(sokosauti.pushToDirectory).not.toHaveBeenCalled();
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
    expect(err.outcome).toEqual(NOTHING_CHANGED);
    expect(err.message).toContain("nothing was removed");
    expect(h.db.rpcCalls.map((c) => c.name)).toEqual(["creator_deletion_blocker"]);
    expect(h.deleteUser).not.toHaveBeenCalled();
  });

  it("when Paystack accepted the cancel but its status cannot be read: 503, and says it may already have stopped", async () => {
    const h = harness();
    h.db.seed("premium_subscriptions", premium({}));
    const fetchStub = vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
      if (init?.method === "POST")
        return new Response(JSON.stringify({ status: true, message: "ok" }), { status: 200 });
      throw new TypeError("fetch failed");
    });
    vi.stubGlobal("fetch", fetchStub);

    const err = await rejectionOf(deleteCreatorAccount(h.admin, CREATOR));

    expect(err.status).toBe(503);
    expect(err.outcome).toEqual({ ...NOTHING_CHANGED, subscriptionMayHaveStopped: true });
    // D1 default (user-safe errors C38): the supplier is not named to explain the wait.
    expect(err.message).toContain("Your Premium cancellation was accepted");
    expect(err.message).not.toContain("Paystack");
    expect(err.message).toContain("may already have stopped");
    expect(err.message).toContain("Your account was not deleted and no data was removed");
    expect(err.message).not.toContain("nothing was removed");
    expect(h.deleteUser).not.toHaveBeenCalled();
    expect(h.db.rpcCalls.map((c) => c.name)).toEqual(["creator_deletion_blocker"]);
  });

  it("a refused cancel whose status cannot be read is not called a possible cancellation", async () => {
    const h = harness();
    h.db.seed("premium_subscriptions", premium({}));
    const fetchStub = vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
      if (init?.method === "POST")
        return new Response(JSON.stringify({ status: false, message: "Could not disable" }), {
          status: 400,
        });
      throw new TypeError("fetch failed");
    });
    vi.stubGlobal("fetch", fetchStub);

    const err = await rejectionOf(deleteCreatorAccount(h.admin, CREATOR));

    expect(err.outcome).toEqual(NOTHING_CHANGED);
    expect(err.message).toContain("nothing was removed");
  });

  it("a stop that fails part way reports the confirmed cancellation in the outcome", async () => {
    const h = harness();
    h.db.seed("premium_subscriptions", premium({}));
    h.db.seed("paystack_plans", CREATORS_PLAN);
    stubPaystack(
      on("POST", "/subscription/disable", () => ok({})),
      on("GET", "/subscription/SUB_A", () => ok({ status: "non-renewing", email_token: "tok_a" })),
      ...customer([
        SUB_A_STOPPED,
        {
          subscription_code: "SUB_OLD",
          status: "active",
          email_token: "tok_old",
          plan: { plan_code: "PLN_creators" },
        },
      ]),
      on("GET", "/subscription/SUB_OLD", () => ({
        status: 500,
        json: { status: false, message: "Server error" },
      })),
    );

    const err = await rejectionOf(deleteCreatorAccount(h.admin, CREATOR));

    expect(err.status).toBe(503);
    expect(err.outcome).toEqual({
      ...NOTHING_CHANGED,
      subscriptionCancelled: true,
      subscriptionMayHaveStopped: true,
    });
    // The confirmed cancellation is told plainly (product rule 2), not as a possibility.
    expect(err.message).toMatch(/^Your Premium subscription was cancelled, but /);
    expect(err.message).toContain("so your account was not deleted and no data was removed.");
    expect(err.message).toContain(SUPPORT_EMAIL);
    expect(err.message).not.toContain("may already have stopped");
    expect(h.deleteUser).not.toHaveBeenCalled();
  });

  it("a sweep that throws after a confirmed stop keeps the cancellation in the outcome and the message", async () => {
    const h = harness();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    // The lost-code case the sweep exists for: auto-renew on, no saved subscription code.
    h.db.seed(
      "premium_subscriptions",
      premium({ paystack_subscription_code: null, paystack_email_token: null }),
    );
    h.db.seed("paystack_plans", CREATORS_PLAN);
    const calls = stubPaystack(
      ...customer([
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
      on("POST", "/subscription/disable", () => ok({})),
      on("GET", "/subscription/SUB_C", () => ok({ status: "non-renewing", email_token: "tok_c" })),
      // The SokoSauti plan is not cached, and Paystack's plan lookup fails: it throws.
      on("GET", "/plan/PLN_sokosauti", () => ({
        status: 503,
        json: { status: false, message: "Service unavailable" },
      })),
    );

    const err = await rejectionOf(deleteCreatorAccount(h.admin, CREATOR));

    expect(calls.map((c) => `${c.method} ${c.path}`)).toContain("GET /plan/PLN_sokosauti");
    expect(calls.filter((c) => c.method === "POST").map((c) => c.body?.code)).toEqual(["SUB_C"]);
    expect(err.status).toBe(503);
    expect(err.outcome).toEqual({ ...NOTHING_CHANGED, subscriptionCancelled: true });
    expect(err.message).toMatch(/^Your Premium subscription was cancelled, but /);
    expect(h.order).not.toContain("delete");
    expect(h.deleteUser).not.toHaveBeenCalled();

    const stop = await stopCreatorBilling(h.admin, CREATOR);
    expect(stop).toMatchObject({ ok: false, subscriptions: 1, mayHaveStopped: false });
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
    expect(err.outcome).toEqual(NOTHING_CHANGED);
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
      ...customer([]),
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
    h.db.seed("paystack_plans", CREATORS_PLAN);
    const calls = stubPaystack(
      ...customer([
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
      ...customer([
        { subscription_code: "SUB_X", status: "active", email_token: "tok_x", plan: null },
      ]),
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

describe("every subscription Paystack may still charge is found", () => {
  const live = (code: string) => ({
    subscription_code: code,
    status: "active",
    email_token: `tok_${code}`,
    plan: { plan_code: "PLN_creators" },
  });

  it("a scheduled Premium with no saved code (auto-renew off) is found on the customer and stopped", async () => {
    const h = harness();
    h.db.seed(
      "premium_subscriptions",
      premium({
        paystack_subscription_code: null,
        paystack_email_token: null,
        auto_renew: false,
        pending_plan: "premium",
      }),
    );
    h.db.seed("paystack_plans", CREATORS_PLAN);
    const calls = stubPaystack(
      ...customer([live("SUB_P")]),
      on("POST", "/subscription/disable", () => ok({})),
      on("GET", "/subscription/SUB_P", () => ok({ status: "non-renewing" })),
    );

    await expect(stopCreatorBilling(h.admin, CREATOR)).resolves.toEqual({
      ok: true,
      subscriptions: 1,
    });
    expect(calls.filter((c) => c.method === "POST").map((c) => c.body?.code)).toEqual(["SUB_P"]);
  });

  it("a scheduled Premium with neither code is refused (503), not skipped", async () => {
    const h = harness();
    h.db.seed(
      "premium_subscriptions",
      premium({
        paystack_subscription_code: null,
        paystack_email_token: null,
        paystack_customer_code: null,
        auto_renew: false,
        pending_plan: "premium",
      }),
    );
    const calls = stubPaystack();
    const err = await rejectionOf(deleteCreatorAccount(h.admin, CREATOR));
    expect(err.status).toBe(503);
    expect(err.outcome).toEqual(NOTHING_CHANGED);
    expect(calls).toHaveLength(0);
    expect(h.deleteUser).not.toHaveBeenCalled();
  });

  it("a row with a code also stops an older creators subscription left live on the customer", async () => {
    const h = harness();
    h.db.seed("premium_subscriptions", premium({}));
    h.db.seed("paystack_plans", CREATORS_PLAN);
    const calls = stubPaystack(
      on("POST", "/subscription/disable", () => ok({})),
      on("GET", "/subscription/SUB_A", () => ok({ status: "non-renewing", email_token: "tok_a" })),
      on("GET", "/subscription/SUB_OLD", () => ok({ status: "cancelled" })),
      ...customer([SUB_A_STOPPED, live("SUB_OLD")]),
    );

    await expect(stopCreatorBilling(h.admin, CREATOR)).resolves.toEqual({
      ok: true,
      subscriptions: 2,
    });
    expect(calls.filter((c) => c.method === "POST").map((c) => c.body?.code)).toEqual([
      "SUB_A",
      "SUB_OLD",
    ]);
  });

  it("a row with a code on a customer shared with another account is refused before anything is stopped", async () => {
    const h = harness();
    h.db.seed(
      "premium_subscriptions",
      premium({}),
      premium({ user_id: OTHER, paystack_subscription_code: "SUB_B" }),
    );
    const calls = stubPaystack();

    const err = await rejectionOf(deleteCreatorAccount(h.admin, CREATOR));

    expect(err.status).toBe(503);
    expect(err.outcome).toEqual(NOTHING_CHANGED);
    expect(err.message).toContain("nothing was removed");
    expect(calls).toHaveLength(0);
    expect(h.deleteUser).not.toHaveBeenCalled();
  });

  it("a Free row that Paystack is not expected to charge makes no Paystack call", async () => {
    const h = harness();
    h.db.seed(
      "premium_subscriptions",
      premium({
        plan: "free",
        paystack_subscription_code: null,
        paystack_email_token: null,
        auto_renew: false,
      }),
    );
    const calls = stubPaystack();
    await deleteCreatorAccount(h.admin, CREATOR);
    expect(calls).toHaveLength(0);
    expect(h.deleteUser).toHaveBeenCalledWith(CREATOR);
  });
});

describe("only the live row goes to Paystack", () => {
  it("a test-mode row, with or without a token, is neither sent to Paystack nor counted", async () => {
    for (const token of ["tok_t", null]) {
      const h = harness();
      h.db.seed(
        "premium_subscriptions",
        premium({
          environment: "test",
          paystack_subscription_code: "SUB_T",
          paystack_email_token: token,
          paystack_customer_code: "CUS_T",
        }),
      );
      const calls = stubPaystack();

      await expect(stopCreatorBilling(h.admin, CREATOR)).resolves.toEqual({
        ok: true,
        subscriptions: 0,
      });
      await deleteCreatorAccount(h.admin, CREATOR);
      expect(calls).toHaveLength(0);
      expect(h.deleteUser).toHaveBeenCalledWith(CREATOR);
    }
  });
});
