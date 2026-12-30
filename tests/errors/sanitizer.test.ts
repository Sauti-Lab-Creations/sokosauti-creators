// The server-function boundary for errors (user-safe-errors POLICY 2B and 5B.1): what a thrown error
// becomes before TanStack serialises it, and what the browser gets back. Serialised here the way
// TanStack's server-functions handler does it: seroval's toCrossJSONAsync with the serialization
// adapters first, then the router's default plugins (whose ShallowErrorPlugin keeps a plain
// Error's message only).
import { describe, expect, it, vi } from "vitest";
import { fromCrossJSON, toCrossJSONAsync } from "seroval";
import { defaultSerovalDeserializerPlugins } from "@tanstack/router-core/ssr/server";
import { makeSerovalPlugin } from "@tanstack/router-core/ssr/client";
import { z } from "zod";

import {
  UserFacingError,
  errorCopy,
  errorKind,
  isUserFacingError,
  kindSentence,
  toPublicError,
  userFacingMessage,
} from "../../src/lib/userFacingError";
import { sanitizeServerFnErrors, userFacingErrorAdapter } from "../../src/lib/serverFnErrors";

const plugins = [makeSerovalPlugin(userFacingErrorAdapter), ...defaultSerovalDeserializerPlugins];

/** The JSON the browser receives for a server function that threw `error`, and what it rebuilds. */
async function overTheWire(error: unknown): Promise<{ json: string; back: unknown }> {
  const json = JSON.stringify(
    await toCrossJSONAsync({ result: undefined, error, context: {} }, { refs: new Map(), plugins }),
  );
  const back = (fromCrossJSON(JSON.parse(json), { refs: new Map(), plugins }) as { error: unknown })
    .error;
  return { json, back };
}

const LEAKS = [
  '"stack"',
  '"details"',
  '"hint"',
  "Supabase",
  "PGRST",
  "_KEY",
  "Unauthorized",
  "Lovable",
  "row-level",
  "profiles",
  "fetch failed",
  "Relay ",
  "too_big",
  "42501",
];

function postgrestError(message: string, code: string) {
  return Object.assign(new Error(message), {
    name: "PostgrestError",
    code,
    details: "Failing row contains (…)",
    hint: "Check the policy on table profiles",
  });
}

function zodError() {
  const r = z.object({ body: z.string().max(5) }).safeParse({ body: "much too long" });
  if (r.success) throw new Error("expected a ZodError");
  return r.error;
}

class RelayErrorLike extends Error {
  readonly status = 502;
  readonly code = null;
  readonly retryable = true;
  constructor() {
    super("Relay booking.update_status failed: HTTP 502");
    this.name = "RelayError";
  }
}

describe("toPublicError: technical errors become the sentence for their kind", () => {
  const cases: Array<[string, unknown, keyof typeof errorCopy.en]> = [
    [
      "an RLS refusal (PostgrestError)",
      postgrestError('new row violates row-level security policy for table "profiles"', "42501"),
      "forbidden",
    ],
    [
      "a unique violation",
      postgrestError(
        'duplicate key value violates unique constraint "profiles_handle_key"',
        "23505",
      ),
      "conflict",
    ],
    ["the 0018 suspension trigger", postgrestError("account_suspended", "P0001"), "suspended"],
    ["a ZodError (its message is the issues as JSON)", zodError(), "invalid"],
    ["an expired session", new Error("Unauthorized: Invalid token"), "session"],
    [
      "a request without a session",
      new Error("Unauthorized: No authorization header provided"),
      "session",
    ],
    [
      "a missing setting",
      new Error(
        "Missing Supabase environment variable(s): SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY. Set them as Worker secrets (.dev.vars for a local Worker).",
      ),
      "unavailable",
    ],
    ["a relay failure", new RelayErrorLike(), "unavailable"],
    ["a server-side fetch failure", new TypeError("fetch failed"), "unavailable"],
    ["a missing payment key", new Error("PAYSTACK_SECRET_KEY is not configured"), "unavailable"],
    ["a string", "boom", "unavailable"],
  ];

  for (const [label, error, kind] of cases) {
    it(`${label} → ${kind}`, async () => {
      const log = vi.spyOn(console, "error").mockImplementation(() => {});
      const out = toPublicError(error, "test");
      expect(log).toHaveBeenCalledWith("[test]", error);
      log.mockRestore();

      expect(isUserFacingError(out)).toBe(true);
      const e = out as UserFacingError;
      expect(e.message).toBe(kindSentence(kind));
      expect(e.code).toBe(kind);
      expect(e.userFacing).toBe(false);
      expect(Object.getOwnPropertyNames(e)).not.toContain("stack");

      const { json, back } = await overTheWire(out);
      for (const word of LEAKS) expect(json).not.toContain(word);
      expect(back).toBeInstanceOf(UserFacingError);
      expect((back as UserFacingError).message).toBe(kindSentence(kind));
      expect((back as UserFacingError).code).toBe(kind);
      expect((back as UserFacingError).userFacing).toBe(false);
    });
  }

  it("without the sanitiser the raw message would reach the browser (what this fixes)", async () => {
    const raw = postgrestError(
      'new row violates row-level security policy for table "profiles"',
      "42501",
    );
    const { json } = await overTheWire(raw);
    expect(json).toContain("row-level security");
  });
});

describe("our own sentences pass unchanged", () => {
  it("a UserFacingError keeps its message and code across the wire", async () => {
    const mine = new UserFacingError("That username is taken. Try another.", "conflict");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(toPublicError(mine)).toBe(mine);
    expect(log).not.toHaveBeenCalled();
    log.mockRestore();
    const { json, back } = await overTheWire(mine);
    expect(json).not.toContain('"stack"');
    expect(back).toBeInstanceOf(UserFacingError);
    expect((back as UserFacingError).message).toBe("That username is taken. Try another.");
    expect((back as UserFacingError).code).toBe("conflict");
    expect((back as UserFacingError).userFacing).toBe(true);
  });

  it("a subclass crosses as a UserFacingError with its code", async () => {
    class Refusal extends UserFacingError {
      constructor() {
        super("Uploads for this booking are closed. Nothing was posted.", "booking_closed");
        this.name = "Refusal";
      }
    }
    const { back } = await overTheWire(toPublicError(new Refusal()));
    expect(back).toBeInstanceOf(UserFacingError);
    expect((back as UserFacingError).code).toBe("booking_closed");
    expect((back as UserFacingError).message).toBe(
      "Uploads for this booking are closed. Nothing was posted.",
    );
  });
});

describe("control flow passes untouched", () => {
  it("a redirect or any Response", () => {
    const res = new Response(null, { status: 307, headers: { Location: "/auth" } });
    expect(toPublicError(res)).toBe(res);
  });
  it("a notFound()", () => {
    const nf = { isNotFound: true, routeId: "__root__" };
    expect(toPublicError(nf)).toBe(nf);
  });
});

describe("sanitizeServerFnErrors (global function middleware)", () => {
  type ServerFn = (ctx: { next: () => Promise<unknown> }) => Promise<unknown>;
  const server = (sanitizeServerFnErrors as unknown as { options: { server: ServerFn } }).options
    .server;

  it("replaces a technical throw from anything after it", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(
      server({
        next: async () => {
          throw new Error("Unauthorized: Invalid token");
        },
      }),
    ).rejects.toMatchObject({ message: kindSentence("session"), code: "session" });
    expect(log).toHaveBeenCalledWith("[serverfn]", expect.any(Error));
    log.mockRestore();
  });

  it("lets our sentence and a redirect through, and a result untouched", async () => {
    const mine = new UserFacingError("Couldn't send message", "unavailable");
    await expect(server({ next: async () => Promise.reject(mine) })).rejects.toBe(mine);
    const res = new Response(null, { status: 307 });
    await expect(server({ next: async () => Promise.reject(res) })).rejects.toBe(res);
    const ok = { result: 1 };
    await expect(server({ next: async () => ok })).resolves.toBe(ok);
  });
});

describe("userFacingMessage (browser)", () => {
  it("shows our sentence", () => {
    expect(userFacingMessage(new UserFacingError("Links aren't allowed in comments."), "x")).toBe(
      "Links aren't allowed in comments.",
    );
  });
  it("shows the kind sentence when it says what to do, else the surface's fallback", () => {
    const replaced = (kind: string) => new UserFacingError("ignored", kind, false);
    expect(userFacingMessage(replaced("session"), "Couldn't save.")).toBe(kindSentence("session"));
    expect(userFacingMessage(replaced("invalid"), "Couldn't save.")).toBe(kindSentence("invalid"));
    expect(userFacingMessage(replaced("suspended"), "Couldn't save.")).toBe(
      kindSentence("suspended"),
    );
    expect(userFacingMessage(replaced("unavailable"), "Couldn't save.")).toBe("Couldn't save.");
  });
  it("never shows a technical message", () => {
    const raw = [
      new Error('new row violates row-level security policy for table "profiles"'),
      new Error("Bucket not found"),
      new Error("<!doctype html><title>500</title>"),
      new Error("Relay rate_card.upsert failed: HTTP 502"),
      Object.assign(new Error("Unauthorized: Invalid token"), { name: "UserFacingErrorish" }),
      "a string",
      null,
    ];
    for (const e of raw) expect(userFacingMessage(e, "Couldn't save.")).toBe("Couldn't save.");
  });
  it("names a dropped connection", () => {
    expect(userFacingMessage(new TypeError("Failed to fetch"), "x")).toBe(kindSentence("network"));
    expect(userFacingMessage(new TypeError("Load failed"), "x")).toBe(kindSentence("network"));
  });
});

describe("errorKind", () => {
  it("reads statuses", () => {
    const s = (status: number) => Object.assign(new Error("x"), { status });
    expect(errorKind(s(0))).toBe("network");
    expect(errorKind(s(401))).toBe("session");
    expect(errorKind(s(403))).toBe("forbidden");
    expect(errorKind(s(404))).toBe("not_found");
    expect(errorKind(s(409))).toBe("conflict");
    expect(errorKind(s(413))).toBe("too_large");
    expect(errorKind(s(422))).toBe("invalid");
    expect(errorKind(s(429))).toBe("rate_limited");
    expect(errorKind(s(503))).toBe("unavailable");
    expect(errorKind(Object.assign(new Error("x"), { statusCode: "413" }))).toBe("too_large");
  });
  it("never reads a relay failure's status as the person's own (it is our outage)", () => {
    for (const status of [401, 403, 404, 409, 429, 502]) {
      const relay = Object.assign(new Error(`Relay booking.update_status failed: HTTP ${status}`), {
        name: "RelayError",
        status,
      });
      expect(errorKind(relay), String(status)).toBe("unavailable");
    }
  });
  it("reads a UserFacingError's code", () => {
    expect(errorKind(new UserFacingError("x", "suspended"))).toBe("suspended");
    expect(errorKind(new UserFacingError("x", "booking_closed"))).toBe("unknown");
  });
});

describe("the copy", () => {
  it("has a sentence and a Swahili draft for every kind, with no technical words", () => {
    for (const [kind, text] of Object.entries(errorCopy.en)) {
      expect(errorCopy.sw?.[kind as keyof typeof errorCopy.en]).toBeTruthy();
      expect(text).toMatch(/^[A-Z].*[.]$/);
      expect(text).not.toMatch(/Supabase|Paystack|Lovable|_KEY|token|HTTP|\(\d{3}\)|[a-z]+_[a-z]+/);
    }
  });
});

describe("the app's own refusals pass the boundary word for word", () => {
  it("ReportError, AccountDeletionError and BookingRefusal are UserFacingErrors", async () => {
    const { ReportError } = await import("../../src/lib/reports.server");
    const { AccountDeletionError } = await import("../../src/lib/account-deletion.server");
    const { BookingRefusal, REFUSAL_MESSAGE } = await import("../../src/lib/booked-posts.server");
    const refusals: Array<[UserFacingError, string]> = [
      [new ReportError("Choose what you are reporting."), "Choose what you are reporting."],
      [
        new AccountDeletionError(
          409,
          "Your account can't be deleted while a payout is on its way.",
          {
            subscriptionCancelled: false,
            subscriptionMayHaveStopped: false,
            dataDeleted: false,
            accountDeleted: false,
          },
        ),
        "Your account can't be deleted while a payout is on its way.",
      ],
      [new BookingRefusal("type_full"), REFUSAL_MESSAGE.type_full],
    ];
    for (const [error, words] of refusals) {
      expect(error).toBeInstanceOf(UserFacingError);
      expect(toPublicError(error)).toBe(error);
      const { back } = await overTheWire(error);
      expect((back as UserFacingError).message).toBe(words);
      expect(userFacingMessage(back, "fallback")).toBe(words);
    }
    const { back } = await overTheWire(new BookingRefusal("unfunded"));
    expect((back as UserFacingError).code).toBe("unfunded");
  });

  it("the Collabs sentences the page compares word for word", async () => {
    const { TERMS_OUTDATED, SHEET_CHANGED, LICENCE_REQUIRED } =
      await import("../../src/lib/collab.shared");
    for (const words of [TERMS_OUTDATED(), SHEET_CHANGED, LICENCE_REQUIRED]) {
      const { back } = await overTheWire(new UserFacingError(words, "refused"));
      expect((back as Error).message).toBe(words);
    }
  });

  it("the sign-in words the sign-in page reads", async () => {
    const { back } = await overTheWire(
      new UserFacingError("Incorrect username or password", "credentials"),
    );
    expect(back).toMatchObject({ message: "Incorrect username or password", code: "credentials" });
  });
});

describe("src/start.ts", () => {
  it("registers the sanitiser after the auth attacher and the adapter", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync(new URL("../../src/start.ts", import.meta.url), "utf8");
    expect(src).toMatch(/functionMiddleware:\s*\[attachSupabaseAuth,\s*sanitizeServerFnErrors\]/);
    expect(src).toMatch(/serializationAdapters:\s*\[userFacingErrorAdapter\]/);
  });
});
