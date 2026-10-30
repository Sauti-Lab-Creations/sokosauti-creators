const FIVE_MINUTES_MS = 5 * 60_000;

/**
 * The SokoSauti web app's origin, without a trailing slash. Needs no secret.
 * An empty or blank SOKOSAUTI_SYNC_URL counts as unset.
 */
export function sokosautiBaseUrl(): string {
  const base = process.env["SOKOSAUTI_SYNC_URL"]?.trim();
  return (base || "https://sokosauti.com").replace(/\/$/, "");
}

function configured() {
  const secret = process.env["SOKOSAUTI_SYNC_SECRET"] ?? process.env["CREATORS_SYNC_SECRET"];
  if (!secret) throw new Error("SokoSauti sync is not configured");
  return { secret, baseUrl: sokosautiBaseUrl() };
}

async function hmacHex(secret: string, value: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(value));
  return Array.from(new Uint8Array(signature), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function safeEqual(left: string, right: string): boolean {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) {
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return difference === 0;
}

export async function signedSokoSautiPost(path: string, payload: unknown, retries = 0): Promise<Response> {
  const { secret, baseUrl } = configured();
  const rawBody = JSON.stringify(payload);
  let lastError: unknown;

  for (let attempt = 0; attempt <= retries; attempt += 1) {
    const timestamp = Date.now().toString();
    const signature = await hmacHex(secret, `${timestamp}.${rawBody}`);
    try {
      const response = await fetch(`${baseUrl}${path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "X-Sync-Timestamp": timestamp,
          "X-Sync-Signature": `sha256=${signature}`,
        },
        body: rawBody,
      });
      if (response.status < 500 || attempt === retries) return response;
    } catch (error) {
      lastError = error;
      if (attempt === retries) throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, 250 * 2 ** attempt));
  }

  throw lastError instanceof Error ? lastError : new Error("SokoSauti request failed");
}

export async function verifySokoSautiRequest(request: Request, rawBody: string): Promise<boolean> {
  const { secret } = configured();
  const timestamp = request.headers.get("x-sync-timestamp") ?? "";
  const signature = (request.headers.get("x-sync-signature") ?? "").replace(/^sha256=/i, "").toLowerCase();
  if (!/^\d{13}$/.test(timestamp) || Math.abs(Date.now() - Number(timestamp)) > FIVE_MINUTES_MS) return false;
  const expected = await hmacHex(secret, `${timestamp}.${rawBody}`);
  return safeEqual(signature, expected);
}

export async function brandInternalEmail(brandUserId: string): Promise<string> {
  const bytes = new TextEncoder().encode(brandUserId);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const hex = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `brand-${hex.slice(0, 40)}@brand.sokosauti.com`;
}

// ---------------------------------------------------------------------------------------------
// Ad Manager messages (AD-SPEC 4.1, 4.3). Each one goes on its own signed X-Sync path inside a
// bound envelope: X-Sync signs only the timestamp and the body, with one secret both ways, so the
// body names the path it is for, the direction and a one-time request id. The names match
// SokoSauti's src/lib/server/shared/creatorsSync.ts.

/** This app's receiver for SokoSauti's ad messages (src/routes/api/public/sokosauti/ads.ts). */
export const SOKOSAUTI_ADS_PATH = "/api/public/sokosauti/ads";
/** SokoSauti's receiver for this app's ad messages (asset.blocked, assets.known, brand.hold). */
export const CREATORS_ADS_PATH = "/api/public/creators/ads";

export type AdsDirection = "sokosauti>creators" | "creators>sokosauti";

/** The bound envelope around an ad message. A retry builds a new one (a new request id). */
export function adsEnvelope(
  route: string,
  dir: AdsDirection,
  action: string,
  fields: Record<string, unknown> = {},
): Record<string, unknown> {
  return { ...fields, v: 1, route, dir, request_id: crypto.randomUUID(), action };
}

export interface SokoSautiCall {
  /** The HTTP status, or 0 when nothing came back (not configured, network error, timeout). */
  status: number;
  /** The answer's JSON object, or null. */
  json: Record<string, unknown> | null;
  error?: "not_configured" | "network" | "timeout";
}

/**
 * One signed ad message to SokoSauti's /api/public/creators/ads that reads the answer. Never throws.
 */
export async function callSokoSautiAds(
  action: string,
  fields: Record<string, unknown>,
  timeoutMs: number,
): Promise<SokoSautiCall> {
  const secret = process.env["SOKOSAUTI_SYNC_SECRET"] ?? process.env["CREATORS_SYNC_SECRET"];
  if (!secret) return { status: 0, json: null, error: "not_configured" };
  const rawBody = JSON.stringify(
    adsEnvelope(CREATORS_ADS_PATH, "creators>sokosauti", action, fields),
  );
  const timestamp = Date.now().toString();
  const signature = await hmacHex(secret, `${timestamp}.${rawBody}`);
  let response: Response;
  try {
    response = await fetch(`${sokosautiBaseUrl()}${CREATORS_ADS_PATH}`, {
      method: "POST",
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        "content-type": "application/json",
        "X-Sync-Timestamp": timestamp,
        "X-Sync-Signature": `sha256=${signature}`,
      },
      body: rawBody,
    });
  } catch (error) {
    const name = (error as Error)?.name;
    return {
      status: 0,
      json: null,
      error: name === "TimeoutError" || name === "AbortError" ? "timeout" : "network",
    };
  }
  let json: Record<string, unknown> | null = null;
  try {
    const parsed: unknown = JSON.parse(await response.text());
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      json = parsed as Record<string, unknown>;
    }
  } catch {
    /* not JSON: the status says enough */
  }
  return { status: response.status, json };
}
