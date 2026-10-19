// The inbound lifecycle webhook during stage 1 of the rename: served at
// /api/public/directory-collab and at the old /api/public/marketplace-collab by one
// handler, which accepts a signature made with either secret.
import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/integrations/supabase/client.server", () => ({
  get supabaseAdmin(): never {
    throw new Error("these deliveries must not reach the database");
  },
}));

import { handleDirectoryCollabRequest } from "../../src/lib/directory-collab.server";
import { Route as DirectoryRoute } from "../../src/routes/api/public/directory-collab";
import { Route as MarketplaceRoute } from "../../src/routes/api/public/marketplace-collab";

// Signed, but not JSON: the handler acks it without touching the database.
const BODY = "not json";
const sign = (secret: string) =>
  `sha256=${createHmac("sha256", secret).update(BODY).digest("hex")}`;

function request(signature: string | null, path = "/api/public/directory-collab"): Request {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "X-SokoSauti-Timestamp": String(Date.now()),
  };
  if (signature !== null) headers["X-SokoSauti-Signature"] = signature;
  return new Request(`https://creators.test${path}`, { method: "POST", headers, body: BODY });
}

type PostHandler = (ctx: { request: Request }) => Promise<Response>;
function post(route: unknown): PostHandler {
  const options = (route as { options: { server: { handlers: { POST: PostHandler } } } }).options;
  return options.server.handlers.POST;
}

beforeEach(() => {
  vi.stubEnv("DIRECTORY_WEBHOOK_SECRET", undefined);
  vi.stubEnv("MARKETPLACE_WEBHOOK_SECRET", undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("handleDirectoryCollabRequest: either secret verifies", () => {
  it("accepts a delivery signed with the new secret", async () => {
    vi.stubEnv("DIRECTORY_WEBHOOK_SECRET", "new-secret");
    vi.stubEnv("MARKETPLACE_WEBHOOK_SECRET", "old-secret");
    const res = await handleDirectoryCollabRequest(request(sign("new-secret")));
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ ok: true, skipped: "unparseable body" });
  });

  it("accepts a delivery signed with the old secret", async () => {
    vi.stubEnv("DIRECTORY_WEBHOOK_SECRET", "new-secret");
    vi.stubEnv("MARKETPLACE_WEBHOOK_SECRET", "old-secret");
    const res = await handleDirectoryCollabRequest(request(sign("old-secret")));
    expect(res.status).toBe(200);
  });

  it("accepts the old secret when it is the only one configured", async () => {
    vi.stubEnv("MARKETPLACE_WEBHOOK_SECRET", "old-secret");
    const res = await handleDirectoryCollabRequest(request(sign("old-secret")));
    expect(res.status).toBe(200);
  });

  it("rejects a wrong or missing signature with 401", async () => {
    vi.stubEnv("DIRECTORY_WEBHOOK_SECRET", "new-secret");
    vi.stubEnv("MARKETPLACE_WEBHOOK_SECRET", "old-secret");
    for (const signature of [sign("wrong-secret"), null]) {
      const res = await handleDirectoryCollabRequest(request(signature));
      expect(res.status).toBe(401);
      await expect(res.text()).resolves.toBe("invalid signature");
    }
  });

  it("answers 503 as before when neither secret is configured", async () => {
    const res = await handleDirectoryCollabRequest(request(sign("new-secret")));
    expect(res.status).toBe(503);
    await expect(res.text()).resolves.toBe("not configured");
  });
});

describe("routes: the new path and the old alias run the same handler", () => {
  it("serves POST at both paths with identical answers", async () => {
    vi.stubEnv("DIRECTORY_WEBHOOK_SECRET", "new-secret");
    const legacyPath = "/api/public/marketplace-collab";
    for (const signature of [sign("new-secret"), sign("wrong-secret")]) {
      const fresh = await post(DirectoryRoute)({ request: request(signature) });
      const legacy = await post(MarketplaceRoute)({ request: request(signature, legacyPath) });
      expect(legacy.status).toBe(fresh.status);
      await expect(legacy.text()).resolves.toBe(await fresh.text());
    }
  });
});
