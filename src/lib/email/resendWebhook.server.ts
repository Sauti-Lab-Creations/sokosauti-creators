// Server-only: the Resend webhook (docs/migration/02-runbook.md P2.4). Resend signs each delivery
// the Standard Webhooks way (Svix): `svix-signature` holds one or more `v1,<base64>` entries, each
// an HMAC-SHA256 over `${svix-id}.${svix-timestamp}.${raw body}` with the base64-decoded part of
// the `whsec_…` secret. Web Crypto only, so it runs on Workers without node:crypto.
import { isResendOutcomeEvent, recordEmailOutcome } from "@/lib/email/events.server";

/** How far a delivery's timestamp may be from now, either way, before it is refused as a replay. */
export const TIMESTAMP_TOLERANCE_S = 5 * 60;

export interface SvixHeaders {
  id: string | null;
  timestamp: string | null;
  signature: string | null;
}

function base64Bytes(value: string): Uint8Array<ArrayBuffer> | null {
  try {
    const binary = atob(value.trim());
    const out = new Uint8Array(new ArrayBuffer(binary.length));
    for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

/** Equal length and equal bytes, read in full whatever the first difference. */
function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i]! ^ b[i]!;
  return diff === 0;
}

/**
 * True when one `v1` entry of the signature header is the HMAC of this delivery and its timestamp
 * is within TIMESTAMP_TOLERANCE_S of now. Every entry is checked in full; nothing returns early
 * on a partial match.
 */
export async function verifyResendSignature(
  secret: string,
  headers: SvixHeaders,
  rawBody: string,
  nowMs: number = Date.now(),
): Promise<boolean> {
  const { id, timestamp, signature } = headers;
  if (!id || !timestamp || !signature) return false;
  if (!/^\d{1,12}$/.test(timestamp)) return false;
  const age = Math.floor(nowMs / 1000) - Number(timestamp);
  if (age > TIMESTAMP_TOLERANCE_S || age < -TIMESTAMP_TOLERANCE_S) return false;
  const keyBytes = base64Bytes(secret.replace(/^whsec_/, ""));
  if (!keyBytes || keyBytes.length === 0) return false;
  const key = await crypto.subtle.importKey(
    "raw",
    keyBytes,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const expected = new Uint8Array(
    await crypto.subtle.sign(
      "HMAC",
      key,
      new TextEncoder().encode(`${id}.${timestamp}.${rawBody}`),
    ),
  );
  let valid = false;
  for (const entry of signature.split(/\s+/)) {
    const comma = entry.indexOf(",");
    if (comma < 0 || entry.slice(0, comma) !== "v1") continue;
    const given = base64Bytes(entry.slice(comma + 1));
    if (given && equalBytes(given, expected)) valid = true;
  }
  return valid;
}

/**
 * POST /api/public/resend-webhook. 503 without the secret, 401 on a bad signature or timestamp,
 * 400 on a body that is not JSON, 200 for any event (ignored unless it is a bounce or a complaint),
 * 500 when the outcome could not be written, so Resend delivers the event again.
 */
export async function handleResendWebhook(request: Request): Promise<Response> {
  // Secrets must be read with literal keys: a dynamic lookup is empty on the worker.
  const secret = process.env["RESEND_WEBHOOK_SECRET"]?.trim();
  if (!secret) {
    console.error("[config] RESEND_WEBHOOK_SECRET is not set: Resend webhook refused");
    return new Response("Unavailable", { status: 503 });
  }
  const headers: SvixHeaders = {
    id: request.headers.get("svix-id"),
    timestamp: request.headers.get("svix-timestamp"),
    signature: request.headers.get("svix-signature"),
  };
  const body = await request.text();
  if (!(await verifyResendSignature(secret, headers, body))) {
    return new Response("Unauthorized", { status: 401 });
  }
  let event: unknown;
  try {
    event = JSON.parse(body);
  } catch {
    return new Response("Bad JSON", { status: 400 });
  }
  if (!isResendOutcomeEvent(event)) return Response.json({ ok: true, ignored: true });
  try {
    await recordEmailOutcome(event, headers.id!);
  } catch (e) {
    // The writes log their own codes; a 500 makes Resend deliver the event again.
    console.error("[resend-webhook] outcome not recorded", e instanceof Error ? e.message : "unknown");
    return new Response("Retry", { status: 500 });
  }
  return Response.json({ ok: true });
}
