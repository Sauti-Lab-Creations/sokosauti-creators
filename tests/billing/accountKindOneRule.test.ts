// One definition of a brand (AGENTS.md, "Premium per account kind"): an account with a
// `brand_identities` row OR a `user_roles` role `brand`. /billing and the listing push ask
// `accountKind`; so does `myProfile.is_brand`, which drives Settings, /account, Collabs and the
// badge's spoken name (review T8: it used to read `brand_identities` alone).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { accountKind } from "../../src/lib/account-kind.server";
import { FakeDb } from "./fakes";

const ID = "u1";
const kindOf = (db: FakeDb) => accountKind(db.client() as unknown as SupabaseClient, ID);

describe("accountKind", () => {
  it("is brand for a brand sign-in row or the brand role, creator otherwise", async () => {
    const identity = new FakeDb();
    identity.seed("brand_identities", { user_id: ID, brand_username: "acme" });
    await expect(kindOf(identity)).resolves.toBe("brand");

    const role = new FakeDb();
    role.seed("user_roles", { user_id: ID, role: "brand" });
    await expect(kindOf(role)).resolves.toBe("brand");

    const other = new FakeDb();
    other.seed("user_roles", { user_id: ID, role: "moderator" });
    await expect(kindOf(other)).resolves.toBe("creator");
  });
});

describe("myProfile.is_brand uses the same rule", () => {
  const src = readFileSync("src/lib/posts.functions.ts", "utf8");
  const body = src.slice(src.indexOf("export const myProfile"));
  const handler = body.slice(0, body.indexOf("\n  });\n"));

  it("asks accountKind, and reads no brand table of its own", () => {
    expect(handler).toContain('import("@/lib/account-kind.server")');
    expect(handler).toMatch(/accountKind\(/);
    expect(handler).not.toContain('"brand_identities"');
    expect(handler).toContain("is_brand: isBrand");
  });
});
