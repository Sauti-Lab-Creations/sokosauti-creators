// Booked posts after they are posted (src/lib/booked-posts.server.ts, AD-SPEC phase 1b): the
// creator's delete is never refused (O3: before approval the delivery is withdrawn and the slot
// reopens; after it the post goes and the brand can still save and run the version it approved,
// licence v2), the withdraw outbox, the
// file release, the booking's state from pushes and from the Collabs reconcile, moderation
// removals, and the read paths' labels. Before migration 0021 every one of them does nothing and
// breaks nothing.
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The suspended accounts (account_suspensions): `suspended` lists them, "fails" is a lookup error.
const susp = vi.hoisted(() => ({ suspended: new Set<string>() as Set<string> | "fails" }));
vi.mock("@/lib/reports.server", () => ({
  suspendedIds: async () => new Set<string>(),
  suspendedIdsStrict: async (_admin: unknown, ids: string[]) => {
    if (susp.suspended === "fails") throw new Error("account_suspensions down");
    const listed = susp.suspended;
    return new Set(ids.filter((id) => listed.has(id)));
  },
}));

import {
  ACCOUNT_SUSPENDED,
  DELETE_RETRY,
  applyBookingEvent,
  deleteOwnPost,
  labelsFor,
  markRemovedByModeration,
  noRelease,
  ownerBookings,
  RELEASE_BATCH,
  reconcileBookedPosts,
  refreshOwnerBooking,
  releaseBookedFiles,
  releaseResultOf,
  runWithdrawOutbox,
  type Withdraw,
} from "../../src/lib/booked-posts.server";

type Row = Record<string, unknown>;

const ME = "11111111-1111-4111-8111-111111111111";
const POST = "44444444-4444-4444-8444-444444444444";
const BOOKING = "66666666-7777-4888-8999-000000000000";

/** An in-memory PostgREST: the tables named exist, any other answers PGRST205 (0021 not applied). */
function fakeDb(tables: Record<string, Row[]>) {
  const calls: Array<{ table: string; op: string; values?: Row }> = [];
  const rpcs: Array<{ fn: string; args: Row }> = [];
  let rpcAnswer: (fn: string, args: Row) => { data: unknown; error: unknown } = (fn) => ({
    data: null,
    error: { code: "PGRST202", message: `Could not find the function public.${fn}` },
  });
  function from(table: string) {
    let op = "select";
    let values: Row = {};
    const filters: Array<(r: Row) => boolean> = [];
    let limitN: number | null = null;
    const exec = () => {
      if (!(table in tables)) {
        return {
          data: null,
          error: { code: "PGRST205", message: `Could not find the table 'public.${table}'` },
        };
      }
      const rows = tables[table]!.filter((r) => filters.every((f) => f(r)));
      calls.push({ table, op, ...(op === "update" ? { values } : {}) });
      if (op === "update") {
        for (const r of rows) Object.assign(r, values);
        return { data: null, error: null };
      }
      if (op === "delete") {
        tables[table] = tables[table]!.filter((r) => !rows.includes(r));
        return { data: null, error: null };
      }
      return {
        data: (limitN == null ? rows : rows.slice(0, limitN)).map((r) => ({ ...r })),
        error: null,
      };
    };
    const b: Record<string, unknown> = {
      select: () => b,
      update: (v: Row) => {
        op = "update";
        values = v;
        return b;
      },
      delete: () => {
        op = "delete";
        return b;
      },
      eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), b),
      in: (c: string, v: unknown[]) => (filters.push((r) => v.includes(r[c])), b),
      is: (c: string, v: unknown) => (filters.push((r) => (r[c] ?? null) === v), b),
      not: (c: string, _op: string, v: unknown) => (filters.push((r) => (r[c] ?? null) !== v), b),
      lt: (c: string, v: number) => (filters.push((r) => Number(r[c]) < v), b),
      // Only `col.lt.value` terms, numbers or times; a missing value never matches (as in SQL).
      or: (expr: string) => (
        filters.push((r) =>
          expr.split(",").some((term) => {
            const [c, op, ...rest] = term.split(".");
            const v = rest.join(".");
            if (op !== "lt" || r[c!] == null) return false;
            const at = Date.parse(v);
            return Number.isNaN(at) || /^\d+$/.test(v)
              ? Number(r[c!]) < Number(v)
              : Date.parse(String(r[c!])) < at;
          }),
        ),
        b
      ),
      order: () => b,
      limit: (n: number) => ((limitN = n), b),
      maybeSingle: async () => {
        const res = exec();
        return {
          data: Array.isArray(res.data) ? (res.data[0] ?? null) : res.data,
          error: res.error,
        };
      },
      then: (ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) =>
        Promise.resolve(exec()).then(ok, bad),
    };
    return b;
  }
  const client = {
    from,
    rpc: async (fn: string, args: Row) => {
      rpcs.push({ fn, args });
      return rpcAnswer(fn, args);
    },
  } as unknown as SupabaseClient;
  return {
    client,
    tables,
    calls,
    rpcs,
    answerRpc: (f: typeof rpcAnswer) => {
      rpcAnswer = f;
    },
  };
}

const row = (over: Row = {}): Row => ({
  post_id: POST,
  creator_id: ME,
  booking_id: BOOKING,
  campaign_code: "SS-66666666",
  brand_name: "Kilimo Fresh Ltd",
  brand_user_id: "brand-1",
  brand_username: "kilimofresh",
  brand_logo_url: null,
  content_type: "reel",
  ends_at: null,
  booking_state: "open",
  paid_at: null,
  delivery_status: "delivered",
  deliverable_id: "dlv-1",
  delivered_at: "2026-10-30T08:00:00Z",
  attempts: 1,
  last_error: null,
  review_status: "pending_review",
  reviewed_at: null,
  verified_at: "2026-10-30T07:59:00Z",
  removed_at: null,
  removed_reason: null,
  notice_sent_at: null,
  notice_attempts: 0,
  ...over,
});

beforeEach(() => {
  susp.suspended = new Set();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("deleteOwnPost: never refused (O3)", () => {
  /** The creator's own client deletes posts too (a post that isn't booked). */
  function setup(bookings: Row[] | null) {
    const db = fakeDb({
      posts: [{ id: POST, creator_id: ME }],
      ...(bookings ? { post_bookings: bookings } : {}),
    });
    const own = fakeDb({ posts: db.tables.posts! });
    return { db, own };
  }
  const withdrawing = (answer: Awaited<ReturnType<Withdraw>>) =>
    vi.fn<Withdraw>(async () => answer);

  it("before approval: the reason is recorded, the server deletes it, SokoSauti withdraws it and the slot reopens", async () => {
    const { db, own } = setup([row()]);
    const withdraw = withdrawing({ status: "ok", deliverableStatus: "withdrawn" });
    await expect(deleteOwnPost(own.client, db.client, ME, POST, withdraw)).resolves.toEqual({
      booked: true,
      outcome: "withdrawn",
      brand: { username: "kilimofresh", name: "Kilimo Fresh Ltd", handle: null },
      bookingState: "open",
      endsAt: null,
      sentBack: false,
    });
    expect(withdraw).toHaveBeenCalledWith(ME, POST, "creator", false);
    expect(db.tables.posts).toEqual([]);
    expect(db.tables.post_bookings![0]).toMatchObject({
      removed_reason: "creator",
      review_status: "withdrawn",
      delivery_status: "withdrawn",
    });
    expect(db.tables.post_bookings![0]!.notice_sent_at).toBeTruthy();
    // The reason is written before the delete (the trigger then stamps removed_at).
    const ops = db.calls
      .filter((c) => c.table === "post_bookings" || c.table === "posts")
      .map((c) => `${c.table}:${c.op}`);
    expect(ops.indexOf("post_bookings:update")).toBeLessThan(ops.indexOf("posts:delete"));
  });

  it("after approval: the post goes; the brand can still save and run the version it approved", async () => {
    const { db, own } = setup([row({ review_status: "approved" })]);
    const out = await deleteOwnPost(
      own.client,
      db.client,
      ME,
      POST,
      withdrawing({ status: "ok", deliverableStatus: "approved" }),
    );
    expect(out).toMatchObject({ booked: true, outcome: "kept" });
    expect(db.tables.posts).toEqual([]);
    expect(db.tables.post_bookings![0]).toMatchObject({
      review_status: "approved",
      delivery_status: "delivered",
    });
  });

  it("a post the brand sent back: withdrawn, and the toast knows its slot was already open (licence v2)", async () => {
    const { db, own } = setup([row({ review_status: "revision_requested" })]);
    await expect(
      deleteOwnPost(
        own.client,
        db.client,
        ME,
        POST,
        withdrawing({ status: "ok", deliverableStatus: "withdrawn" }),
      ),
    ).resolves.toMatchObject({ booked: true, outcome: "withdrawn", sentBack: true });
    expect(db.tables.post_bookings![0]).toMatchObject({
      review_status: "withdrawn",
      delivery_status: "withdrawn",
    });
  });

  it("SokoSauti holds no delivery of a post in review or sent back (not_found): recorded withdrawn, so its files go", async () => {
    // Licence v2: nothing of a version the brand didn't approve is kept. Before, the row stayed
    // pending_review or revision_requested, and release_booked_files held the files until 30 days
    // after the payout.
    for (const review of ["pending_review", "revision_requested"]) {
      const { db, own } = setup([row({ review_status: review })]);
      await expect(
        deleteOwnPost(own.client, db.client, ME, POST, withdrawing({ status: "not_found" })),
      ).resolves.toMatchObject({ booked: true, outcome: "none" });
      expect(db.tables.post_bookings![0]).toMatchObject({
        review_status: "withdrawn",
        delivery_status: "withdrawn",
      });
      expect(db.tables.post_bookings![0]!.notice_sent_at).toBeTruthy();
    }
    // An approved post SokoSauti doesn't list keeps its review (the brand may still save it), and a
    // post never sent stays as it was.
    for (const [review, delivery] of [
      ["approved", "delivered"],
      ["none", "unsent"],
    ]) {
      const { db, own } = setup([row({ review_status: review, delivery_status: delivery })]);
      await deleteOwnPost(own.client, db.client, ME, POST, withdrawing({ status: "not_found" }));
      expect(db.tables.post_bookings![0]).toMatchObject({
        review_status: review,
        delivery_status: delivery,
      });
    }
  });

  it("SokoSauti down: the post is deleted all the same, and the outbox sends the withdraw later", async () => {
    const { db, own } = setup([row()]);
    const out = await deleteOwnPost(
      own.client,
      db.client,
      ME,
      POST,
      vi.fn<Withdraw>(async () => {
        throw new Error("Relay deliverable.withdraw failed: HTTP 503");
      }),
    );
    expect(out).toMatchObject({ booked: true, outcome: "pending" });
    expect(db.tables.posts).toEqual([]);
    expect(db.tables.post_bookings![0]).toMatchObject({
      removed_reason: "creator",
      notice_sent_at: null,
    });
  });

  it("never sent, or a refunded booking: nothing to tell", async () => {
    let { db, own } = setup([
      row({ delivery_status: "unsent", deliverable_id: null, review_status: "none" }),
    ]);
    expect(
      await deleteOwnPost(own.client, db.client, ME, POST, withdrawing({ status: "not_found" })),
    ).toMatchObject({
      outcome: "none",
    });
    ({ db, own } = setup([row({ booking_state: "refunded" })]));
    expect(
      await deleteOwnPost(
        own.client,
        db.client,
        ME,
        POST,
        withdrawing({ status: "ok", deliverableStatus: "pending_review" }),
      ),
    ).toMatchObject({ outcome: "none" });
  });

  it("a post that isn't booked, or before 0021: deleted with the creator's own session, as before", async () => {
    for (const bookings of [[], null]) {
      const { db, own } = setup(bookings);
      const withdraw = vi.fn<Withdraw>();
      await expect(deleteOwnPost(own.client, db.client, ME, POST, withdraw)).resolves.toEqual({
        booked: false,
      });
      expect(withdraw).not.toHaveBeenCalled();
      expect(own.calls).toContainEqual({ table: "posts", op: "delete" });
      expect(db.calls).not.toContainEqual({ table: "posts", op: "delete" });
    }
  });

  it("a post with no row that names a brand (before 0021, or delivered and not bound yet): SokoSauti still withdraws it", async () => {
    for (const bookings of [[], null]) {
      const db = fakeDb({
        posts: [{ id: POST, creator_id: ME, collab_brand: "Kilimo Fresh Ltd" }],
        ...(bookings ? { post_bookings: bookings } : {}),
      });
      const own = fakeDb({ posts: db.tables.posts! });
      const withdraw = withdrawing({ status: "ok", deliverableStatus: "withdrawn" });
      await expect(deleteOwnPost(own.client, db.client, ME, POST, withdraw)).resolves.toEqual({
        booked: true,
        outcome: "withdrawn",
        brand: { username: null, name: "Kilimo Fresh Ltd", handle: null },
        bookingState: null,
        endsAt: null,
        sentBack: false,
      });
      expect(withdraw).toHaveBeenCalledWith(ME, POST, "creator", false);
      expect(own.calls).toContainEqual({ table: "posts", op: "delete" });
    }
    const approved = fakeDb({ posts: [{ id: POST, creator_id: ME, collab_brand: "Kilimo" }] });
    expect(
      await deleteOwnPost(
        fakeDb({ posts: approved.tables.posts! }).client,
        approved.client,
        ME,
        POST,
        withdrawing({ status: "ok", deliverableStatus: "approved" }),
      ),
    ).toMatchObject({ booked: true, outcome: "kept" });
  });

  it("a brand SokoSauti doesn't know it by (the creator's own Brand deal), or SokoSauti down: a plain delete", async () => {
    for (const withdraw of [
      withdrawing({ status: "not_found" }),
      vi.fn<Withdraw>(async () => {
        throw new Error("HTTP 503");
      }),
    ]) {
      const db = fakeDb({ posts: [{ id: POST, creator_id: ME, collab_brand: "Java House" }] });
      const own = fakeDb({ posts: db.tables.posts! });
      await expect(deleteOwnPost(own.client, db.client, ME, POST, withdraw)).resolves.toEqual({
        booked: false,
      });
      expect(own.tables.posts).toEqual([]);
    }
  });

  it("post_bookings can't be read: nothing is deleted, and the creator is asked to try again", async () => {
    const db = fakeDb({ posts: [{ id: POST, creator_id: ME }], post_bookings: [row()] });
    const failing = {
      ...db.client,
      from: (t: string) =>
        t === "post_bookings"
          ? {
              select: () => ({
                eq: () => ({
                  maybeSingle: async () => ({
                    data: null,
                    error: {
                      code: "57014",
                      message: "canceling statement due to statement timeout",
                    },
                  }),
                }),
              }),
            }
          : db.client.from(t),
    } as unknown as SupabaseClient;
    const own = fakeDb({ posts: db.tables.posts! });
    const withdraw = vi.fn<Withdraw>();
    await expect(deleteOwnPost(own.client, failing, ME, POST, withdraw)).rejects.toThrow(
      DELETE_RETRY,
    );
    expect(db.tables.posts).toHaveLength(1);
    expect(own.calls).not.toContainEqual({ table: "posts", op: "delete" });
    expect(withdraw).not.toHaveBeenCalled();
  });

  it("bound between the read and the delete (the guard refuses the creator's session): deleted the booked way", async () => {
    const db = fakeDb({ posts: [{ id: POST, creator_id: ME }], post_bookings: [] });
    const locked = {
      from: () => ({
        delete: () => ({
          eq: async () => {
            // A Collabs backfill bound it meanwhile.
            db.tables.post_bookings!.push(row());
            return { data: null, error: { code: "42501", message: "booked_post_locked" } };
          },
        }),
      }),
    } as unknown as SupabaseClient;
    const withdraw = withdrawing({ status: "ok", deliverableStatus: "withdrawn" });
    await expect(deleteOwnPost(locked, db.client, ME, POST, withdraw)).resolves.toMatchObject({
      booked: true,
      outcome: "withdrawn",
    });
    expect(db.tables.posts).toEqual([]);
    expect(db.tables.post_bookings![0]).toMatchObject({ removed_reason: "creator" });
  });

  it("a suspended account deletes nothing, a booked post included (create-v3 3.6, 0.3 item 2)", async () => {
    for (const bookings of [[row()], [], null]) {
      const { db, own } = setup(bookings);
      susp.suspended = new Set([ME]);
      const withdraw = withdrawing({ status: "ok", deliverableStatus: "withdrawn" });
      await expect(deleteOwnPost(own.client, db.client, ME, POST, withdraw)).rejects.toThrow(
        ACCOUNT_SUSPENDED,
      );
      // Refused before anything else: nothing read, marked, deleted or sent.
      expect(db.calls).toEqual([]);
      expect(own.calls).toEqual([]);
      expect(db.tables.posts).toHaveLength(1);
      expect(withdraw).not.toHaveBeenCalled();
    }
  });

  it("the suspension can't be checked: nothing is deleted, and the creator is asked to try again", async () => {
    const { db, own } = setup([row()]);
    susp.suspended = "fails";
    await expect(deleteOwnPost(own.client, db.client, ME, POST, vi.fn<Withdraw>())).rejects.toThrow(
      DELETE_RETRY,
    );
    expect(db.tables.posts).toHaveLength(1);
  });

  it("a post that is already gone (another device, a moderator) counts as done", async () => {
    const db = fakeDb({ posts: [], post_bookings: [] });
    const withdraw = vi.fn<Withdraw>();
    await expect(deleteOwnPost(db.client, db.client, ME, POST, withdraw)).resolves.toEqual({
      booked: false,
      gone: true,
    });
    expect(withdraw).not.toHaveBeenCalled();
    expect(db.calls.filter((c) => c.op !== "select")).toEqual([]);
  });

  it("another creator's post is refused", async () => {
    const db = fakeDb({
      posts: [{ id: POST, creator_id: "someone-else" }],
      post_bookings: [row()],
    });
    await expect(deleteOwnPost(db.client, db.client, ME, POST, vi.fn<Withdraw>())).rejects.toThrow(
      "Not authorized",
    );
    expect(db.tables.posts).toHaveLength(1);
  });
});

describe("the withdraw outbox", () => {
  it("withdraws every removed post SokoSauti hasn't confirmed, with its reason; a failure counts an attempt", async () => {
    const db = fakeDb({
      post_bookings: [
        row({ post_id: "p-creator", removed_at: "t", removed_reason: "creator" }),
        row({ post_id: "p-unknown", removed_at: "t", removed_reason: "unknown" }),
        row({ post_id: "p-mod", removed_at: "t", removed_reason: "moderation" }),
        row({ post_id: "p-child", removed_at: "t", removed_reason: "child_safety" }),
        row({ post_id: "p-down", removed_at: "t", removed_reason: "creator" }),
        row({ post_id: "p-done", removed_at: "t", removed_reason: "creator", notice_sent_at: "t" }),
        row({ post_id: "p-live" }),
        row({
          post_id: "p-tired",
          removed_at: "t",
          removed_reason: "creator",
          notice_attempts: 10,
          updated_at: new Date().toISOString(),
        }),
      ],
    });
    const withdraw = vi.fn<Withdraw>(async (_c, postId) => {
      if (postId === "p-down") throw new Error("HTTP 503");
      return postId === "p-unknown"
        ? { status: "not_found" }
        : { status: "ok", deliverableStatus: "withdrawn" };
    });
    await expect(runWithdrawOutbox(db.client, withdraw)).resolves.toEqual({ sent: 4, failed: 1 });
    expect(withdraw.mock.calls.map((c) => [c[1], c[2], c[3]])).toEqual([
      ["p-creator", "creator", false],
      ["p-unknown", "creator", false],
      ["p-mod", "moderation", false],
      ["p-child", "moderation", true],
      ["p-down", "creator", false],
    ]);
    const byId = new Map(db.tables.post_bookings!.map((r) => [r.post_id, r]));
    expect(byId.get("p-down")).toMatchObject({
      notice_sent_at: null,
      notice_attempts: 1,
      last_error: "HTTP 503",
    });
    expect(byId.get("p-unknown")!.notice_sent_at).toBeTruthy();
    // In review, and SokoSauti holds no delivery of it: withdrawn, so its files are released.
    expect(byId.get("p-unknown")).toMatchObject({
      review_status: "withdrawn",
      delivery_status: "withdrawn",
    });
    expect(byId.get("p-creator")).toMatchObject({ review_status: "withdrawn" });
  });

  it("after the quick tries a withdraw goes once an hour, with an alert, and is never given up", async () => {
    const db = fakeDb({
      post_bookings: [
        row({
          post_id: "p-child",
          removed_at: "t",
          removed_reason: "child_safety",
          notice_attempts: 10,
          updated_at: new Date(Date.now() - 3_600_000 - 1000).toISOString(),
        }),
      ],
    });
    const failing = vi.fn<Withdraw>(async () => {
      throw new Error("HTTP 401");
    });
    await expect(runWithdrawOutbox(db.client, failing)).resolves.toEqual({ sent: 0, failed: 1 });
    expect(failing).toHaveBeenCalledWith(ME, "p-child", "moderation", true);
    expect(vi.mocked(console.error).mock.calls[0]![0]).toMatch(/ALERT withdraw still not taken/);
    // Tried just now: not again within the hour.
    await expect(runWithdrawOutbox(db.client, failing)).resolves.toEqual({ sent: 0, failed: 0 });
    db.tables.post_bookings![0]!.updated_at = new Date(Date.now() - 3_600_000 - 1000).toISOString();
    await expect(
      runWithdrawOutbox(
        db.client,
        vi.fn<Withdraw>(async () => ({ status: "ok", deliverableStatus: "withdrawn" })),
      ),
    ).resolves.toEqual({ sent: 1, failed: 0 });
  });

  it("before 0021 there is nothing to send", async () => {
    const db = fakeDb({});
    await expect(runWithdrawOutbox(db.client, vi.fn<Withdraw>())).resolves.toEqual({
      sent: 0,
      failed: 0,
    });
    await expect(releaseBookedFiles(db.client)).resolves.toEqual(noRelease());
    expect(db.rpcs.map((r) => r.fn)).toEqual([
      "release_booked_files_detail",
      "release_booked_files",
    ]);
  });
});

describe("the release step (AD-SPEC 4.5; owner decision D7, migration 0026)", () => {
  const missing = (fn: string) => ({
    data: null,
    error: { code: "PGRST202", message: `Could not find the function public.${fn}(p_limit)` },
  });

  it("asks for 50 deliveries at a time and reports why it released and what it kept", async () => {
    const db = fakeDb({});
    db.answerRpc(() => ({
      data: {
        released: 3,
        settled: 1,
        licence_ended: 1,
        rights_ended: 1,
        held: 2,
        waiting: 4,
        backlog: 0,
      },
      error: null,
    }));
    await expect(releaseBookedFiles(db.client)).resolves.toEqual({
      released: 3,
      settled: 1,
      licenceEnded: 1,
      rightsEnded: 1,
      held: 2,
      waiting: 4,
      backlog: 0,
    });
    expect(db.rpcs).toEqual([
      { fn: "release_booked_files_detail", args: { p_limit: RELEASE_BATCH } },
    ]);
    expect(RELEASE_BATCH).toBe(50);
  });

  it("before 0026, runs 0021/0023's step and counts what it released as settled (approved files stay)", async () => {
    const db = fakeDb({});
    db.answerRpc((fn) => (fn === "release_booked_files" ? { data: 3, error: null } : missing(fn)));
    await expect(releaseBookedFiles(db.client)).resolves.toEqual({
      ...noRelease(),
      released: 3,
      settled: 3,
    });
    expect(db.rpcs).toEqual([
      { fn: "release_booked_files_detail", args: { p_limit: 50 } },
      { fn: "release_booked_files", args: { p_limit: 50 } },
    ]);
  });

  it("a failing release is an error for the caller to log, never the older step instead", async () => {
    for (const error of [
      { code: "57014", message: "canceling statement due to statement timeout" },
      // A helper the step calls is gone: the step itself is there, so this is a failure.
      { code: "42883", message: "function public.booked_rights_end(timestamptz) does not exist" },
      { code: "42703", message: 'column "payout_paid_at" does not exist' },
    ]) {
      const db = fakeDb({});
      db.answerRpc(() => ({ data: null, error }));
      await expect(releaseBookedFiles(db.client)).rejects.toBe(error);
      expect(db.rpcs.map((r) => r.fn)).toEqual(["release_booked_files_detail"]);
    }
  });

  it("the older step's own failure after 0021 is an error too", async () => {
    const db = fakeDb({});
    const down = { code: "08006", message: "connection failure" };
    db.answerRpc((fn) =>
      fn === "release_booked_files" ? { data: null, error: down } : missing(fn),
    );
    await expect(releaseBookedFiles(db.client)).rejects.toBe(down);
  });

  it("reads a missing, negative, fractional or non-numeric count as 0", () => {
    expect(releaseResultOf(null)).toEqual(noRelease());
    expect(releaseResultOf("3")).toEqual(noRelease());
    expect(
      releaseResultOf({ released: "2", settled: -1, rights_ended: 1.5, held: "x", waiting: 7 }),
    ).toEqual({ ...noRelease(), released: 2, waiting: 7 });
  });
});

describe("the booking's state follows SokoSauti", () => {
  it("a release makes the open posts paid; a refund or cancel takes their label away; by id or campaign code", async () => {
    const db = fakeDb({
      post_bookings: [row({ post_id: "a" }), row({ post_id: "b", booking_state: "refunded" })],
    });
    await applyBookingEvent(db.client, BOOKING, "escrow.released");
    expect(db.tables.post_bookings![0]).toMatchObject({ booking_state: "paid" });
    expect(db.tables.post_bookings![0]!.paid_at).toBeTruthy();
    expect(db.tables.post_bookings![1]).toMatchObject({ booking_state: "refunded" });

    const db2 = fakeDb({ post_bookings: [row()] });
    await applyBookingEvent(db2.client, "ss-66666666", "escrow.refund_completed");
    expect(db2.tables.post_bookings![0]).toMatchObject({ booking_state: "refunded" });
    const db3 = fakeDb({ post_bookings: [row()] });
    await applyBookingEvent(db3.client, BOOKING, "booking.cancelled");
    expect(db3.tables.post_bookings![0]).toMatchObject({ booking_state: "cancelled" });
  });

  it("other events change nothing, and before 0021 nothing fails", async () => {
    const db = fakeDb({ post_bookings: [row()] });
    await applyBookingEvent(db.client, BOOKING, "escrow.funded");
    expect(db.calls).toEqual([]);
    await expect(
      applyBookingEvent(fakeDb({}).client, BOOKING, "escrow.released"),
    ).resolves.toBeUndefined();
  });

  it("the Collabs reconcile heals states, the brand's names and review statuses from bookings.list", async () => {
    const db = fakeDb({
      post_bookings: [
        row({
          post_id: "p1",
          delivery_status: "unsent",
          deliverable_id: null,
          review_status: "none",
        }),
        row({ post_id: "p2", review_status: "pending_review" }),
      ],
      posts: [],
    });
    await reconcileBookedPosts(db.client, ME, [
      {
        id: BOOKING,
        escrow_status: "released",
        brand: {
          user_id: "brand-1",
          username: "kilimo_fresh",
          business_name: "Kilimo Fresh",
          logo_url: null,
        },
        delivered_posts: [
          {
            deliverable_id: "dlv-9",
            source_post_id: "p1",
            content_type: "reel",
            status: "pending_review",
            approved_at: null,
          },
          {
            deliverable_id: "dlv-1",
            source_post_id: "p2",
            content_type: "reel",
            status: "approved",
            approved_at: "2026-11-05T10:00:00Z",
          },
        ],
      },
    ]);
    const [p1, p2] = db.tables.post_bookings!;
    // A lost answer: SokoSauti holds it, so it is delivered.
    expect(p1).toMatchObject({
      delivery_status: "delivered",
      deliverable_id: "dlv-9",
      review_status: "pending_review",
    });
    expect(p2).toMatchObject({ review_status: "approved", reviewed_at: "2026-11-05T10:00:00Z" });
    for (const r of [p1!, p2!]) {
      expect(r).toMatchObject({
        booking_state: "paid",
        brand_name: "Kilimo Fresh",
        brand_username: "kilimo_fresh",
      });
    }
  });

  it("binds a post SokoSauti holds by its id that has no row here (delivered by an earlier build)", async () => {
    const db = fakeDb({ post_bookings: [], posts: [] });
    db.answerRpc((fn, args) => {
      if (fn !== "bind_booked_post")
        return { data: null, error: { code: "PGRST202", message: "no" } };
      db.tables.post_bookings!.push(
        row({
          post_id: args.p_post_id,
          delivery_status: "pending",
          review_status: "none",
          deliverable_id: null,
        }),
      );
      return { data: { duplicate: false }, error: null };
    });
    await reconcileBookedPosts(db.client, ME, [
      {
        id: BOOKING,
        escrow_status: "funded",
        brand: {
          user_id: "brand-1",
          username: "kilimofresh",
          business_name: "Kilimo Fresh Ltd",
          logo_url: null,
        },
        delivered_posts: [
          {
            deliverable_id: "dlv-5",
            source_post_id: "old-post",
            content_type: "photo",
            status: "pending_review",
          },
          {
            deliverable_id: "dlv-6",
            source_post_id: "gone-post",
            content_type: "photo",
            status: "withdrawn",
            post_removed_at: "t",
          },
          {
            deliverable_id: "dlv-7",
            source_post_id: null,
            content_type: "photo",
            status: "approved",
          },
        ],
      },
    ]);
    expect(
      db.rpcs.map((r) => [r.fn, r.args.p_post_id, r.args.p_slots_left, r.args.p_content_type]),
    ).toEqual([["bind_booked_post", "old-post", null, "photo"]]);
    expect(db.tables.post_bookings![0]).toMatchObject({
      post_id: "old-post",
      delivery_status: "delivered",
      deliverable_id: "dlv-5",
    });
  });

  it("never fails the booking list: a bad answer or no table is ignored", async () => {
    await expect(
      reconcileBookedPosts(fakeDb({}).client, ME, [{ id: BOOKING }]),
    ).resolves.toBeUndefined();
    await expect(
      reconcileBookedPosts(fakeDb({ post_bookings: [] }).client, ME, "not a list"),
    ).resolves.toBeUndefined();
  });
});

describe("moderation removals", () => {
  it("record why before the rows go: a reported post, or every post of a suspended account", async () => {
    const db = fakeDb({
      post_bookings: [
        row({ post_id: "a" }),
        row({ post_id: "b" }),
        row({ post_id: "c", creator_id: "other" }),
      ],
    });
    await markRemovedByModeration(db.client, { postId: "a" }, true);
    await markRemovedByModeration(db.client, { creatorId: ME }, false);
    expect(db.tables.post_bookings!.map((r) => r.removed_reason)).toEqual([
      "moderation",
      "moderation",
      null,
    ]);
  });

  it("the child-safety reason when the report is one", async () => {
    const db = fakeDb({ post_bookings: [row()] });
    await markRemovedByModeration(db.client, { postId: POST }, true);
    expect(db.tables.post_bookings![0]!.removed_reason).toBe("child_safety");
  });

  it("before 0021 the takedown goes on", async () => {
    await expect(
      markRemovedByModeration(fakeDb({}).client, { postId: POST }, false),
    ).resolves.toBeUndefined();
  });
});

describe("the read paths' labels", () => {
  const posts = [
    { id: "booked", collab_brand: "Kilimo Fresh Ltd" },
    { id: "refunded", collab_brand: "Kilimo Fresh Ltd" },
    { id: "deal", collab_brand: "Java House" },
    { id: "plain", collab_brand: null },
  ];

  it("booked from the row (with the brand's profile here), nothing once refunded, else the creator's Brand deal", async () => {
    const db = fakeDb({
      post_bookings: [
        row({ post_id: "booked" }),
        row({ post_id: "refunded", booking_state: "refunded" }),
      ],
      brand_identities: [
        { sokosauti_brand_user_id: "brand-1", user_id: "creators-profile-of-brand" },
      ],
      profiles: [{ id: "creators-profile-of-brand", handle: "kilimofresh_ke", disabled: false }],
    });
    const labels = await labelsFor(db.client, posts);
    expect(labels.get("booked")).toEqual({
      kind: "booked",
      brand: { username: "kilimofresh", name: "Kilimo Fresh Ltd", handle: "kilimofresh_ke" },
      since: "2026-10-30T07:59:00Z",
    });
    expect(labels.get("refunded")).toBeNull();
    expect(labels.get("deal")).toEqual({ kind: "deal", brand: "Java House" });
    expect(labels.get("plain")).toBeNull();
  });

  it("before 0021 (or a failed read) no post is verified: the brand text shows as a Brand deal", async () => {
    const labels = await labelsFor(fakeDb({}).client, posts);
    expect(labels.get("booked")).toEqual({ kind: "deal", brand: "Kilimo Fresh Ltd" });
    expect(labels.get("plain")).toBeNull();
  });

  it("a post with no row whose brand is one of the creator's SokoSauti bookings is no claim of theirs", async () => {
    const mine = (id: string, brand: string | null, creator = ME) => ({
      id,
      collab_brand: brand,
      creator: { id: creator },
    });
    const db = fakeDb({
      post_bookings: [],
      collab_escrow_state: [
        {
          creator_id: ME,
          brand_name: "Wanjiru Kamau",
          brand_company: "Kilimo Fresh Ltd",
          escrow_status: "released",
          booking_status: "completed",
        },
        {
          creator_id: ME,
          brand_name: null,
          brand_company: "Gone Brand",
          escrow_status: "refunded",
          booking_status: "cancelled",
        },
      ],
    });
    const labels = await labelsFor(db.client, [
      mine("legacy", " kilimo  fresh ltd "),
      mine("own", "Java House"),
      mine("refunded", "Gone Brand"),
      mine("someone-else", "Kilimo Fresh Ltd", "other-creator"),
    ]);
    expect(labels.get("legacy")).toEqual({
      kind: "deal",
      brand: "kilimo  fresh ltd",
      fromBooking: true,
    });
    expect(labels.get("own")).toEqual({ kind: "deal", brand: "Java House" });
    // Every booking with that brand was refunded: nothing, as for a booked post.
    expect(labels.get("refunded")).toBeNull();
    expect(labels.get("someone-else")).toEqual({ kind: "deal", brand: "Kilimo Fresh Ltd" });
  });
});

describe("the delete dialog's booking (owner only)", () => {
  const listed = (over: Row = {}, post: Row = {}) => ({
    ok: true,
    bookings: [
      {
        id: BOOKING,
        escrow_status: "funded",
        delivered_posts: [
          { deliverable_id: "dlv-1", source_post_id: POST, status: "approved", ...post },
        ],
        ...over,
      },
    ],
  });

  it("names the brand by its handle here when it has a profile, as fans see it", async () => {
    const db = fakeDb({
      post_bookings: [row()],
      brand_identities: [{ sokosauti_brand_user_id: "brand-1", user_id: "brand-profile" }],
      profiles: [{ id: "brand-profile", handle: "kilimofresh", disabled: false }],
    });
    const mine = await ownerBookings(db.client, ME, [POST]);
    expect(mine.get(POST)!.brand).toEqual({
      username: "kilimofresh",
      name: "Kilimo Fresh Ltd",
      handle: "kilimofresh",
    });
    expect(
      (await ownerBookings(fakeDb({ post_bookings: [row()] }).client, ME, [POST])).get(POST)!.brand
        .handle,
    ).toBeNull();
  });

  it("a review SokoSauti made that the row hasn't heard of: approved, with the licence the creator agreed to", async () => {
    // The brand approved it on SokoSauti and the release made the booking paid; no reconcile ran.
    const db = fakeDb({ post_bookings: [row({ booking_state: "paid" })] });
    const out = await refreshOwnerBooking(db.client, ME, POST, async () =>
      listed({
        escrow_status: "released",
        ad_terms: { version: "v1", months: 12, summary: "x", creator_accepted_at: "2026-11-01" },
        payout: { status: "processing" },
      }),
    );
    expect(out.fresh).toBe(true);
    expect(out.booking).toMatchObject({
      bookingState: "paid",
      reviewStatus: "approved",
      adLicence: { months: 12, paid: false },
    });
    const paid = await refreshOwnerBooking(db.client, ME, POST, async () =>
      listed({
        ad_terms: { version: "v1", months: 12, summary: "x", creator_accepted_at: "2026-11-01" },
        payout: { status: "paid" },
      }),
    );
    expect(paid.booking!.adLicence).toEqual({ months: 12, paid: true });
    const noLicence = await refreshOwnerBooking(db.client, ME, POST, async () =>
      listed({ ad_terms: { version: "v1", months: 12, summary: "x", creator_accepted_at: null } }),
    );
    expect(noLicence.booking!.adLicence).toBeNull();
  });

  it("SokoSauti down, slow or not listing it: not fresh, so the dialog says what it can't know", async () => {
    const db = fakeDb({ post_bookings: [row()] });
    for (const list of [
      async () => {
        throw new Error("HTTP 503");
      },
      async () => ({ ok: true, bookings: [] }),
      async () => listed({}, { source_post_id: "another-post" }),
    ]) {
      const out = await refreshOwnerBooking(db.client, ME, POST, list);
      expect(out).toMatchObject({ fresh: false, booking: { reviewStatus: "pending_review" } });
    }
  });

  it("a post this app never sent, or a settled booking: nothing to ask", async () => {
    const unsent = fakeDb({
      post_bookings: [row({ delivery_status: "unsent", review_status: "none" })],
    });
    const out = await refreshOwnerBooking(unsent.client, ME, POST, async () =>
      listed({}, { source_post_id: "another-post" }),
    );
    expect(out).toMatchObject({ fresh: true, booking: { reviewStatus: "none" } });
    const list = vi.fn(async () => listed());
    const refunded = fakeDb({ post_bookings: [row({ booking_state: "refunded" })] });
    expect(await refreshOwnerBooking(refunded.client, ME, POST, list)).toMatchObject({
      fresh: true,
    });
    expect(await refreshOwnerBooking(fakeDb({}).client, ME, POST, list)).toEqual({
      booking: null,
      fresh: true,
    });
    expect(list).not.toHaveBeenCalled();
  });
});
