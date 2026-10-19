// The shared HMAC secret, push URL and endpoint fallback rule for the cross-app
// SokoSauti directory sync (listing push, collab relay, lifecycle events). Server-only.
//
// The rename from "marketplace" to "directory" runs in three stages so the live
// sync never breaks while the two apps and their secrets change one at a time:
//   1. Both names work. Inbound requests verify against either secret.
//   2. (now) Both apps hold DIRECTORY_WEBHOOK_SECRET, so outbound requests sign
//      with it first; the old name is only a fallback.
//   3. Remove the MARKETPLACE_* names.
// SokoSauti applies the same rules in its own module, for its server and edge functions.

/** The variables this module reads. Empty strings count as unset. */
export type DirectoryEnv = {
  DIRECTORY_WEBHOOK_SECRET?: string;
  MARKETPLACE_WEBHOOK_SECRET?: string;
  DIRECTORY_WEBHOOK_URL?: string;
  MARKETPLACE_WEBHOOK_URL?: string;
};

export const SECRET_ENV_NAMES = "DIRECTORY_WEBHOOK_SECRET (or MARKETPLACE_WEBHOOK_SECRET)";
export const SECRET_NOT_CONFIGURED = `${SECRET_ENV_NAMES} not configured`;

/** Reads the variables with literal keys: a dynamic process.env[name] is empty on the worker. */
export function readDirectoryEnv(): DirectoryEnv {
  return {
    DIRECTORY_WEBHOOK_SECRET: process.env.DIRECTORY_WEBHOOK_SECRET,
    MARKETPLACE_WEBHOOK_SECRET: process.env.MARKETPLACE_WEBHOOK_SECRET,
    DIRECTORY_WEBHOOK_URL: process.env.DIRECTORY_WEBHOOK_URL,
    MARKETPLACE_WEBHOOK_URL: process.env.MARKETPLACE_WEBHOOK_URL,
  };
}

/** Every configured secret an inbound signature may match: new name first, then old. */
export function verificationSecrets(env: DirectoryEnv = readDirectoryEnv()): string[] {
  const secrets = [env.DIRECTORY_WEBHOOK_SECRET, env.MARKETPLACE_WEBHOOK_SECRET].filter(
    (s): s is string => !!s,
  );
  return [...new Set(secrets)];
}

/**
 * The one secret outbound requests are signed with, or null when neither is set.
 * Stage 2: DIRECTORY_WEBHOOK_SECRET wins; MARKETPLACE_WEBHOOK_SECRET is used only
 * when the new name is unset.
 */
export function signingSecret(env: DirectoryEnv = readDirectoryEnv()): string | null {
  return env.DIRECTORY_WEBHOOK_SECRET || env.MARKETPLACE_WEBHOOK_SECRET || null;
}

/**
 * The listing push's fallback (SokoSauti's sync-creator-listing edge function): the
 * new name wins. The SokoSauti web app's route is tried first; see pushToDirectory.
 */
export function directoryWebhookUrl(env: DirectoryEnv = readDirectoryEnv()): string | null {
  return env.DIRECTORY_WEBHOOK_URL || env.MARKETPLACE_WEBHOOK_URL || null;
}

/**
 * True when a 404 means nothing is served at that URL, rather than an answer from
 * SokoSauti's code there: its own 404s always carry JSON with a boolean `ok`
 * (the relay's booking_not_found and the like), and those are final. A missing
 * Supabase function answers {"code":"NOT_FOUND",...} or plain text; the SokoSauti
 * web app answers an unknown path with its HTML not-found page.
 */
export function isMissingEndpoint(status: number, text: string): boolean {
  if (status !== 404) return false;
  try {
    const json: unknown = JSON.parse(text);
    return !(
      json &&
      typeof json === "object" &&
      !Array.isArray(json) &&
      typeof (json as { ok?: unknown }).ok === "boolean"
    );
  } catch {
    return true;
  }
}

/**
 * Sends the same request (same body, same signature headers) to each URL in order,
 * moving on only while the answer is missing (isMissingEndpoint). Returns the first
 * other answer, or the last URL's. A network error throws without trying the next.
 */
export async function fetchFirstServed(
  urls: string[],
  init: RequestInit,
): Promise<{ response: Response; text: string }> {
  let response = await fetch(urls[0], init);
  let text = await response.text();
  for (const url of urls.slice(1)) {
    if (!isMissingEndpoint(response.status, text)) break;
    response = await fetch(url, init);
    text = await response.text();
  }
  return { response, text };
}

export async function hmacSha256Hex(secret: string, body: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(body));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** Constant-time for equal lengths; a hex SHA-256 digest always has the same length. */
export function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** The X-SokoSauti-Signature value for a body ("sha256=<hex>"), or null without a secret. */
export async function signDirectoryBody(
  body: string,
  env: DirectoryEnv = readDirectoryEnv(),
): Promise<string | null> {
  const secret = signingSecret(env);
  return secret ? `sha256=${await hmacSha256Hex(secret, body)}` : null;
}

export type SignatureCheck = "valid" | "invalid" | "unconfigured";

/**
 * Checks an X-SokoSauti-Signature header ("sha256=<hex>" or bare hex) over the raw
 * body against every configured secret, comparing in constant time against each.
 * "unconfigured" when neither secret is set: callers answer exactly as they did
 * before the rename when the secret was missing.
 */
export async function verifyDirectorySignature(
  rawBody: string,
  signatureHeader: string | null | undefined,
  env: DirectoryEnv = readDirectoryEnv(),
): Promise<SignatureCheck> {
  const secrets = verificationSecrets(env);
  if (secrets.length === 0) return "unconfigured";
  const provided = (signatureHeader ?? "")
    .replace(/^sha256=/i, "")
    .trim()
    .toLowerCase();
  if (!provided) return "invalid";
  const expected = await Promise.all(secrets.map((secret) => hmacSha256Hex(secret, rawBody)));
  // Compare against every secret (no early exit) so timing says nothing about which matched.
  let match = false;
  for (const hex of expected) match = timingSafeEqual(provided, hex) || match;
  return match ? "valid" : "invalid";
}
