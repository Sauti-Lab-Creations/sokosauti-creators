// Edit caption's refusals across the error boundary (user-safe-errors review R1). updatePostCaption
// (create-v3 3.7, merged from main) answers each refusal with a code the Edit caption sheet picks its
// words by. Every error a server function throws passes sanitizeServerFnErrors (toPublicError), and
// only a UserFacingError keeps its code on the wire (userFacingErrorAdapter). Here each code is
// produced the way the server meets it, sent through the boundary (toPublicError) and over the wire with the real
// seroval plugin list, and read back by captionEditCode: a locked paid partnership must still say
// whose booking locks it, a deleted post must still close the sheet, and none of the database's
// words may cross.
import { fromCrossJSON, toCrossJSONAsync } from "seroval";
import { defaultSerovalDeserializerPlugins } from "@tanstack/router-core/ssr/server";
import { makeSerovalPlugin } from "@tanstack/router-core/ssr/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

const updateCaptionForUser = vi.fn();

vi.mock("@tanstack/react-start", () => ({
  // The boundary's own function, so the test runs it as the global middleware does.
  createMiddleware: () => ({
    server: (fn: (a: { next: () => Promise<unknown> }) => Promise<unknown>) => ({ run: fn }),
  }),
  createServerFn: () => {
    let validate = (d: unknown) => d;
    const builder = {
      middleware: () => builder,
      inputValidator: (v: (d: unknown) => unknown) => {
        validate = v;
        return builder;
      },
      handler:
        (fn: (a: { data: unknown; context: unknown }) => unknown) =>
        (arg: { data?: unknown; context: unknown }) =>
          fn({ data: validate(arg.data), context: arg.context }),
    };
    return builder;
  },
}));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("@/lib/posts.server", async (original) => ({
  ...(await original<typeof import("../../src/lib/posts.server")>()),
  updateCaptionForUser: (...args: unknown[]) => updateCaptionForUser(...args),
}));

const { updatePostCaption } = await import("../../src/lib/posts.functions");
const { LINKS_NOT_ALLOWED } = await import("../../src/lib/posts.server");
const { CAPTION_ERROR_MESSAGE, captionEditCode } = await import("../../src/lib/posts.shared");
const { captionErrorLine } = await import("../../src/components/posts/captionEdit");
const { isUserFacingError } = await import("../../src/lib/userFacingError");
const { sanitizeServerFnErrors, userFacingErrorAdapter } =
  await import("../../src/lib/serverFnErrors");
const boundary = sanitizeServerFnErrors as unknown as {
  run: (a: { next: () => Promise<unknown> }) => Promise<unknown>;
};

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

/** A Postgres error the way supabase-js hands it back, with the database's own words. */
const postgrest = (message: string, code: string) =>
  Object.assign(new Error(message), {
    name: "PostgrestError",
    code,
    details: "Failing row contains (…)",
    hint: "Check the trigger on table posts",
  });

const POST = "aaaaaaaa-0000-4000-8000-000000000001";
const ME = "11111111-1111-4111-8111-111111111111";

/** What the phone gets when updateCaptionForUser threw `raw`. */
async function savedCaption(raw: unknown): Promise<{ json: string; back: unknown }> {
  updateCaptionForUser.mockRejectedValueOnce(raw);
  let thrown: unknown;
  try {
    // sanitizeServerFnErrors (toPublicError) around the server function, as src/start.ts has it.
    await boundary.run({
      next: () =>
        (updatePostCaption as unknown as (a: unknown) => Promise<unknown>)({
          data: { post_id: POST, caption: "new words" },
          context: { supabase: {}, userId: ME },
        }),
    });
  } catch (e) {
    thrown = e;
  }
  expect(thrown).toBeDefined();
  return overTheWire(thrown);
}

beforeEach(() => {
  updateCaptionForUser.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("updatePostCaption's refusals keep their code over the wire", () => {
  // Each refusal as updateCaptionForUser meets it: its own throws, 0021's trigger and 0019's guard.
  const cases: Array<[string, unknown, string]> = [
    ["links", new Error(LINKS_NOT_ALLOWED), "links"],
    ["gone", new Error("gone"), "gone"],
    ["not_authorized", new Error("not_authorized"), "not_authorized"],
    ["account_suspended (the server's check)", new Error("account_suspended"), "account_suspended"],
    [
      "account_suspended (0019's guard)",
      postgrest("account_suspended", "42501"),
      "account_suspended",
    ],
    [
      "booked_post_locked (0021's trigger)",
      postgrest("booked_post_locked", "P0001"),
      "booked_post_locked",
    ],
    [
      "failed (any other database error)",
      postgrest('relation "posts" is locked by process 4242', "55P03"),
      "failed",
    ],
  ];

  it.each(cases)("%s", async (_name, raw, code) => {
    const { json, back } = await savedCaption(raw);
    expect(isUserFacingError(back)).toBe(true);
    expect((back as { code: string }).code).toBe(code);
    expect((back as { message: string }).message).toBe(
      CAPTION_ERROR_MESSAGE[code as keyof typeof CAPTION_ERROR_MESSAGE],
    );
    expect(captionEditCode(back)).toBe(code);
    // Nothing of the database's answer crosses.
    for (const leak of ['"stack"', '"details"', '"hint"', "P0001", "42501", "55P03", "process"]) {
      expect(json).not.toContain(leak);
    }
  });

  it("the sheet shows each refusal's own line, as it did before the boundary", async () => {
    const line = async (raw: unknown) =>
      captionErrorLine(captionEditCode((await savedCaption(raw)).back), "@kilimofresh");
    expect(await line(postgrest("booked_post_locked", "P0001"))).toBe(
      "Captions of paid partnership posts can't change while @kilimofresh's booking is open.",
    );
    expect(await line(new Error("account_suspended"))).toBe(
      "Your account is restricted, so captions can't be changed right now.",
    );
    expect(await line(new Error("not_authorized"))).toBe("This post isn't yours to edit.");
    // A link is the field's own line, and gone closes the sheet: no line under the caption.
    expect(await line(new Error(LINKS_NOT_ALLOWED))).toBeNull();
    expect(await line(new Error("gone"))).toBeNull();
    expect(await line(postgrest("could not serialize access", "40001"))).toBe(
      "Couldn't save your caption. Check your connection and try again.",
    );
  });

  it("a failure the server didn't expect is logged with its cause", async () => {
    const cause = postgrest("could not serialize access", "40001");
    await savedCaption(cause);
    expect(console.error).toHaveBeenCalledWith("updatePostCaption failed", POST, cause);
  });
});

describe("captionEditCode", () => {
  it("reads a known code first, then the words", () => {
    expect(captionEditCode({ code: "booked_post_locked", message: "anything" })).toBe(
      "booked_post_locked",
    );
    expect(captionEditCode({ code: "gone", message: "This post isn't available." })).toBe("gone");
    // A code it doesn't know (a Postgres code, a kind) falls back to the words.
    expect(captionEditCode({ code: "P0001", message: "booked_post_locked" })).toBe(
      "booked_post_locked",
    );
    expect(captionEditCode({ code: "unavailable", message: "Something went wrong" })).toBe(
      "failed",
    );
  });

  it("every sentence is ours: no code, status or supplier in it", () => {
    for (const sentence of Object.values(CAPTION_ERROR_MESSAGE)) {
      expect(sentence).toMatch(/^[A-Z].*\.$/);
      expect(sentence).not.toMatch(/_|\d{3}|supabase|postgres|lovable/i);
    }
  });
});
