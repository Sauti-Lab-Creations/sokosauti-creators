// Server-only Paystack REST helpers. Do NOT import from client code.
const PAYSTACK_BASE = "https://api.paystack.co";

function secretKey(): string {
  const k = process.env.PAYSTACK_SECRET_KEY;
  if (!k) throw new Error("PAYSTACK_SECRET_KEY is not configured");
  return k;
}

export function publicKey(): string {
  const k = process.env.PAYSTACK_PUBLIC_KEY;
  if (!k) throw new Error("PAYSTACK_PUBLIC_KEY is not configured");
  return k;
}

type InitResponse = {
  status: boolean;
  message: string;
  data: { authorization_url: string; access_code: string; reference: string };
};

export async function initializeTransaction(args: {
  email: string;
  amount_cents: number; // smallest currency unit
  currency: "USD" | "KES" | "NGN" | "GHS" | "ZAR" | "RWF" | "XOF" | "EGP";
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
      // USD is card-only; local currencies use caller-supplied local rails.
      channels: args.channels ?? (args.currency === "USD" ? ["card"] : undefined),
    }),
  });
  const json = (await res.json()) as InitResponse;
  if (!res.ok || !json.status) {
    throw new Error(`Paystack init failed: ${json?.message ?? res.status}`);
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
    customer: { email: string };
  };
};

export async function verifyTransaction(reference: string): Promise<VerifyResponse["data"]> {
  const res = await fetch(`${PAYSTACK_BASE}/transaction/verify/${encodeURIComponent(reference)}`, {
    headers: { Authorization: `Bearer ${secretKey()}` },
  });
  const json = (await res.json()) as VerifyResponse;
  if (!res.ok || !json.status) {
    throw new Error(`Paystack verify failed: ${json?.message ?? res.status}`);
  }
  return json.data;
}

export async function verifyWebhookSignature(rawBody: string, signature: string | null): Promise<boolean> {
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
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ signature.charCodeAt(i);
  return diff === 0;
}
