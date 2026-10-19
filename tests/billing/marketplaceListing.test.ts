// The listing-time half of the marketplace profile rule: pushToMarketplace
// sends SokoSauti nothing for a profile the directory could not show in full,
// whatever the Premium state, so a field cleared while a checkout was open,
// a field cleared after upgrading, or a Premium bought before the start gate
// never reaches the brands directory. Payments are not involved at all.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDb, premiumRow } from "./fakes";

const state = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/integrations/supabase/client.server", () => ({
  get supabaseAdmin() {
    return (state.db as FakeDb).client();
  },
}));

import { pushToMarketplace } from "../../src/lib/marketplace.server";

const USER = "u1";
const WEBHOOK = "https://marketplace.test/functions/v1/sync-creator-listing";

const completeProfile = {
  id: USER,
  handle: "testcreator",
  display_name: "Test Creator",
  avatar_url: "https://example.supabase.co/storage/v1/object/public/creator-media/u1/a.jpg",
  cover_url: null,
  bio: "Fashion and lifestyle creator based in Nairobi.",
  niche: "Fashion",
  region: "Kenya",
  city: "Nairobi",
  languages: ["English"],
  availability_status: "available",
};
const livePremium = premiumRow({
  user_id: USER,
  plan: "premium",
  billing_interval: "monthly",
  current_period_end: new Date(Date.now() + 20 * 86_400_000).toISOString(),
});

let db: FakeDb;
let sent: Array<{ event: string; creator: Record<string, unknown> }>;

function setup(
  profile: Record<string, unknown>,
  row: Record<string, unknown> | null = livePremium,
) {
  db = new FakeDb();
  state.db = db;
  db.seed("profiles", { ...profile });
  if (row) db.seed("premium_subscriptions", { ...row });
}

function syncLog() {
  return db.rows("marketplace_sync_log");
}

beforeEach(() => {
  vi.stubEnv("MARKETPLACE_WEBHOOK_URL", WEBHOOK);
  vi.stubEnv("MARKETPLACE_WEBHOOK_SECRET", "test-secret");
  sent = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      expect(String(input)).toBe(WEBHOOK);
      sent.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }),
  );
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("pushToMarketplace: only complete profiles are listed", () => {
  it("sends a complete Premium profile as before", async () => {
    setup(completeProfile);
    await expect(pushToMarketplace(USER, "upserted")).resolves.toBe(true);
    expect(sent).toHaveLength(1);
    expect(sent[0].event).toBe("upserted");
    expect(sent[0].creator).toMatchObject({
      external_id: USER,
      display_name: "Test Creator",
      city: "Nairobi",
      is_premium: true,
      is_verified: true,
    });
    expect(syncLog()).toEqual([expect.objectContaining({ status_code: 200, attempt: 1 })]);
  });

  it("holds a Premium whose fields were cleared after checkout opened: nothing reaches SokoSauti", async () => {
    // The bypass: the gate passed at checkout, then City, Niche and Bio were emptied before paying.
    setup({ ...completeProfile, city: null, niche: null, bio: null });
    await expect(pushToMarketplace(USER, "upserted")).resolves.toBe(false);
    expect(fetch).not.toHaveBeenCalled();
    expect(syncLog()).toEqual([
      expect.objectContaining({
        creator_id: USER,
        event: "upserted",
        status_code: 0,
        attempt: 0,
        response_body:
          "skipped: listing profile incomplete (bio (at least 30 characters), niche, city)",
      }),
    ]);
  });

  it("holds a Premium bought before the gate: no photo, a short bio", async () => {
    setup({ ...completeProfile, avatar_url: null, bio: "Pi pioneer" });
    await expect(pushToMarketplace(USER, "upserted")).resolves.toBe(false);
    expect(fetch).not.toHaveBeenCalled();
    expect(syncLog()[0].response_body).toBe(
      "skipped: listing profile incomplete (profile photo, bio (at least 30 characters))",
    );
  });

  it("holds whitespace-only fields and blank languages like empty ones", async () => {
    setup({ ...completeProfile, region: "   ", languages: [" "] });
    await expect(pushToMarketplace(USER, "upserted")).resolves.toBe(false);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("lists again on the first push once the profile is complete", async () => {
    setup({ ...completeProfile, avatar_url: null });
    await expect(pushToMarketplace(USER, "upserted")).resolves.toBe(false);
    Object.assign(db.rows("profiles")[0], { avatar_url: completeProfile.avatar_url });
    await expect(pushToMarketplace(USER, "upserted")).resolves.toBe(true);
    expect(sent).toHaveLength(1);
    expect(sent[0].creator).toMatchObject({ is_premium: true });
  });

  it("still sends a delete, whatever the profile", async () => {
    setup({ ...completeProfile, city: null, avatar_url: null });
    await expect(pushToMarketplace(USER, "deleted")).resolves.toBe(true);
    expect(sent).toHaveLength(1);
    expect(sent[0].event).toBe("deleted");
  });
});
