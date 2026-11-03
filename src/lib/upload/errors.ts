// Why a post didn't go up, in the creator's terms (spec 5.8). Every storage, validation, server and
// network error maps to one code; each code has its own copy and actions in the tray, so raw RLS or
// `account_suspended` text is never shown.
import { brandOf, collabLiveUnsent, collabUnfundedFailure } from "@/components/create/collabLabels";
import { formatSize, kindNoun } from "@/components/create/copy";
import type { CollabContext, DeliverableBlock, PostKind } from "@/components/create/types";
import { kindPlural, t } from "@/components/upload/copy";
import { MAX_VIDEO_LABEL } from "@/lib/media/limits";
import { isUserFacingError } from "@/lib/userFacingError";

export type UploadErrorCode =
  | "network"
  | "offline"
  | "too_large"
  | "bad_file"
  | "moderation"
  | "suspended"
  | "auth"
  | "unfunded"
  /** The booking was refunded, settled, ended or can't be found: nothing was posted. */
  | "booking_closed"
  /** The brand already has every post of this format it booked: nothing was posted. */
  | "type_full"
  | "relay"
  | "unknown"
  /** The app was closed before the post finished (5.10): the files are gone from memory. */
  | "killed"
  /**
   * Another creator is signed in now: the post stays its creator's, so it is never sent, created or
   * resumed under this session.
   */
  | "other_account"
  /** The copy path (create-v3 5.11) couldn't trim or mute the video: nothing was uploaded. */
  | "edit_failed"
  /** The copy path ran out of room on the phone (`need` says how much to free). */
  | "edit_space";

export const UPLOAD_ERROR_CODES: readonly UploadErrorCode[] = [
  "network",
  "offline",
  "too_large",
  "bad_file",
  "moderation",
  "suspended",
  "auth",
  "unfunded",
  "booking_closed",
  "type_full",
  "relay",
  "unknown",
  "killed",
  "other_account",
  "edit_failed",
  "edit_space",
];

/**
 * Whether the tray's Retry can fix it. Network and offline also retry by themselves; auth retries
 * after its creator signs in; relay has Send again instead; killed needs the media picked again;
 * other_account is never posted from this session.
 */
export const RETRYABLE: Record<UploadErrorCode, boolean> = {
  network: true,
  offline: true,
  too_large: false,
  bad_file: false,
  moderation: false,
  suspended: false,
  auth: true,
  unfunded: false,
  booking_closed: false,
  type_full: false,
  relay: false,
  unknown: true,
  killed: false,
  other_account: false,
  edit_failed: true,
  edit_space: true,
};

/**
 * More about a failure than its code: `photoBlack`, a prepared photo still black on the software
 * canvas (create-v3 2.6), so the tray says the phone couldn't prepare it.
 */
export type UploadErrorDetail = "photoBlack";

/** An error that already knows its code (a refused booking check, a refused relay). */
export class UploadError extends Error {
  readonly code: UploadErrorCode;
  readonly status?: number;
  readonly detail?: UploadErrorDetail;
  /** `edit_space`: the bytes to free on the phone. */
  readonly need?: number;
  constructor(
    code: UploadErrorCode,
    message?: string,
    status?: number,
    detail?: UploadErrorDetail,
    need?: number,
  ) {
    super(message ?? code);
    this.name = "UploadError";
    this.code = code;
    this.status = status;
    this.detail = detail;
    this.need = need;
  }
}

/** The code for a booking checkDeliverable refused. Every reason stops the post before any byte. */
export function blockCode(reason: DeliverableBlock): UploadErrorCode {
  switch (reason) {
    case "unfunded":
      return "unfunded";
    case "type_full":
      return "type_full";
    case "refunded":
    case "released":
    case "ended":
    case "not_found":
    case "unavailable":
      return "booking_closed";
  }
}

/** The HTTP status an error carries: XHR `status`, storage-js `status` or `statusCode`. */
export function statusOf(e: unknown): number | null {
  if (!e || typeof e !== "object") return null;
  const o = e as { status?: unknown; statusCode?: unknown };
  for (const v of [o.status, o.statusCode]) {
    const n = typeof v === "string" ? Number(v) : v;
    if (typeof n === "number" && Number.isInteger(n) && n > 0) return n;
  }
  return null;
}

function messageOf(e: unknown): string {
  if (typeof e === "string") return e;
  if (e && typeof e === "object") {
    const o = e as { message?: unknown; error?: unknown };
    if (typeof o.message === "string") return o.message;
    if (typeof o.error === "string") return o.error;
  }
  return "";
}

function pgCode(e: unknown): string | null {
  const c = e && typeof e === "object" ? (e as { code?: unknown }).code : null;
  return typeof c === "string" ? c : null;
}

/** A request that never got an answer: fetch's TypeError, XHR's network error, a timeout. */
export function isNetworkError(e: unknown): boolean {
  if (e instanceof UploadError) return e.code === "network" || e.code === "offline";
  const name = e && typeof e === "object" ? (e as { name?: unknown }).name : null;
  if (name === "NetworkError" || name === "TimeoutError") return true;
  // fetch rejects with a TypeError whose message names the network; any other TypeError is a bug.
  return /failed to fetch|network ?error|load failed|network request failed|timed? ?out/i.test(
    messageOf(e),
  );
}

/** Whether a request should be tried again by itself: no answer, 408, 429 or 5xx. */
export function isTransient(e: unknown): boolean {
  if (e instanceof UploadError) return e.code === "network" || e.code === "offline";
  const s = statusOf(e);
  if (s !== null) return s === 408 || s === 429 || s >= 500;
  return isNetworkError(e);
}

/** A cancelled request (Stop posting): not a failure at all. */
export function isAbort(e: unknown): boolean {
  const name = e && typeof e === "object" ? (e as { name?: unknown }).name : null;
  return name === "AbortError";
}

/**
 * The code for an error (5.8). `online` is `navigator.onLine` when it happened: a request that got
 * no answer while offline is `offline`, otherwise `network`.
 */
export function classifyError(e: unknown, online = true): UploadErrorCode {
  if (e instanceof UploadError) return e.code;
  // A server function's technical error, replaced on the server by the sentence for its kind
  // (sanitizeServerFnErrors): the kind is what is left to read. The sentences of our own refusals
  // keep their words, which the rules below read.
  if (isUserFacingError(e) && !e.userFacing) {
    if (e.code === "suspended" || e.code === "forbidden") return "suspended";
    if (e.code === "session") return "auth";
    if (e.code === "too_large") return "too_large";
  }
  const msg = messageOf(e);
  const status = statusOf(e);
  if (/account_suspended/i.test(msg)) return "suspended";
  if (pgCode(e) === "42501" || /row[- ]level security|violates.*polic/i.test(msg)) {
    return "suspended";
  }
  if (
    status === 401 ||
    /jwt expired|invalid jwt|no session|not authenticated|unauthori[sz]ed|sign in required/i.test(
      msg,
    )
  ) {
    return "auth";
  }
  if (status === 403) return "suspended";
  if (
    status === 413 ||
    /too large|payload too large|maximum allowed size|must be under/i.test(msg)
  ) {
    return "too_large";
  }
  if (/unsupported file type|doesn't match|does not match|file not found/i.test(msg)) {
    return "bad_file";
  }
  if (/links? (aren't|are not) allowed/i.test(msg)) return "moderation";
  // createPost's booked-post refusals (src/lib/booked-posts.server.ts REFUSAL_MESSAGE).
  if (/must fund this campaign/i.test(msg)) return "unfunded";
  if (/uploads for this booking are closed/i.test(msg)) return "booking_closed";
  if (/already has every post of this kind/i.test(msg)) return "type_full";
  if (/couldn't check your booking/i.test(msg)) return online ? "network" : "offline";
  if (/uses a file that isn't yours/i.test(msg)) return "bad_file";
  if (isTransient(e)) return online ? "network" : "offline";
  return "unknown";
}

/** The tray's buttons, primary first. */
export type FailAction =
  | "retry"
  | "retryWifi"
  | "stop"
  | "choose"
  | "discard"
  | "edit"
  | "email"
  | "signin"
  | "openCollabs"
  | "sendAgain"
  | "chooseAgain"
  /** Retry, worded "Try again" (the copy path's failures, create-v3 5.11). */
  | "tryAgain";

/** What the failure block needs to know about the job. */
export type FailContext = {
  kind: PostKind;
  photos: number;
  collab: CollabContext | null;
  /** The progress shown when it stopped. */
  pct: number;
  /** On mobile data now: "Retry on Wi-Fi" is offered. */
  cellular: boolean;
  /**
   * createPost was sent, so the post may be live: no Stop posting. Retry finishes it as one post,
   * and Discard asks the server before deleting anything.
   */
  sent?: boolean;
  /** More about the failure (a photo this phone made black). */
  detail?: UploadErrorDetail;
  /** The copy path's failure: Sound off alone (no trim), and the bytes to free (edit_space). */
  edit?: { muteOnly: boolean; need?: number };
};

/** The tray's failure block for a code: title, body and actions (5.8 and 5.10). */
export function failureCopy(
  code: UploadErrorCode,
  ctx: FailContext,
): { title: string; body: string; actions: FailAction[] } {
  const carousel = ctx.kind === "Photo" && ctx.photos > 1;
  // "the video", "the photos": what is chosen again.
  const again = carousel ? kindPlural(ctx.kind) : kindNoun(ctx.kind);
  // A post that may be live is never chosen again (that would post it twice): Discard asks the
  // server first, and brings it back if it is live.
  const choose: FailAction[] = ctx.sent ? ["discard"] : ["choose", "discard"];
  switch (code) {
    case "network":
      return {
        title: carousel
          ? t("fail.network.title.photos", { n: ctx.photos })
          : t("fail.network.title", { kind: kindNoun(ctx.kind) }),
        body: t("fail.network.body", { pct: Math.round(ctx.pct) }),
        actions: [
          "retry",
          ...(ctx.cellular ? (["retryWifi"] as const) : []),
          ...(ctx.sent ? [] : (["stop"] as const)),
        ],
      };
    case "offline":
      return { title: t("fail.offline.title"), body: t("fail.offline.body"), actions: ["retry"] };
    case "too_large":
      return {
        title: t("fail.large.title"),
        body: t("fail.large.body", { limit: MAX_VIDEO_LABEL }),
        actions: choose,
      };
    case "bad_file":
      return {
        title: t("fail.bad.title"),
        // "Save it as MP4" is advice for a video only.
        body:
          ctx.detail === "photoBlack"
            ? t("error.photoBlack")
            : ctx.kind === "Photo"
              ? t("fail.bad.body.photo")
              : t("fail.bad.body", { kind: kindNoun(ctx.kind) }),
        actions: choose,
      };
    case "moderation":
      return { title: t("fail.mod.title"), body: t("fail.mod.body"), actions: ["edit", "discard"] };
    case "suspended":
      return {
        title: t("fail.susp.title"),
        body: t("fail.susp.body"),
        actions: ["email", "discard"],
      };
    case "auth":
      return { title: t("fail.auth.title"), body: t("fail.auth.body"), actions: ["signin"] };
    case "unfunded":
      return {
        title: ctx.collab ? collabUnfundedFailure(ctx.collab) : t("fail.unknown.title"),
        body: t("fail.unfunded.body"),
        actions: ["openCollabs", "stop"],
      };
    case "booking_closed":
      return {
        title: t("fail.closed.title"),
        body: ctx.collab
          ? t("fail.closed.body", { brand: brandOf(ctx.collab) })
          : t("fail.closed.body.plain"),
        actions: ["openCollabs", "stop"],
      };
    case "type_full":
      return {
        title: ctx.collab
          ? t("fail.full.title", { brand: brandOf(ctx.collab), kind: kindNoun(ctx.kind) })
          : t("fail.closed.title"),
        body: t("fail.full.body"),
        actions: ["openCollabs", "stop"],
      };
    case "relay": {
      const unsent = ctx.collab ? collabLiveUnsent(ctx.collab) : null;
      return {
        title: unsent?.title ?? t("fail.unknown.title"),
        body: unsent?.sub ?? t("live.sub.unsent"),
        actions: ["sendAgain"],
      };
    }
    case "killed":
      // createPost was sent before the app closed and the server hasn't answered yet: the post may
      // be live, so it isn't chosen again (that would post it twice). Discard asks the server too.
      if (ctx.sent) {
        return {
          title: carousel
            ? t("fail.checking.title.photos", { n: ctx.photos })
            : t("fail.checking.title", { kind: kindNoun(ctx.kind) }),
          body: t("fail.checking.body"),
          actions: ["discard"],
        };
      }
      return {
        title: carousel
          ? t("fail.killed.title.photos", { n: ctx.photos })
          : t("fail.killed.title", { kind: kindNoun(ctx.kind) }),
        body: t("fail.killed.body", { kind: again }),
        actions: ["chooseAgain", "discard"],
      };
    case "other_account":
      return { title: t("fail.other.title"), body: t("fail.other.body"), actions: ["discard"] };
    case "edit_failed":
    case "edit_space": {
      // Nothing was uploaded: the untrimmed original and its sound never go up (fail closed).
      const title = ctx.edit?.muteOnly
        ? t("err.edit_failed.title.sound")
        : t("err.edit_failed.title");
      const body =
        code === "edit_space"
          ? t("err.edit_space", { size: formatSize(Math.max(1_000_000, ctx.edit?.need ?? 0)) })
          : t("err.edit_failed.body");
      return { title, body, actions: ["tryAgain", "discard"] };
    }
    case "unknown":
      return {
        title: t("fail.unknown.title"),
        body: t("fail.unknown.body"),
        actions: ["retry", ctx.sent ? "discard" : "stop"],
      };
  }
}

/** A tray button's label. */
export function failActionLabel(
  action: FailAction,
  ctx: Pick<FailContext, "kind"> & { photos?: number },
): string {
  switch (action) {
    case "retry":
      return t("fail.retry");
    case "retryWifi":
      return t("fail.retryWifi");
    case "stop":
      return t("tray.stop");
    case "choose":
      return t("fail.choose");
    case "discard":
      return t("fail.discard");
    case "edit":
      return t("fail.edit");
    case "email":
      return t("fail.email");
    case "signin":
      return t("fail.signin");
    case "openCollabs":
      return t("fail.openCollabs");
    case "sendAgain":
      return t("live.sendAgain");
    case "tryAgain":
      return t("fail.tryAgain");
    case "chooseAgain":
      return t("fail.chooseAgain", {
        kind:
          ctx.kind === "Photo" && (ctx.photos ?? 0) > 1 ? kindPlural(ctx.kind) : kindNoun(ctx.kind),
      });
  }
}
