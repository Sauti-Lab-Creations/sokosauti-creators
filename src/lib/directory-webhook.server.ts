// The shared HMAC secret for the cross-app SokoSauti directory sync (listing push,
// collab relay, lifecycle events): DIRECTORY_WEBHOOK_SECRET, held by both apps.
// Server-only. SokoSauti applies the same rules in its own module.

/** The variable this module reads. An empty string counts as unset. */
export type DirectoryEnv = {
  DIRECTORY_WEBHOOK_SECRET?: string;
};

export const SECRET_NOT_CONFIGURED = "DIRECTORY_WEBHOOK_SECRET not configured";

/** Reads the variable with a literal key: a dynamic process.env[name] is empty on the worker. */
export function readDirectoryEnv(): DirectoryEnv {
  return { DIRECTORY_WEBHOOK_SECRET: process.env.DIRECTORY_WEBHOOK_SECRET };
}

/** The secret requests are signed and verified with, or null when it is unset. */
export function directorySecret(env: DirectoryEnv = readDirectoryEnv()): string | null {
  return env.DIRECTORY_WEBHOOK_SECRET || null;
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

/** The X-SokoSauti-Signature value for a body ("sha256=<hex>"), or null without the secret. */
export async function signDirectoryBody(
  body: string,
  env: DirectoryEnv = readDirectoryEnv(),
): Promise<string | null> {
  const secret = directorySecret(env);
  return secret ? `sha256=${await hmacSha256Hex(secret, body)}` : null;
}

export type SignatureCheck = "valid" | "invalid" | "unconfigured";

/**
 * Checks an X-SokoSauti-Signature header ("sha256=<hex>" or bare hex) over the raw
 * body against the secret, in constant time. "unconfigured" when the secret is unset:
 * callers answer as not configured and accept nothing.
 */
export async function verifyDirectorySignature(
  rawBody: string,
  signatureHeader: string | null | undefined,
  env: DirectoryEnv = readDirectoryEnv(),
): Promise<SignatureCheck> {
  const secret = directorySecret(env);
  if (!secret) return "unconfigured";
  const provided = (signatureHeader ?? "")
    .replace(/^sha256=/i, "")
    .trim()
    .toLowerCase();
  if (!provided) return "invalid";
  return timingSafeEqual(provided, await hmacSha256Hex(secret, rawBody)) ? "valid" : "invalid";
}
