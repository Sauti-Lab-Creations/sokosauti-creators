// Failures in the creator's terms (spec 5.8): every message, status and code we can meet maps to
// one code, and every code has its title, body and actions. Raw RLS or `account_suspended` text is
// never what the creator reads.
import { describe, expect, it, vi } from "vitest";
import {
  RETRYABLE,
  UPLOAD_ERROR_CODES,
  UploadError,
  blockCode,
  classifyError,
  failActionLabel,
  failureCopy,
  isTransient,
  type UploadErrorCode,
} from "../../src/lib/upload/errors";
import { storageError } from "../../src/lib/upload/transportXhr";
import { UserFacingError, toPublicError } from "../../src/lib/userFacingError";
import { collab } from "../create/fixtures";

const named = (name: string, message = name) => Object.assign(new Error(message), { name });
const withStatus = (status: number, message = "x") => Object.assign(new Error(message), { status });

describe("classifyError", () => {
  const cases: Array<[string, unknown, UploadErrorCode]> = [
    ["XHR network error", named("NetworkError", "Network error"), "network"],
    ["fetch failure", new TypeError("Failed to fetch"), "network"],
    ["Safari fetch failure", new TypeError("Load failed"), "network"],
    ["timeout", named("TimeoutError", "Upload timed out"), "network"],
    ["408", withStatus(408), "network"],
    ["429", withStatus(429), "network"],
    ["500", withStatus(500), "network"],
    [
      "503 from storage",
      storageError(400, '{"statusCode":"503","message":"Unavailable"}'),
      "network",
    ],
    ["413", withStatus(413), "too_large"],
    [
      "storage's own 413 under HTTP 400",
      storageError(
        400,
        '{"statusCode":"413","error":"Payload too large","message":"The object exceeded the maximum allowed size"}',
      ),
      "too_large",
    ],
    ["validation: too large", new Error("File is too large."), "too_large"],
    ["validation: image too large", new Error("Image must be under 25 MB."), "too_large"],
    [
      "validation: unsupported",
      new Error(
        "Unsupported file type. Only JPEG, PNG, GIF, WebP, HEIC, MP4, MOV, and WebM are allowed.",
      ),
      "bad_file",
    ],
    ["validation: mismatch", new Error("File type doesn't match its contents."), "bad_file"],
    ["validation: not found", new Error("Uploaded file not found"), "bad_file"],
    [
      "createPost: links",
      new Error("Links aren't allowed in captions. Please remove URLs and try again."),
      "moderation",
    ],
    ["suspended account", new Error('new row for relation "posts" account_suspended'), "suspended"],
    ["RLS code", Object.assign(new Error("permission denied"), { code: "42501" }), "suspended"],
    [
      "storage RLS",
      storageError(
        400,
        '{"statusCode":"403","error":"Unauthorized","message":"new row violates row-level security policy"}',
      ),
      "suspended",
    ],
    ["storage 403", withStatus(403, "Forbidden"), "suspended"],
    ["401", withStatus(401), "auth"],
    ["JWT expired", new Error("JWT expired"), "auth"],
    ["no session", new UploadError("auth", "No session"), "auth"],
    ["a refused booking check", new UploadError("unfunded"), "unfunded"],
    ["anything else", new Error("Something odd"), "unknown"],
    ["a 400 storage doesn't explain", withStatus(400, "Bad request"), "unknown"],
    [
      "a bug is not a network error",
      new TypeError("Cannot read properties of undefined"),
      "unknown",
    ],
  ];

  it.each(cases)("%s", (_name, error, code) => {
    expect(classifyError(error)).toBe(code);
  });

  it("a request with no answer while offline is offline", () => {
    expect(classifyError(new TypeError("Failed to fetch"), false)).toBe("offline");
    expect(classifyError(withStatus(503), false)).toBe("offline");
  });

  it("only no answer, 408, 429 and 5xx retry by themselves", () => {
    expect(isTransient(withStatus(408))).toBe(true);
    expect(isTransient(withStatus(500))).toBe(true);
    expect(isTransient(withStatus(400))).toBe(false);
    expect(isTransient(withStatus(403))).toBe(false);
    expect(isTransient(withStatus(413))).toBe(false);
    expect(isTransient(named("NetworkError"))).toBe(true);
  });

  it("every booking refusal stops the post: unfunded, a full format, or closed", () => {
    expect(blockCode("unfunded")).toBe("unfunded");
    expect(blockCode("type_full")).toBe("type_full");
    for (const reason of ["refunded", "released", "ended", "not_found", "unavailable"] as const) {
      expect(blockCode(reason)).toBe("booking_closed");
    }
  });

  it("maps createPost's booked-post refusals by their message", () => {
    const err = (message: string) => new Error(message);
    expect(classifyError(err("Uploads for this booking are closed. Nothing was posted."))).toBe(
      "booking_closed",
    );
    expect(
      classifyError(
        err("This booking already has every post of this kind it booked. Nothing was posted."),
      ),
    ).toBe("type_full");
    expect(classifyError(err("Brands must fund this campaign before you can upload."))).toBe(
      "unfunded",
    );
    expect(classifyError(err("This post uses a file that isn't yours."))).toBe("bad_file");
    // Couldn't reach SokoSauti: tried again by itself, like any request with no answer.
    expect(
      classifyError(
        err("We couldn't check your booking. Nothing was posted. Try again in a minute."),
      ),
    ).toBe("network");
    expect(
      classifyError(
        err("We couldn't check your booking. Nothing was posted. Try again in a minute."),
        false,
      ),
    ).toBe("offline");
  });
});

describe("every code has its copy and actions", () => {
  const ctx = { kind: "Reel" as const, photos: 0, collab: collab(), pct: 62, cellular: true };

  it.each(UPLOAD_ERROR_CODES.map((c) => [c]))("%s", (code) => {
    const copy = failureCopy(code, ctx);
    expect(copy.title).toBeTruthy();
    expect(copy.body).toBeTruthy();
    expect(copy.actions.length).toBeGreaterThan(0);
    for (const text of [copy.title, copy.body]) {
      expect(text).not.toMatch(/\{\w+\}|account_suspended|row-level|42501/);
    }
    for (const action of copy.actions) expect(failActionLabel(action, ctx)).toBeTruthy();
    expect(typeof RETRYABLE[code]).toBe("boolean");
  });

  it("a closed booking and a full format send the creator to Collabs", () => {
    expect(failureCopy("booking_closed", ctx)).toEqual({
      title: "Uploads for this booking are closed",
      body: "Safaricom's booking ended or was refunded. Nothing was posted.",
      actions: ["openCollabs", "stop"],
    });
    expect(failureCopy("type_full", ctx)).toEqual({
      title: "Safaricom already has every video they booked",
      body: "Nothing was posted. Check the booking in Collabs.",
      actions: ["openCollabs", "stop"],
    });
  });

  it("matches the spec's table", () => {
    expect(failureCopy("network", ctx)).toEqual({
      title: "Your video isn't posted yet",
      body: "The connection dropped at 62%. We'll keep trying while SokoSauti is open.",
      actions: ["retry", "retryWifi", "stop"],
    });
    expect(failureCopy("network", { ...ctx, cellular: false }).actions).toEqual(["retry", "stop"]);
    expect(failureCopy("too_large", ctx).body).toBe(
      "SokoSauti takes videos up to 500 MB. Export a smaller version (1080p) and try again.",
    );
    expect(failureCopy("unfunded", ctx)).toEqual({
      title: "Safaricom hasn't funded this booking yet",
      body: "Nothing was posted. You can deliver once it's paid.",
      actions: ["openCollabs", "stop"],
    });
    expect(failureCopy("relay", ctx)).toEqual({
      title: "Posted, but not sent to Safaricom",
      body: "Send it to complete the booking.",
      actions: ["sendAgain"],
    });
    expect(failureCopy("killed", { ...ctx, kind: "Video" })).toEqual({
      // Stored Video is a Reels-tab "reel" since 1 Nov 2026.
      title: "Your reel wasn't posted",
      body: "SokoSauti was closed before it finished. Choose the reel again and we'll keep your caption.",
      actions: ["chooseAgain", "discard"],
    });
    expect(failActionLabel("chooseAgain", { kind: "Video" })).toBe("Choose reel again");
    expect(failActionLabel("chooseAgain", { kind: "Reel" })).toBe("Choose video again");
    // "Save it as MP4" is for a video; a photo gets photo advice (a fix to the spec's 5.8 copy).
    expect(failureCopy("bad_file", ctx).body).toBe(
      "SokoSauti couldn't read this video. Save it as MP4 in your editor and try again.",
    );
    expect(failureCopy("bad_file", { ...ctx, kind: "Video" }).body).toBe(
      "SokoSauti couldn't read this reel. Save it as MP4 in your editor and try again.",
    );
    expect(failureCopy("bad_file", { ...ctx, kind: "Photo", photos: 1 }).body).toBe(
      "SokoSauti couldn't read this photo. Save it as a JPG, or choose another photo.",
    );
    expect(failureCopy("network", { ...ctx, kind: "Photo", photos: 4 }).title).toBe(
      "Your 4 photos aren't posted yet",
    );
    expect(failureCopy("killed", { ...ctx, kind: "Photo", photos: 4 })).toMatchObject({
      title: "Your 4 photos weren't posted",
      body: "SokoSauti was closed before it finished. Choose the photos again and we'll keep your caption.",
    });
    expect(failActionLabel("chooseAgain", { kind: "Photo", photos: 4 })).toBe(
      "Choose photos again",
    );
  });

  it("a post that may be live (createPost sent) is never chosen again: Discard asks the server", () => {
    const sent = { ...ctx, sent: true };
    expect(failureCopy("killed", sent)).toEqual({
      title: "Checking whether your video posted…",
      body: "SokoSauti was closed while it was posting. We'll check as soon as you're back online.",
      actions: ["discard"],
    });
    expect(failureCopy("killed", { ...sent, kind: "Photo", photos: 3 }).title).toBe(
      "Checking whether your 3 photos posted…",
    );
    expect(failureCopy("too_large", sent).actions).toEqual(["discard"]);
    expect(failureCopy("bad_file", sent).actions).toEqual(["discard"]);
  });

  it("another account's post is only discarded, never retried", () => {
    expect(failureCopy("other_account", ctx)).toEqual({
      title: "This post is from another account",
      body: "It was started before a different account signed in on this phone, so it wasn't posted.",
      actions: ["discard"],
    });
    expect(RETRYABLE.other_account).toBe(false);
  });

  it("retryable: network, offline, auth, unknown and the copy path's two; the rest need another action", () => {
    const retryable = UPLOAD_ERROR_CODES.filter((c) => RETRYABLE[c]);
    expect(retryable).toEqual([
      "network",
      "offline",
      "auth",
      "unknown",
      "edit_failed",
      "edit_space",
    ]);
  });

  it("the copy path (create-v3 5.11): Try again or Discard, with what to free on a full phone", () => {
    const base = { kind: "Reel" as const, photos: 0, collab: null, pct: 4, cellular: false };
    expect(failureCopy("edit_failed", base)).toEqual({
      title: "Couldn't trim your video",
      body: "Try again. If it keeps failing, choose the video again.",
      actions: ["tryAgain", "discard"],
    });
    expect(failureCopy("edit_failed", { ...base, edit: { muteOnly: true } }).title).toBe(
      "Couldn't turn off your video's sound",
    );
    expect(
      failureCopy("edit_space", { ...base, edit: { muteOnly: false, need: 74_000_000 } }),
    ).toEqual({
      title: "Couldn't trim your video",
      body: "Not enough space on your phone to prepare this video. Free up 74 MB and try again.",
      actions: ["tryAgain", "discard"],
    });
    // A tiny or unknown shortfall still names a size.
    expect(failureCopy("edit_space", base).body).toContain("Free up 1 MB");
    expect(failActionLabel("tryAgain", { kind: "Reel" })).toBe("Try again");
  });
});

// user-safe-errors 5B.2: a server function's technical error reaches the phone replaced by the
// sentence for its kind (sanitizeServerFnErrors); the tray still picks the same code.
describe("classifyError after the server replaced a technical error", () => {
  const sanitised = (raw: unknown) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const out = toPublicError(raw);
    log.mockRestore();
    return out;
  };

  it("keeps the codes the raw errors had", () => {
    const pg = (message: string, code: string) => Object.assign(new Error(message), { code });
    expect(classifyError(sanitised(pg("account_suspended", "P0001")))).toBe("suspended");
    expect(
      classifyError(
        sanitised(pg('new row violates row-level security policy for table "posts"', "42501")),
      ),
    ).toBe("suspended");
    expect(classifyError(sanitised(new Error("Unauthorized: Invalid token")))).toBe("auth");
    expect(
      classifyError(sanitised(new Error("The object exceeded the maximum allowed size"))),
    ).toBe("too_large");
    expect(classifyError(sanitised(new Error("boom")))).toBe("unknown");
  });

  it("our own refusals keep their words, so they keep their codes", () => {
    expect(
      classifyError(
        new UserFacingError(
          "Links aren't allowed in captions. Please remove URLs and try again.",
          "invalid",
        ),
      ),
    ).toBe("moderation");
    expect(classifyError(new UserFacingError("File is too large.", "too_large"))).toBe("too_large");
    expect(
      classifyError(
        new UserFacingError(
          "Uploads for this booking are closed. Nothing was posted.",
          "booking_closed",
        ),
      ),
    ).toBe("booking_closed");
  });
});
