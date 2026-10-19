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

import { WORKER_LISTING_PATH, listingUrls, pushToDirectory } from "../../src/lib/directory.server";

const USER = "u1";
const WORKER = "https://sokosauti.test/api/public/creators/directory-listing";
const WEBHOOK = "https://directory.test/functions/v1/sync-creator-listing";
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
// Answers per URL, in order; the web app route answers 200 once its queue is empty.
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
  vi.stubEnv("DIRECTORY_WEBHOOK_URL", WEBHOOK);
  vi.stubEnv("DIRECTORY_WEBHOOK_SECRET", "test-secret");
  vi.stubEnv("MARKETPLACE_WEBHOOK_URL", undefined);
  vi.stubEnv("MARKETPLACE_WEBHOOK_SECRET", undefined);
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
    setup({ ...completeProfile, avatar_url: null, bio: "Pi pioneer" });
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
});

describe("pushToDirectory: env names during the directory rename", () => {
  const OLD_WEBHOOK = "https://old.test/functions/v1/sync-creator-listing";

  function sentSignature(): string {
    const init = vi.mocked(fetch).mock.calls[0][1] as RequestInit;
    return (init.headers as Record<string, string>)["X-SokoSauti-Signature"];
  }
  function sentBody(): string {
    return String((vi.mocked(fetch).mock.calls[0][1] as RequestInit).body);
  }
  const hmac = (secret: string, body: string) =>
    `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;

  it("still pushes with only the old MARKETPLACE_* names", async () => {
    vi.stubEnv("DIRECTORY_WEBHOOK_URL", undefined);
    vi.stubEnv("DIRECTORY_WEBHOOK_SECRET", undefined);
    vi.stubEnv("MARKETPLACE_WEBHOOK_URL", WEBHOOK);
    vi.stubEnv("MARKETPLACE_WEBHOOK_SECRET", "old-secret");
    setup(completeProfile);
    await expect(pushToDirectory(USER, "upserted")).resolves.toBe(true);
    expect(sentSignature()).toBe(hmac("old-secret", sentBody()));
  });

  it("falls back to DIRECTORY_WEBHOOK_URL, not MARKETPLACE_WEBHOOK_URL, when both are set", async () => {
    vi.stubEnv("MARKETPLACE_WEBHOOK_URL", OLD_WEBHOOK);
    replies[WORKER] = [{ status: 404, body: WORKER_404 }];
    replies[WEBHOOK] = [{ status: 200, body: OK }];
    setup(completeProfile);
    await expect(pushToDirectory(USER, "upserted")).resolves.toBe(true);
    expect(fetchedUrls()).toEqual([WORKER, WEBHOOK]);
  });

  it("falls back to MARKETPLACE_WEBHOOK_URL when only it is set", async () => {
    vi.stubEnv("DIRECTORY_WEBHOOK_URL", undefined);
    vi.stubEnv("MARKETPLACE_WEBHOOK_URL", OLD_WEBHOOK);
    replies[WORKER] = [{ status: 404, body: WORKER_404 }];
    replies[OLD_WEBHOOK] = [{ status: 200, body: OK }];
    setup(completeProfile);
    await expect(pushToDirectory(USER, "upserted")).resolves.toBe(true);
    expect(fetchedUrls()).toEqual([WORKER, OLD_WEBHOOK]);
  });

  it("signs with DIRECTORY_WEBHOOK_SECRET while both secrets are set", async () => {
    vi.stubEnv("MARKETPLACE_WEBHOOK_SECRET", "old-secret");
    setup(completeProfile);
    await expect(pushToDirectory(USER, "upserted")).resolves.toBe(true);
    expect(sentSignature()).toBe(hmac("test-secret", sentBody()));
  });

  it("signs with DIRECTORY_WEBHOOK_SECRET when only it is set", async () => {
    setup(completeProfile);
    await expect(pushToDirectory(USER, "upserted")).resolves.toBe(true);
    expect(sentSignature()).toBe(hmac("test-secret", sentBody()));
  });

  it("skips and names both secret variables when neither is set", async () => {
    vi.stubEnv("DIRECTORY_WEBHOOK_SECRET", undefined);
    setup(completeProfile);
    await expect(pushToDirectory(USER, "upserted")).resolves.toBe(false);
    expect(fetch).not.toHaveBeenCalled();
    expect(console.warn).toHaveBeenCalledWith(
      "[directory] DIRECTORY_WEBHOOK_SECRET (or MARKETPLACE_WEBHOOK_SECRET) not configured — skipping push",
    );
    expect(syncLog()).toEqual([
      expect.objectContaining({
        status_code: 0,
        attempt: 0,
        response_body: "skipped: webhook secrets not configured",
      }),
    ]);
  });
});

describe("pushToDirectory: the web app route first, DIRECTORY_WEBHOOK_URL as fallback", () => {
  function headers(call: number): Record<string, string> {
    return (vi.mocked(fetch).mock.calls[call][1] as RequestInit).headers as Record<string, string>;
  }

  it("lists the web app route, then the configured edge function URL", () => {
    expect(WORKER_LISTING_PATH).toBe("/api/public/creators/directory-listing");
    expect(listingUrls({ DIRECTORY_WEBHOOK_URL: WEBHOOK })).toEqual([WORKER, WEBHOOK]);
    expect(listingUrls({})).toEqual([WORKER]);
    // A URL set to the route itself is not called twice.
    expect(listingUrls({ DIRECTORY_WEBHOOK_URL: WORKER })).toEqual([WORKER]);
    vi.stubEnv("SOKOSAUTI_SYNC_URL", undefined);
    expect(listingUrls({})).toEqual([
      "https://sokosauti.com/api/public/creators/directory-listing",
    ]);
    // An empty value counts as unset: the edge function stays reachable behind the route.
    vi.stubEnv("SOKOSAUTI_SYNC_URL", "");
    expect(listingUrls({ DIRECTORY_WEBHOOK_URL: WEBHOOK })).toEqual([
      "https://sokosauti.com/api/public/creators/directory-listing",
      WEBHOOK,
    ]);
  });

  it("pushes to the web app route and stops there when it answers", async () => {
    setup(completeProfile);
    await expect(pushToDirectory(USER, "upserted")).resolves.toBe(true);
    expect(fetchedUrls()).toEqual([WORKER]);
  });

  it("still pushes, to the web app route, with neither webhook URL set", async () => {
    vi.stubEnv("DIRECTORY_WEBHOOK_URL", undefined);
    setup(completeProfile);
    await expect(pushToDirectory(USER, "upserted")).resolves.toBe(true);
    expect(fetchedUrls()).toEqual([WORKER]);
    expect(console.warn).not.toHaveBeenCalled();
    expect(syncLog()).toEqual([expect.objectContaining({ status_code: 200, attempt: 1 })]);
  });

  it("falls back on the web app's HTML 404 with the same signed request, logging the answer that counted", async () => {
    replies[WORKER] = [{ status: 404, body: WORKER_404 }];
    replies[WEBHOOK] = [{ status: 200, body: OK }];
    setup(completeProfile);
    await expect(pushToDirectory(USER, "upserted")).resolves.toBe(true);
    expect(fetchedUrls()).toEqual([WORKER, WEBHOOK]);
    expect(sent[1]).toEqual(sent[0]);
    expect(headers(1)).toEqual(headers(0));
    expect(syncLog()).toEqual([expect.objectContaining({ status_code: 200, attempt: 1 })]);
  });

  it("does not fall back on an answer from the route, a 404 with a boolean ok included", async () => {
    skipRetryWaits();
    replies[WORKER] = Array.from({ length: 4 }, () => ({
      status: 404,
      body: JSON.stringify({ ok: false, error: "not_found" }),
    }));
    setup(completeProfile);
    await expect(pushToDirectory(USER, "upserted")).resolves.toBe(false);
    expect(fetchedUrls()).toEqual([WORKER, WORKER, WORKER, WORKER]);
    expect(syncLog().map((row) => row.status_code)).toEqual([404, 404, 404, 404]);
  });

  it("starts every retry at the route again", async () => {
    skipRetryWaits();
    replies[WORKER] = [
      { status: 500, body: "boom" },
      { status: 404, body: WORKER_404 },
      { status: 200, body: OK },
    ];
    replies[WEBHOOK] = [{ status: 503, body: "unavailable" }];
    setup(completeProfile);
    await expect(pushToDirectory(USER, "upserted")).resolves.toBe(true);
    expect(fetchedUrls()).toEqual([WORKER, WORKER, WEBHOOK, WORKER]);
    expect(syncLog()).toEqual([
      expect.objectContaining({ attempt: 1, status_code: 500 }),
      expect.objectContaining({ attempt: 2, status_code: 503 }),
      expect.objectContaining({ attempt: 3, status_code: 200 }),
    ]);
  });

  it("with no fallback URL, the route's 404 is the answer", async () => {
    skipRetryWaits();
    vi.stubEnv("DIRECTORY_WEBHOOK_URL", undefined);
    replies[WORKER] = Array.from({ length: 4 }, () => ({ status: 404, body: WORKER_404 }));
    setup(completeProfile);
    await expect(pushToDirectory(USER, "upserted")).resolves.toBe(false);
    expect(fetchedUrls()).toEqual([WORKER, WORKER, WORKER, WORKER]);
    expect(syncLog().map((row) => row.status_code)).toEqual([404, 404, 404, 404]);
  });
});
