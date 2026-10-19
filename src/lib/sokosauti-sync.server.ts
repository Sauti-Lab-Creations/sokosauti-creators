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
