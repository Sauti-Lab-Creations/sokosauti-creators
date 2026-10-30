// brand.deleted on /api/public/directory-collab: the same signature rules as every lifecycle
// event, then removal of the creators-app copy of the brand. Only brand_user_id (flat or in
// payload) is validated, so a bad unrelated field cannot drop the event; a missing or invalid
// id answers 400. Idempotent for SokoSauti's retries; a failure answers 500 so the delivery is
// retried; only the brand's own internal auth account is ever deleted.
import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { brandInternalEmail } from "../../src/lib/sokosauti-sync.server";
import { FakeDb } from "../billing/fakes";

const h = vi.hoisted(() => ({ admin: undefined as unknown }));

vi.mock("@/integrations/supabase/client.server", () => ({
  get supabaseAdmin(): unknown {
    return h.admin;
  },
}));

import { handleDirectoryCollabRequest } from "../../src/lib/directory-collab.server";

const SECRET = "directory-secret";
const BRAND = "sok-brand-x";
const BRAND_USER = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const URL = "https://creators.test/api/public/directory-collab";

interface Setup {
  db: FakeDb;
  order: string[];
  deleteUser: ReturnType<typeof vi.fn>;
  flags: {
    rpcFails: boolean;
    deleteFails: boolean;
    authMissing: boolean;
    authEmail: string | null;
  };
}

async function setup(init: Partial<Setup["flags"]> = {}): Promise<Setup> {
  const db = new FakeDb();
  db.seed("brand_identities", {
    user_id: BRAND_USER,
    sokosauti_brand_user_id: BRAND,
    brand_username: "brand_x",
    business_name: "X Brand",
  });
  const order: string[] = [];
  const flags = {
    rpcFails: false,
    deleteFails: false,
    authMissing: false,
    authEmail: await brandInternalEmail(BRAND),
    ...init,
  };
  db.rpcs["delete_brand_copy"] = () => {
    order.push("rpc");
    if (flags.rpcFails) return { data: null, error: { message: "db down" } };
    return { data: { ok: true, deleted: {} }, error: null };
  };
  const deleteUser = vi.fn(async (id: string) => {
    order.push("auth");
    if (flags.deleteFails) return { error: { message: "auth down" } };
    // The auth user's FK cascade removes its brand row.
    db.tables.brand_identities = (db.tables.brand_identities ?? []).filter((r) => r.user_id !== id);
    return { error: null };
  });
  const getUserById = vi.fn(async (id: string) => {
    if (flags.authMissing)
      return { data: { user: null }, error: { status: 404, message: "User not found" } };
    return { data: { user: { id, email: flags.authEmail } }, error: null };
  });
  h.admin = Object.assign(db.client(), { auth: { admin: { getUserById, deleteUser } } });
  return { db, order, deleteUser, flags };
}

function delivery(body: Record<string, unknown>, secret: string | null = SECRET): Request {
  const raw = JSON.stringify(body);
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "X-SokoSauti-Timestamp": String(Date.now()),
  };
  if (secret !== null) {
    headers["X-SokoSauti-Signature"] =
      `sha256=${createHmac("sha256", secret).update(raw).digest("hex")}`;
  }
  return new Request(URL, { method: "POST", headers, body: raw });
}

const DELETED = { event: "brand.deleted", brand_user_id: BRAND };

beforeEach(() => {
  vi.stubEnv("DIRECTORY_WEBHOOK_SECRET", SECRET);
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("brand.deleted: authorization", () => {
  it("refuses an unsigned or wrongly signed delivery with 401 and touches nothing", async () => {
    const s = await setup();
    for (const secret of [null, "wrong-secret"]) {
      const res = await handleDirectoryCollabRequest(delivery(DELETED, secret));
      expect(res.status).toBe(401);
    }
    expect(s.db.rpcCalls).toEqual([]);
    expect(s.deleteUser).not.toHaveBeenCalled();
    expect(s.db.tables.brand_identities).toHaveLength(1);
  });

  it("answers 503 and touches nothing when DIRECTORY_WEBHOOK_SECRET is not configured", async () => {
    const s = await setup();
    vi.stubEnv("DIRECTORY_WEBHOOK_SECRET", undefined);
    const res = await handleDirectoryCollabRequest(delivery(DELETED));
    expect(res.status).toBe(503);
    expect(s.db.rpcCalls).toEqual([]);
    expect(s.deleteUser).not.toHaveBeenCalled();
  });
});

describe("brand.deleted: removal", () => {
  it("clears the brand's chats first, then deletes its auth user; 200 removed", async () => {
    const s = await setup();
    const res = await handleDirectoryCollabRequest(delivery(DELETED));
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      ok: true,
      event: "brand.deleted",
      brand_user_id: BRAND,
      status: "removed",
      ad_copies: { purged: 0, held: 0 },
    });
    expect(s.order).toEqual(["rpc", "auth"]);
    expect(s.db.rpcCalls).toEqual([{ name: "delete_brand_copy", args: { _user_id: BRAND_USER } }]);
    expect(s.deleteUser).toHaveBeenCalledWith(BRAND_USER);
    expect(s.db.tables.brand_identities).toEqual([]);
  });

  it("removes the brand's account first, then purges its Ad Manager copies (brand_account_deleted)", async () => {
    const s = await setup();
    s.db.seed(
      "brand_ad_copies",
      { asset_id: "e7", sokosauti_brand_user_id: BRAND, status: "ready", files: [] },
      { asset_id: "e8", sokosauti_brand_user_id: "sok-brand-other", status: "ready", files: [] },
    );
    s.db.rpcs["purge_brand_ad_copy"] = (args) => {
      s.order.push(`purge:${String(args.p_asset)}:${String(args.p_reason)}`);
      return { data: [], error: null };
    };
    const res = await handleDirectoryCollabRequest(delivery(DELETED));
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({ ad_copies: { purged: 1, held: 0 } });
    // The account can't be left behind by a slow purge of many copies (SokoSauti sends this once).
    expect(s.order).toEqual(["rpc", "auth", "purge:e7:brand_account_deleted"]);
  });

  it("answers 500 when a copy can't be purged, so SokoSauti retries; the retry finishes the copies", async () => {
    const s = await setup();
    s.db.seed("brand_ad_copies", {
      asset_id: "e7",
      sokosauti_brand_user_id: BRAND,
      status: "ready",
      files: [],
    });
    s.db.rpcs["purge_brand_ad_copy"] = () => ({ data: null, error: { message: "db down" } });
    const res = await handleDirectoryCollabRequest(delivery(DELETED));
    expect(res.status).toBe(500);
    // The account is gone already.
    expect(s.order).toEqual(["rpc", "auth"]);
    expect(s.db.tables.brand_identities).toEqual([]);
    s.db.rpcs["purge_brand_ad_copy"] = (args) => {
      s.order.push(`purge:${String(args.p_asset)}`);
      return { data: [], error: null };
    };
    const retry = await handleDirectoryCollabRequest(delivery(DELETED));
    expect(retry.status).toBe(200);
    await expect(retry.json()).resolves.toMatchObject({
      status: "absent",
      ad_copies: { purged: 1, held: 0 },
    });
    expect(s.order).toEqual(["rpc", "auth", "purge:e7"]);
  });

  it("is idempotent: a repeated delivery answers 200 absent and repeats no delete", async () => {
    const s = await setup();
    expect((await handleDirectoryCollabRequest(delivery(DELETED))).status).toBe(200);
    const again = await handleDirectoryCollabRequest(delivery(DELETED));
    expect(again.status).toBe(200);
    await expect(again.json()).resolves.toMatchObject({ ok: true, status: "absent" });
    expect(s.db.rpcCalls).toHaveLength(1);
    expect(s.deleteUser).toHaveBeenCalledTimes(1);
  });

  it("an unknown brand answers 200 absent and calls nothing", async () => {
    const s = await setup();
    const res = await handleDirectoryCollabRequest(
      delivery({ event: "brand.deleted", brand_user_id: "sok-brand-other" }),
    );
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({ status: "absent" });
    expect(s.db.rpcCalls).toEqual([]);
    expect(s.deleteUser).not.toHaveBeenCalled();
  });

  it.each([
    ["no brand identifier", {}],
    ["an empty one", { brand_user_id: "" }],
    ["a number", { brand_user_id: 42 }],
    ["one over 200 characters", { brand_user_id: "b".repeat(201) }],
    ["an empty one in payload", { payload: { brand_user_id: "" } }],
  ])("a delivery with %s answers 400 and touches nothing", async (_, fields) => {
    const s = await setup();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const res = await handleDirectoryCollabRequest(delivery({ event: "brand.deleted", ...fields }));
    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toEqual({
      ok: false,
      event: "brand.deleted",
      error: "missing or invalid brand_user_id",
    });
    expect(warn).toHaveBeenCalled();
    expect(s.db.rpcCalls).toEqual([]);
    expect(s.deleteUser).not.toHaveBeenCalled();
    expect(s.db.tables.brand_identities).toHaveLength(1);
    warn.mockRestore();
  });

  it.each([
    ["a brand_name over 200 characters", { ...DELETED, brand_name: "x".repeat(201) }],
    ["a reason over 400 characters", { ...DELETED, reason: "r".repeat(401) }],
    ["a non-boolean escrow_funded", { ...DELETED, escrow_funded: "yes" }],
    [
      "the id in payload, beside a bad brand_name",
      { event: "brand.deleted", payload: { brand_user_id: BRAND, brand_name: "x".repeat(201) } },
    ],
  ])("an invalid unrelated field cannot drop the event: %s", async (_, body) => {
    const s = await setup();
    const res = await handleDirectoryCollabRequest(delivery(body));
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({ brand_user_id: BRAND, status: "removed" });
    expect(s.db.rpcCalls).toEqual([{ name: "delete_brand_copy", args: { _user_id: BRAND_USER } }]);
    expect(s.deleteUser).toHaveBeenCalledWith(BRAND_USER);
  });

  it("when the auth user is already gone, clears the chats and answers 200 removed", async () => {
    const s = await setup({ authMissing: true });
    const res = await handleDirectoryCollabRequest(delivery(DELETED));
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({ status: "removed" });
    expect(s.db.rpcCalls).toHaveLength(1);
    expect(s.deleteUser).not.toHaveBeenCalled();
  });

  it("never deletes an auth user that is not the brand's internal account", async () => {
    const s = await setup({ authEmail: "creator@example.test" });
    const res = await handleDirectoryCollabRequest(delivery(DELETED));
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({ status: "not_brand_account" });
    expect(s.db.rpcCalls).toEqual([]);
    expect(s.deleteUser).not.toHaveBeenCalled();
    expect(s.db.tables.brand_identities).toHaveLength(1);
  });

  it("does not run the booking path for this event", async () => {
    const s = await setup();
    await handleDirectoryCollabRequest(
      delivery({ ...DELETED, booking_id: "bk-1", escrow_status: "funded" }),
    );
    expect(s.db.writes.filter((w) => w.table === "collab_escrow_state")).toEqual([]);
  });
});

describe("brand.deleted: failures answer 500 and a retry finishes the job", () => {
  it("a failed chat delete answers 500, deletes no auth user, and keeps the brand for the retry", async () => {
    const s = await setup({ rpcFails: true });
    const res = await handleDirectoryCollabRequest(delivery(DELETED));
    expect(res.status).toBe(500);
    await expect(res.text()).resolves.toBe("brand deletion failed");
    expect(s.deleteUser).not.toHaveBeenCalled();
    expect(s.db.tables.brand_identities).toHaveLength(1);

    s.flags.rpcFails = false;
    const retry = await handleDirectoryCollabRequest(delivery(DELETED));
    expect(retry.status).toBe(200);
    await expect(retry.json()).resolves.toMatchObject({ status: "removed" });
    expect(s.deleteUser).toHaveBeenCalledTimes(1);
  });

  it("a failed auth delete answers 500 and the brand row survives, so the retry still finds it", async () => {
    const s = await setup({ deleteFails: true });
    const res = await handleDirectoryCollabRequest(delivery(DELETED));
    expect(res.status).toBe(500);
    expect(s.db.tables.brand_identities).toHaveLength(1);

    s.flags.deleteFails = false;
    const retry = await handleDirectoryCollabRequest(delivery(DELETED));
    expect(retry.status).toBe(200);
    await expect(retry.json()).resolves.toMatchObject({ status: "removed" });
    expect(s.deleteUser).toHaveBeenCalledTimes(2);
    expect(s.db.tables.brand_identities).toEqual([]);
  });
});
