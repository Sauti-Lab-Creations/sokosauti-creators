// removeBrandCopy under overlapping brand.deleted deliveries: whichever delivery loses the race
// finds the brand copy already gone and answers as the retry would, instead of a 500. Any other
// failure still throws, so SokoSauti retries.
import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import { removeBrandCopy } from "../../src/lib/account-deletion.server";
import { brandInternalEmail } from "../../src/lib/sokosauti-sync.server";
import { FakeDb } from "../billing/fakes";

const BRAND = "sok-brand-x";
const BRAND_USER = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

async function setup(opts: {
  rpc?: { data: unknown; error: unknown };
  deleteError?: { status?: number; message: string } | null;
}) {
  const db = new FakeDb();
  db.seed("brand_identities", { user_id: BRAND_USER, sokosauti_brand_user_id: BRAND });
  db.rpcs["delete_brand_copy"] = () =>
    (opts.rpc ?? { data: { ok: true, deleted: {} }, error: null }) as never;
  const email = await brandInternalEmail(BRAND);
  const deleteUser = vi.fn(async () => ({ error: opts.deleteError ?? null }));
  const getUserById = vi.fn(async (id: string) => ({ data: { user: { id, email } }, error: null }));
  const admin = Object.assign(db.client(), {
    auth: { admin: { getUserById, deleteUser } },
  }) as unknown as SupabaseClient;
  return { db, admin, deleteUser };
}

describe("removeBrandCopy: overlapping deliveries", () => {
  it("an auth user another delivery already deleted counts as removed", async () => {
    const s = await setup({ deleteError: { status: 404, message: "User not found" } });
    await expect(removeBrandCopy(s.admin, BRAND)).resolves.toBe("removed");
    expect(s.deleteUser).toHaveBeenCalledWith(BRAND_USER);
  });

  it("a brand row another delivery removed after the read answers absent, deleting nothing", async () => {
    const s = await setup({
      rpc: { data: { ok: false, reason: "not_a_brand_copy" }, error: null },
    });
    await expect(removeBrandCopy(s.admin, BRAND)).resolves.toBe("absent");
    expect(s.deleteUser).not.toHaveBeenCalled();
  });

  it("any other auth failure still throws, so the delivery is retried", async () => {
    const s = await setup({ deleteError: { status: 500, message: "auth down" } });
    await expect(removeBrandCopy(s.admin, BRAND)).rejects.toMatchObject({ message: "auth down" });
  });

  it("any other refusal of the data call still throws, and the auth user stays", async () => {
    const s = await setup({ rpc: { data: { ok: false, reason: "something_else" }, error: null } });
    await expect(removeBrandCopy(s.admin, BRAND)).rejects.toThrow(
      "delete_brand_copy did not confirm",
    );
    expect(s.deleteUser).not.toHaveBeenCalled();
  });
});
