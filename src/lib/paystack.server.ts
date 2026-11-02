// Server-only Paystack REST helpers. Do NOT import from client code.
// Reads the secret with a literal key: dynamic process.env[name] is empty on the worker.
const PAYSTACK_BASE = "https://api.paystack.co";

function secretKey(): string {
  const k = (process.env.PAYSTACK_SECRET_KEY ?? "").trim();
  if (!k) {
    // Named in the log only; callers show their own sentence (user-safe-errors R3, C23).
    console.error("[config] PAYSTACK_SECRET_KEY is not set");
    throw new Error("PAYSTACK_SECRET_KEY is not configured");
  }
  return k;
}

export function publicKey(): string {
  const k = process.env.PAYSTACK_PUBLIC_KEY;
  if (!k) throw new Error("PAYSTACK_PUBLIC_KEY is not configured");
  return k;
}

export type PaystackMode = "live" | "test";

/** Which Paystack integration the secret key belongs to. */
export function paystackMode(): PaystackMode {
  return secretKey().startsWith("sk_test_") ? "test" : "live";
}

export interface PaystackResult<T> {
  ok: boolean;
  status: number;
  data: T | null;
  message: string;
}

/**
 * One Paystack API call. HTTP and API failures come back as `ok: false` with
 * Paystack's message; only a missing key or a network error throws.
 */
export async function paystackRequest<T = unknown>(
  path: string,
  init: { method?: "GET" | "POST" | "PUT"; body?: unknown } = {},
): Promise<PaystackResult<T>> {
  const request: RequestInit = {
    method: init.method ?? "GET",
    headers: {
      Authorization: `Bearer ${secretKey()}`,
      "Content-Type": "application/json",
    },
  };
  if (init.body !== undefined) request.body = JSON.stringify(init.body);
  const res = await fetch(`${PAYSTACK_BASE}${path}`, request);
  const json = (await res.json().catch(() => ({}))) as {
    status?: boolean;
    message?: string;
    data?: T;
  };
  return {
    ok: res.ok && json.status !== false,
    status: res.status,
    data: (json.data ?? null) as T | null,
    message: typeof json.message === "string" ? json.message : res.ok ? "" : `HTTP ${res.status}`,
  };
}

/** Paystack wants ISO 8601 with an offset for start_date. */
export function toPaystackDate(d: Date): string {
  return d.toISOString().replace(/\.\d{3}Z$/, "+00:00");
}

type InitResponse = {
  status: boolean;
  message: string;
  data: { authorization_url: string; access_code: string; reference: string };
};

export async function initializeTransaction(args: {
  email: string;
  amount_cents: number; // smallest currency unit
  currency: "USD" | "KES";
  reference: string;
  metadata: Record<string, unknown>;
  callback_url?: string;
  channels?: string[];
}): Promise<InitResponse["data"]> {
  const res = await fetch(`${PAYSTACK_BASE}/transaction/initialize`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${secretKey()}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      email: args.email,
      amount: args.amount_cents,
      currency: args.currency,
      reference: args.reference,
      metadata: args.metadata,
      callback_url: args.callback_url,
      // Without `channels` Paystack shows every payment method enabled on the
      // account for the chosen currency.
      channels: args.channels,
    }),
  });
  const json = (await res.json()) as InitResponse;
  if (!res.ok || !json.status) {
    console.error("[paystack] init failed", res.status, json?.message);
    throw new Error("Paystack init failed");
  }
  return json.data;
}

type VerifyResponse = {
  status: boolean;
  message: string;
  data: {
    status: "success" | "failed" | "abandoned" | string;
    reference: string;
    amount: number;
    currency: string;
    metadata: Record<string, unknown> | null;
    customer: { id?: number; email: string; customer_code?: string };
    channel?: string;
    paid_at?: string | null;
    authorization?: Record<string, unknown> | null;
    /** Verify returns the plan object here; `plan` is its code or null. */
    plan_object?: Record<string, unknown> | null;
    plan?: unknown;
  };
};

export async function verifyTransaction(reference: string): Promise<VerifyResponse["data"]> {
  const res = await fetch(`${PAYSTACK_BASE}/transaction/verify/${encodeURIComponent(reference)}`, {
    headers: { Authorization: `Bearer ${secretKey()}` },
  });
  const json = (await res.json()) as VerifyResponse;
  if (!res.ok || !json.status) {
    console.error("[paystack] verify failed", res.status, json?.message);
    throw new Error("Paystack verify failed");
  }
  return json.data;
}

export async function verifyWebhookSignature(
  rawBody: string,
  signature: string | null,
): Promise<boolean> {
  if (!signature) return false;
  const key = secretKey();
  // HMAC-SHA512 of raw body using secret key, hex
  const enc = new TextEncoder();
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    enc.encode(key),
    { name: "HMAC", hash: "SHA-512" },
    false,
    ["sign"],
  );
  const sigBuf = await crypto.subtle.sign("HMAC", cryptoKey, enc.encode(rawBody));
  const expected = Array.from(new Uint8Array(sigBuf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  // timing-safe compare
  if (expected.length !== signature.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++)
    diff |= expected.charCodeAt(i) ^ signature.charCodeAt(i);
  return diff === 0;
}
