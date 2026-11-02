// The listing-time half of the directory profile rule: pushToDirectory
// sends SokoSauti nothing for a profile the directory could not show in full,
// whatever the Premium state, so a field cleared while a checkout was open,
// a field cleared after upgrading, or a Premium bought before the start gate
// never reaches the creator directory. Payments are not involved at all.
import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDb, premiumRow } from "./fakes";

const state = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/integrations/supabase/client.server", () => ({
  get supabaseAdmin() {
    return (state.db as FakeDb).client();
  },
}));

import {
  WORKER_LISTING_PATH,
  listingUrl,
  loadCreatorPayload,
  pushToDirectory,
} from "../../src/lib/directory.server";

const USER = "u1";
const WORKER = "https://sokosauti.test/api/public/creators/directory-listing";
// What the SokoSauti web app answers for a path it has no route for.
const WORKER_404 = "<!DOCTYPE html><html><head><title>Not Found</title></head><body></body></html>";
const OK = JSON.stringify({ ok: true });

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
// Answers per URL, in order; the listing route answers 200 once its queue is empty.
let replies: Record<string, Array<{ status: number; body: string }>>;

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
  return db.rows("directory_sync_log");
}

function fetchedUrls(): string[] {
  return vi.mocked(fetch).mock.calls.map(([url]) => String(url));
}

// The retry waits (1s, 3s, 9s) pass at once.
function skipRetryWaits() {
  vi.spyOn(globalThis, "setTimeout").mockImplementation(((run: () => void) => {
    run();
    return 0;
  }) as unknown as typeof setTimeout);
}

beforeEach(() => {
  vi.stubEnv("SOKOSAUTI_SYNC_URL", "https://sokosauti.test");
  vi.stubEnv("DIRECTORY_WEBHOOK_SECRET", "test-secret");
  sent = [];
  replies = {};
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const reply = replies[url]?.shift() ?? (url === WORKER ? { status: 200, body: OK } : null);
      if (!reply) throw new Error(`unexpected fetch ${url}`);
      sent.push(JSON.parse(String(init?.body)));
      return new Response(reply.body, { status: reply.status });
    }),
  );
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("pushToDirectory: only complete profiles are listed", () => {
  it("sends a complete Premium profile as before", async () => {
    setup(completeProfile);
    await expect(pushToDirectory(USER, "upserted")).resolves.toBe(true);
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
    expect(fetchedUrls()).toEqual([WORKER]);
  });

  it("holds a Premium whose fields were cleared after checkout opened: nothing reaches SokoSauti", async () => {
    // The bypass: the gate passed at checkout, then City, Niche and Bio were emptied before paying.
    setup({ ...completeProfile, city: null, niche: null, bio: null });
    await expect(pushToDirectory(USER, "upserted")).resolves.toBe(false);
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
    setup({ ...completeProfile, avatar_url: null, bio: "Content creator" });
    await expect(pushToDirectory(USER, "upserted")).resolves.toBe(false);
    expect(fetch).not.toHaveBeenCalled();
    expect(syncLog()[0].response_body).toBe(
      "skipped: listing profile incomplete (profile photo, bio (at least 30 characters))",
    );
  });

  it("holds whitespace-only fields and blank languages like empty ones", async () => {
    setup({ ...completeProfile, region: "   ", languages: [" "] });
    await expect(pushToDirectory(USER, "upserted")).resolves.toBe(false);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("lists again on the first push once the profile is complete", async () => {
    setup({ ...completeProfile, avatar_url: null });
    await expect(pushToDirectory(USER, "upserted")).resolves.toBe(false);
    Object.assign(db.rows("profiles")[0], { avatar_url: completeProfile.avatar_url });
    await expect(pushToDirectory(USER, "upserted")).resolves.toBe(true);
    expect(sent).toHaveLength(1);
    expect(sent[0].creator).toMatchObject({ is_premium: true });
  });

  it("still sends a delete, whatever the profile", async () => {
    setup({ ...completeProfile, city: null, avatar_url: null });
    await expect(pushToDirectory(USER, "deleted")).resolves.toBe(true);
    expect(sent).toHaveLength(1);
    expect(sent[0].event).toBe("deleted");
  });

  it("hides a listing by naming the creator only: nothing of the cleared profile is sent", async () => {
    setup({ ...completeProfile, bio: null, avatar_url: null });
    await expect(pushToDirectory(USER, "hidden")).resolves.toBe(true);
    expect(sent).toEqual([
      expect.objectContaining({ event: "hidden", creator: { external_id: USER } }),
    ]);
  });

  it("says why a listing is hidden: a suspension stops its bookings being funded, a cleared profile doesn't", async () => {
    setup(completeProfile);
    await expect(pushToDirectory(USER, "hidden", { reason: "suspended" })).resolves.toBe(true);
    await expect(pushToDirectory(USER, "hidden", { reason: "cleared" })).resolves.toBe(true);
    expect(sent.map((b) => b.reason)).toEqual(["suspended", "cleared"]);
    // Only "hidden" carries a reason.
    await expect(pushToDirectory(USER, "deleted", { reason: "suspended" })).resolves.toBe(true);
    expect(sent[2]).not.toHaveProperty("reason");
  });

  it("never lists a suspended account, nor one whose suspension can't be checked", async () => {
    setup(completeProfile);
    db.seed("account_suspensions", { user_id: USER });
    await expect(pushToDirectory(USER, "upserted")).resolves.toBe(false);
    expect(sent).toHaveLength(0);
  });

  it("doesn't count an event SokoSauti ignored as done, and doesn't retry it", async () => {
    setup(completeProfile);
    replies[WORKER] = [{ status: 200, body: JSON.stringify({ ok: true, ignored: true }) }];
    await expect(pushToDirectory(USER, "hidden")).resolves.toBe(false);
    expect(sent).toHaveLength(1);
    expect(syncLog()).toEqual([expect.objectContaining({ error: "ignored by SokoSauti" })]);
  });
});

describe("pushToDirectory: signed with DIRECTORY_WEBHOOK_SECRET", () => {
  function sentHeaders(): Record<string, string> {
    return (vi.mocked(fetch).mock.calls[0][1] as RequestInit).headers as Record<string, string>;
  }
  function sentBody(): string {
    return String((vi.mocked(fetch).mock.calls[0][1] as RequestInit).body);
  }
  const hmac = (secret: string, body: string) =>
    `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;

  it("signs the exact body sent with DIRECTORY_WEBHOOK_SECRET", async () => {
    setup(completeProfile);
    await expect(pushToDirectory(USER, "upserted")).resolves.toBe(true);
    expect(sentHeaders()["X-SokoSauti-Signature"]).toBe(hmac("test-secret", sentBody()));
    expect(Number(sentHeaders()["X-SokoSauti-Timestamp"])).toBeGreaterThan(0);
  });

  it("skips and names the secret when it is unset (empty counts as unset)", async () => {
    for (const secret of [undefined, ""]) {
      vi.stubEnv("DIRECTORY_WEBHOOK_SECRET", secret);
      setup(completeProfile);
      await expect(pushToDirectory(USER, "upserted")).resolves.toBe(false);
      expect(syncLog()).toEqual([
        expect.objectContaining({
          status_code: 0,
          attempt: 0,
          response_body: "skipped: webhook secrets not configured",
        }),
      ]);
    }
    expect(fetch).not.toHaveBeenCalled();
    expect(console.warn).toHaveBeenCalledWith(
      "[directory] DIRECTORY_WEBHOOK_SECRET not configured — skipping push",
    );
  });
});

describe("pushToDirectory: the SokoSauti web app's listing route", () => {
  it("is the listing route at SOKOSAUTI_SYNC_URL, by default sokosauti.com", () => {
    expect(WORKER_LISTING_PATH).toBe("/api/public/creators/directory-listing");
    expect(listingUrl()).toBe(WORKER);
    vi.stubEnv("SOKOSAUTI_SYNC_URL", undefined);
    expect(listingUrl()).toBe("https://sokosauti.com/api/public/creators/directory-listing");
    // An empty or blank value counts as unset, never a relative URL.
    for (const blank of ["", "  "]) {
      vi.stubEnv("SOKOSAUTI_SYNC_URL", blank);
      expect(listingUrl()).toBe("https://sokosauti.com/api/public/creators/directory-listing");
    }
  });

  it("pushes to the route once when it answers 2xx", async () => {
    setup(completeProfile);
    await expect(pushToDirectory(USER, "upserted")).resolves.toBe(true);
    expect(fetchedUrls()).toEqual([WORKER]);
    expect(console.warn).not.toHaveBeenCalled();
    expect(syncLog()).toEqual([expect.objectContaining({ status_code: 200, attempt: 1 })]);
  });

  it("retries at the route until it answers 2xx, logging every attempt", async () => {
    skipRetryWaits();
    replies[WORKER] = [
      { status: 500, body: "boom" },
      { status: 404, body: WORKER_404 },
      { status: 200, body: OK },
    ];
    setup(completeProfile);
    await expect(pushToDirectory(USER, "upserted")).resolves.toBe(true);
    expect(fetchedUrls()).toEqual([WORKER, WORKER, WORKER]);
    expect(sent[2]).toEqual(sent[0]);
    expect(syncLog()).toEqual([
      expect.objectContaining({ attempt: 1, status_code: 500, error: "HTTP 500" }),
      expect.objectContaining({ attempt: 2, status_code: 404, response_body: WORKER_404 }),
      expect.objectContaining({ attempt: 3, status_code: 200, error: null }),
    ]);
  });

  it("logs a network error and retries", async () => {
    skipRetryWaits();
    vi.mocked(fetch).mockRejectedValueOnce(new TypeError("fetch failed"));
    setup(completeProfile);
    await expect(pushToDirectory(USER, "upserted")).resolves.toBe(true);
    expect(fetchedUrls()).toEqual([WORKER, WORKER]);
    expect(syncLog()).toEqual([
      expect.objectContaining({ attempt: 1, status_code: null, error: "fetch failed" }),
      expect.objectContaining({ attempt: 2, status_code: 200 }),
    ]);
  });

  it("gives up after four attempts; a 404 from the route is an answer like any other", async () => {
    skipRetryWaits();
    vi.spyOn(console, "error").mockImplementation(() => {});
    replies[WORKER] = Array.from({ length: 4 }, () => ({ status: 404, body: WORKER_404 }));
    setup(completeProfile);
    await expect(pushToDirectory(USER, "upserted")).resolves.toBe(false);
    expect(fetchedUrls()).toEqual([WORKER, WORKER, WORKER, WORKER]);
    expect(syncLog().map((row) => row.status_code)).toEqual([404, 404, 404, 404]);
    expect(console.error).toHaveBeenCalledWith(
      `[directory] push upserted for ${USER} failed after 4 attempts`,
    );
  });
});

// Owner, 2 Nov 2026: "when a brand is upgrading to premium do not LIST brand in the creator
// directory". Only a creator account is ever listed: a brand's push is a "deleted" (which de-lists
// a brand listed before the rule), and a kind that can't be read sends nothing.
describe("pushToDirectory: a brand account is never listed", () => {
  it("sends a creator's listing marked account_type creator", async () => {
    setup(completeProfile);
    await expect(pushToDirectory(USER, "upserted")).resolves.toBe(true);
    expect(sent[0]).toMatchObject({ event: "upserted", creator: { account_type: "creator" } });
  });

  it.each([
    [
      "brand sign-in (brand_identities)",
      "brand_identities",
      { user_id: USER, brand_username: "acme" },
    ],
    ["the brand role (user_roles)", "user_roles", { user_id: USER, role: "brand" }],
  ])(
    "a Premium brand found by %s gets 'deleted', with nothing of its profile",
    async (_how, table, row) => {
      setup(completeProfile);
      db.seed(table, row);
      await expect(pushToDirectory(USER, "upserted")).resolves.toBe(false);
      expect(sent).toEqual([
        expect.objectContaining({
          event: "deleted",
          creator: { external_id: USER, account_type: "brand" },
        }),
      ]);
      expect(JSON.stringify(sent)).not.toContain("Test Creator");
      expect(syncLog()).toEqual([
        expect.objectContaining({ creator_id: USER, event: "deleted", status_code: 200 }),
      ]);
    },
  );

  it("de-lists a brand on any push, even with an incomplete profile (no listing hold)", async () => {
    setup({ ...completeProfile, bio: null, avatar_url: null });
    db.seed("brand_identities", { user_id: USER, brand_username: "acme" });
    await expect(pushToDirectory(USER, "upserted")).resolves.toBe(false);
    expect(sent.map((b) => b.event)).toEqual(["deleted"]);
  });

  it("a user_roles row for another role is not a brand", async () => {
    setup(completeProfile);
    db.seed("user_roles", { user_id: USER, role: "moderator" });
    await expect(pushToDirectory(USER, "upserted")).resolves.toBe(true);
    expect(sent[0].event).toBe("upserted");
  });

  it("fails closed: when the account's kind can't be read, nothing is sent", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    setup(completeProfile);
    const failing = {
      select: () => failing,
      eq: () => failing,
      limit: () => failing,
      then: (resolve: (v: unknown) => unknown) =>
        Promise.resolve({ data: null, error: { message: "boom" } }).then(resolve),
    };
    const real = db.client.bind(db);
    db.client = () => {
      const c = real() as unknown as { from: (t: string) => unknown };
      return {
        ...c,
        from: (t: string) => (t === "brand_identities" ? failing : c.from(t)),
      } as never;
    };
    await expect(pushToDirectory(USER, "upserted")).resolves.toBe(false);
    expect(fetch).not.toHaveBeenCalled();
    expect(syncLog()).toEqual([
      expect.objectContaining({
        event: "upserted",
        status_code: 0,
        attempt: 0,
        response_body: "skipped: account kind unknown (brand accounts are never listed)",
      }),
    ]);
  });

  // Review T2: the stamp SokoSauti's own brand check reads is the kind this push read, never a
  // constant, so a brand's body can't say "creator" even if the event rewrite above were skipped.
  it("stamps the body with the kind it read: a brand's would say brand, so SokoSauti deletes it", async () => {
    setup(completeProfile);
    await expect(loadCreatorPayload(USER, "brand")).resolves.toMatchObject({
      external_id: USER,
      account_type: "brand",
    });
    await expect(loadCreatorPayload(USER, "creator")).resolves.toMatchObject({
      account_type: "creator",
    });
    // An event that reads no kind ("deleted") claims none, as before the rule.
    await expect(loadCreatorPayload(USER, null)).resolves.not.toHaveProperty("account_type");
    await expect(pushToDirectory(USER, "deleted")).resolves.toBe(true);
    expect(sent[0].creator).not.toHaveProperty("account_type");
  });

  it("hides and deletes a brand's listing as before", async () => {
    setup(completeProfile);
    db.seed("brand_identities", { user_id: USER, brand_username: "acme" });
    await expect(pushToDirectory(USER, "hidden", { reason: "suspended" })).resolves.toBe(true);
    await expect(pushToDirectory(USER, "deleted")).resolves.toBe(true);
    expect(sent.map((b) => b.event)).toEqual(["hidden", "deleted"]);
  });
});
