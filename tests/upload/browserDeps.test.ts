// The upload manager's browser dependencies (src/lib/upload/browserDeps.ts) against a fake
// Supabase auth: a session whose refresh got no answer is not a sign-out, and a refreshed session
// counts as signed in.
import { AuthApiError, AuthRetryableFetchError } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { classifyError } from "../../src/lib/upload/errors";

type Listener = (event: string, session: { user: { id: string } } | null) => void;

const auth = vi.hoisted(() => ({
  result: { data: { session: null as { user: { id: string } } | null }, error: null as unknown },
  listeners: [] as Array<(event: string, session: { user: { id: string } } | null) => void>,
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getSession: async () => auth.result,
      onAuthStateChange: (cb: Listener) => {
        auth.listeners.push(cb);
        return { data: { subscription: { unsubscribe: () => {} } } };
      },
    },
    storage: { from: () => ({}) },
  },
}));

const { browserUploadDeps } = await import("../../src/lib/upload/browserDeps");

beforeEach(() => {
  auth.result = { data: { session: null }, error: null };
  auth.listeners = [];
});

describe("reading the session for a post", () => {
  it("the signed-in creator's id, or null once signed out", async () => {
    const deps = browserUploadDeps();
    auth.result = { data: { session: { user: { id: "user-1" } } }, error: null };
    await expect(deps.userId()).resolves.toBe("user-1");
    auth.result = { data: { session: null }, error: null };
    await expect(deps.userId()).resolves.toBeNull();
    // A refresh the server refused: the session really ended.
    auth.result = {
      data: { session: null },
      error: new AuthApiError("Invalid Refresh Token", 400, "x"),
    };
    await expect(deps.userId()).resolves.toBeNull();
  });

  it("a refresh that got no answer rejects like a request that got none, not as a sign-out", async () => {
    const deps = browserUploadDeps();
    auth.result = {
      data: { session: null },
      error: new AuthRetryableFetchError("Failed to fetch", 0),
    };
    const e = await deps.userId().then(
      () => null,
      (err: unknown) => err,
    );
    expect(classifyError(e, false)).toBe("offline");
    expect(classifyError(e, true)).toBe("network");
  });

  it("a refreshed session counts as a sign-in, so a summary waiting for it comes back", () => {
    const deps = browserUploadDeps();
    const seen: string[] = [];
    deps.onSignedIn?.((id) => seen.push(id));
    const session = { user: { id: "user-1" } };
    auth.listeners.forEach((l) => l("TOKEN_REFRESHED", session));
    auth.listeners.forEach((l) => l("SIGNED_IN", session));
    auth.listeners.forEach((l) => l("INITIAL_SESSION", session));
    auth.listeners.forEach((l) => l("SIGNED_OUT", null));
    expect(seen).toEqual(["user-1", "user-1"]);
  });
});
