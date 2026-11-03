// The inbound lifecycle webhook at /api/public/directory-collab: accepted only with a
// signature made with DIRECTORY_WEBHOOK_SECRET, refused as not configured without it.
import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/integrations/supabase/client.server", () => ({
  get supabaseAdmin(): never {
    throw new Error("these deliveries must not reach the database");
  },
}));

import { handleDirectoryCollabRequest } from "../../src/lib/directory-collab.server";
import { Route as DirectoryRoute } from "../../src/routes/api/public/directory-collab";

// Signed, but not JSON: the handler acks it without touching the database.
const BODY = "not json";
const sign = (secret: string) =>
  `sha256=${createHmac("sha256", secret).update(BODY).digest("hex")}`;

function request(signature: string | null): Request {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "X-SokoSauti-Timestamp": String(Date.now()),
  };
  if (signature !== null) headers["X-SokoSauti-Signature"] = signature;
  return new Request("https://creators.test/api/public/directory-collab", {
    method: "POST",
    headers,
    body: BODY,
  });
}

type PostHandler = (ctx: { request: Request }) => Promise<Response>;
function post(route: unknown): PostHandler {
  const options = (route as { options: { server: { handlers: { POST: PostHandler } } } }).options;
  return options.server.handlers.POST;
}

beforeEach(() => {
  vi.stubEnv("DIRECTORY_WEBHOOK_SECRET", undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("handleDirectoryCollabRequest: DIRECTORY_WEBHOOK_SECRET verifies", () => {
  it("accepts a delivery signed with the secret", async () => {
    vi.stubEnv("DIRECTORY_WEBHOOK_SECRET", "directory-secret");
    const res = await handleDirectoryCollabRequest(request(sign("directory-secret")));
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ ok: true, skipped: "unparseable body" });
  });

  it("rejects a wrong or missing signature with 401", async () => {
    vi.stubEnv("DIRECTORY_WEBHOOK_SECRET", "directory-secret");
    for (const signature of [sign("wrong-secret"), null]) {
      const res = await handleDirectoryCollabRequest(request(signature));
      expect(res.status).toBe(401);
      await expect(res.text()).resolves.toBe("invalid signature");
    }
  });

  it("answers 503 when the secret is not configured (empty counts as unset)", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    for (const secret of [undefined, ""]) {
      vi.stubEnv("DIRECTORY_WEBHOOK_SECRET", secret);
      const res = await handleDirectoryCollabRequest(request(sign("directory-secret")));
      expect(res.status).toBe(503);
      // Like any outage: the caller can't tell a missing setting apart (user-safe-errors C48).
      await expect(res.text()).resolves.toBe("Unavailable");
    }
    expect(log).toHaveBeenCalledWith(
      "[config] directory-collab: DIRECTORY_WEBHOOK_SECRET is not set",
    );
    log.mockRestore();
  });
});

describe("route: /api/public/directory-collab runs the handler", () => {
  it("answers POST exactly as the handler does", async () => {
    vi.stubEnv("DIRECTORY_WEBHOOK_SECRET", "directory-secret");
    for (const signature of [sign("directory-secret"), sign("wrong-secret")]) {
      const viaRoute = await post(DirectoryRoute)({ request: request(signature) });
      const direct = await handleDirectoryCollabRequest(request(signature));
      expect(viaRoute.status).toBe(direct.status);
      await expect(viaRoute.text()).resolves.toBe(await direct.text());
    }
  });
});
