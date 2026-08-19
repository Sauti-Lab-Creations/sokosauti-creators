// Server-only Pi Platform payment helpers.
// Docs: https://pi-apps.github.io/pi-sdk-docs/quick-start/genai/Payments
const PI_API_BASE = "https://api.minepi.com";

function apiKey(): string {
  const k = process.env.PI_NETWORK_API_KEY;
  if (!k) throw new Error("PI_NETWORK_API_KEY is not configured");
  return k;
}

function authHeader() {
  return { Authorization: `Key ${apiKey()}` };
}

export type PiPaymentDTO = {
  identifier: string;
  user_uid: string;
  amount: number;
  memo: string;
  metadata: Record<string, unknown>;
  transaction: { txid: string | null; verified: boolean; _link: string } | null;
  status: {
    developer_approved: boolean;
    transaction_verified: boolean;
    developer_completed: boolean;
    cancelled: boolean;
    user_cancelled: boolean;
  };
  network?: string;
  to_address?: string;
  from_address?: string;
};

/**
 * The app wallet that must receive premium subscription payments.
 * Configured as a secret so it can be rotated without a code change.
 */
export function premiumPayeeWallet(): string | null {
  return process.env.PI_WALLET_ADDRESS?.trim() || null;
}

export function assertPaidToAppWallet(payment: PiPaymentDTO): void {
  const expected = premiumPayeeWallet();
  if (!expected) return;
  const actual = payment.to_address?.trim();
  if (actual && actual !== expected) {
    throw new Error("Payment was not sent to the SokoSauti Pi wallet.");
  }
}

export async function getPiPayment(paymentId: string): Promise<PiPaymentDTO> {
  const res = await fetch(`${PI_API_BASE}/v2/payments/${encodeURIComponent(paymentId)}`, {
    headers: authHeader(),
  });
  if (!res.ok) {
    throw new Error(`Pi getPayment failed: ${res.status} ${await res.text()}`);
  }
  return (await res.json()) as PiPaymentDTO;
}

export async function approvePiPayment(paymentId: string): Promise<PiPaymentDTO> {
  const res = await fetch(
    `${PI_API_BASE}/v2/payments/${encodeURIComponent(paymentId)}/approve`,
    { method: "POST", headers: authHeader() },
  );
  if (!res.ok) {
    throw new Error(`Pi approve failed: ${res.status} ${await res.text()}`);
  }
  return (await res.json()) as PiPaymentDTO;
}

export async function completePiPayment(paymentId: string, txid: string): Promise<PiPaymentDTO> {
  const res = await fetch(
    `${PI_API_BASE}/v2/payments/${encodeURIComponent(paymentId)}/complete`,
    {
      method: "POST",
      headers: { ...authHeader(), "Content-Type": "application/json" },
      body: JSON.stringify({ txid }),
    },
  );
  if (!res.ok) {
    throw new Error(`Pi complete failed: ${res.status} ${await res.text()}`);
  }
  return (await res.json()) as PiPaymentDTO;
}

export async function cancelPiPayment(paymentId: string): Promise<PiPaymentDTO> {
  const res = await fetch(
    `${PI_API_BASE}/v2/payments/${encodeURIComponent(paymentId)}/cancel`,
    { method: "POST", headers: authHeader() },
  );
  if (!res.ok) {
    throw new Error(`Pi cancel failed: ${res.status} ${await res.text()}`);
  }
  return (await res.json()) as PiPaymentDTO;
}
