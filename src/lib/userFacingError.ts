// What a person may read when something fails (user-safe-errors POLICY R1, 2B). Isomorphic and free
// of framework imports, so any component or server file can use it (the server-function
// middleware and the serialization adapter that carry it are in ./serverFnErrors.ts).
//
// - Our own sentences are thrown as `UserFacingError` (or a subclass: ReportError,
//   AccountDeletionError, BookingRefusal). They reach the browser word for word, with their `code`.
// - Anything else a server function throws (a Postgres or Storage error, a ZodError, a fetch
//   failure, a missing setting) is logged on the server and replaced by `toPublicError` with the
//   plain sentence for its kind: no supplier name, setting name, status code or database detail.
// - In the browser, a sink shows `userFacingMessage(e, fallback)`, never `e.message` itself.

export const SUPPORT_EMAIL = "support@sokosauti.com";

const KINDS = [
  "network",
  "session",
  "invalid",
  "forbidden",
  "suspended",
  "not_found",
  "conflict",
  "rate_limited",
  "too_large",
  "unavailable",
  "unknown",
] as const;

export type ErrorKind = (typeof KINDS)[number];

export function isErrorKind(v: unknown): v is ErrorKind {
  return typeof v === "string" && (KINDS as readonly string[]).includes(v);
}

/** One sentence per kind. English ships; the Swahili lines are drafts for the translator pass. */
const en: Record<ErrorKind, string> = {
  network: "You're offline or the connection dropped. Check your connection and try again.",
  session: "You've been signed out. Sign in again to continue.",
  invalid: "Some details don't look right. Check them and try again.",
  forbidden: "You can't do that with this account.",
  suspended: `Your account is suspended. If you think this is a mistake, email ${SUPPORT_EMAIL}.`,
  not_found: "We couldn't find that. It may have been removed.",
  conflict: "That's already taken or has changed. Reload and try again.",
  rate_limited: "Too many tries. Wait a minute and try again.",
  too_large: "That file is too large. Choose a smaller one.",
  unavailable: "Something went wrong on our side. Try again in a few minutes.",
  unknown: "Something went wrong on our side. Try again in a few minutes.",
};

const sw: Partial<Record<ErrorKind, string>> = {
  network: "Huna mtandao au muunganisho umekatika. Angalia muunganisho wako kisha ujaribu tena.",
  session: "Umetolewa kwenye akaunti. Ingia tena ili uendelee.",
  invalid: "Baadhi ya maelezo hayaonekani sawa. Yakague kisha ujaribu tena.",
  forbidden: "Huwezi kufanya hivyo ukiwa na akaunti hii.",
  suspended: `Akaunti yako imesimamishwa. Ukidhani ni kosa, tuma barua pepe kwa ${SUPPORT_EMAIL}.`,
  not_found: "Hatukukipata. Huenda kimeondolewa.",
  conflict: "Hicho tayari kimechukuliwa au kimebadilika. Pakia upya kisha ujaribu tena.",
  rate_limited: "Majaribio mengi mno. Subiri dakika moja kisha ujaribu tena.",
  too_large: "Faili hilo ni kubwa mno. Chagua dogo zaidi.",
  unavailable: "Kuna tatizo upande wetu. Jaribu tena baada ya dakika chache.",
  unknown: "Kuna tatizo upande wetu. Jaribu tena baada ya dakika chache.",
};

export const errorCopy: { en: Record<ErrorKind, string>; sw?: Partial<Record<ErrorKind, string>> } =
  { en, sw };

/** The English sentence for a kind. */
export function kindSentence(kind: ErrorKind): string {
  return errorCopy.en[kind];
}

/**
 * A sentence we wrote for the person, with a machine `code` (an ErrorKind, or a surface's own code
 * such as a delete or booking refusal). The only errors whose message crosses the server-function
 * boundary. `userFacing` is false only for the kind sentence `toPublicError` put in place of a
 * technical error.
 */
export class UserFacingError extends Error {
  readonly code: string;
  readonly userFacing: boolean;
  constructor(message: string, code: ErrorKind | (string & {}) = "refused", userFacing = true) {
    super(message);
    this.name = "UserFacingError";
    this.code = code;
    this.userFacing = userFacing;
  }
}

/** A UserFacingError, here or after a trip from the server (the adapter rebuilds the class). */
export function isUserFacingError(e: unknown): e is UserFacingError {
  if (e instanceof UserFacingError) return true;
  if (!e || typeof e !== "object") return false;
  const o = e as { name?: unknown; message?: unknown; code?: unknown };
  return (
    o.name === "UserFacingError" && typeof o.message === "string" && typeof o.code === "string"
  );
}

type Shape = {
  name?: unknown;
  message?: unknown;
  status?: unknown;
  statusCode?: unknown;
  code?: unknown;
  issues?: unknown;
};

function read(e: unknown): { name: string; message: string; status: number | null; code: string } {
  const o = (e && typeof e === "object" ? e : {}) as Shape;
  const status =
    typeof o.status === "number"
      ? o.status
      : typeof o.statusCode === "number"
        ? o.statusCode
        : typeof o.statusCode === "string" && /^\d{3}$/.test(o.statusCode)
          ? Number(o.statusCode)
          : null;
  return {
    name: typeof o.name === "string" ? o.name : "",
    message: typeof o.message === "string" ? o.message : typeof e === "string" ? e : "",
    status,
    code: typeof o.code === "string" ? o.code : "",
  };
}

const NETWORK_TEXT =
  /failed to fetch|networkerror|network request failed|load failed|fetch failed|network connection (was )?lost/i;

/** The kind of any caught error, from its class, status, Postgres code or (for known sources) words. */
export function errorKind(err: unknown): ErrorKind {
  if (isUserFacingError(err)) return isErrorKind(err.code) ? err.code : "unknown";
  const { name, message, status, code } = read(err);
  if (name === "AbortError") return "unknown";
  // A relay failure's status is SokoSauti's answer to our server (a 401 is our signature or
  // clock), never the person's own session, account or rate: it is our outage.
  if (name === "RelayError") return "unavailable";
  if (status === 0 || name === "NetworkError" || NETWORK_TEXT.test(message)) return "network";
  if (/account_suspended/.test(message) || /account_suspended/.test(code)) return "suspended";
  if (
    status === 401 ||
    /^Unauthorized\b/.test(message) ||
    /\bJWT\b|jwt expired|invalid jwt|auth session missing|session (not found|expired)|refresh token/i.test(
      message,
    )
  ) {
    return "session";
  }
  const o = (err && typeof err === "object" ? err : {}) as Shape;
  if (name === "ZodError" || Array.isArray(o.issues)) return "invalid";
  if (code === "42501" || status === 403 || /row-level security|permission denied/i.test(message)) {
    return "forbidden";
  }
  if (code === "23505" || status === 409 || /duplicate key/i.test(message)) return "conflict";
  if (status === 429 || /too many requests|rate limit/i.test(message)) return "rate_limited";
  if (status === 413 || /too large|maximum allowed size|payload too large/i.test(message)) {
    return "too_large";
  }
  if (
    /^22/.test(code) ||
    code === "23502" ||
    code === "23514" ||
    status === 400 ||
    status === 422
  ) {
    return "invalid";
  }
  if (status === 404) return "not_found";
  if (status !== null && status >= 500) return "unavailable";
  return "unknown";
}

/** Not an error to sanitise: a TanStack redirect (a Response), a notFound(), a Response. */
function isControlFlow(err: unknown): boolean {
  if (typeof Response !== "undefined" && err instanceof Response) return true;
  return !!err && typeof err === "object" && (err as { isNotFound?: unknown }).isNotFound === true;
}

/**
 * Server: what may leave a server function. Our own sentences pass; anything else is logged under
 * `tag` (with its code, details, hint and stack) and replaced by the plain sentence for its kind.
 */
export function toPublicError(err: unknown, tag = "serverfn"): unknown {
  if (isControlFlow(err)) return err;
  if (isUserFacingError(err)) return err;
  console.error(`[${tag}]`, err);
  const kind = errorKind(err);
  // A server-side network failure is our outage, not the person's connection.
  const shown: ErrorKind = kind === "unknown" || kind === "network" ? "unavailable" : kind;
  const out = new UserFacingError(kindSentence(shown), shown, false);
  delete (out as { stack?: string }).stack;
  return out;
}

/**
 * Browser: what to show for any caught error. Our sentence when it is one; the kind sentence for a
 * replaced error whose kind says what to do (sign in again, check the details, wait…); the
 * caller's `fallback` (which names what didn't happen) for an outage or anything unknown; the
 * network sentence when the request never arrived.
 */
export function userFacingMessage(err: unknown, fallback: string): string {
  if (isUserFacingError(err)) {
    if (err.userFacing !== false) return err.message;
    const kind = isErrorKind(err.code) ? err.code : "unknown";
    return kind === "unavailable" || kind === "unknown" ? fallback : kindSentence(kind);
  }
  if (errorKind(err) === "network") return kindSentence("network");
  return fallback;
}
