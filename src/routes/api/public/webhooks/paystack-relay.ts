import { createFileRoute } from "@tanstack/react-router";

// Paystack only allows ONE webhook URL per account. The marketplace at
// sokosauti.com owns that URL and relays creator-related charge events here.
//
// Authentication: HMAC-SHA256 over the raw request body using
// PAYSTACK_RELAY_SECRET (shared between this app and sokosauti.com).
// Replay protection: X-Relay-Timestamp must be within 5 minutes of now AND
// must be included in the signed payload by being part of the raw body
// (sokosauti.com is expected to embed `relayed_at` in the JSON body).

const MAX_SKEW_MS = 5 * 60 * 1000;

async function hmacSha256Hex(secret: string, body: string): Promise<string> {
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

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export const Route = createFileRoute("/api/public/webhooks/paystack-relay")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const secret = process.env.PAYSTACK_RELAY_SECRET;
        if (!secret) {
          console.error("[paystack-relay] PAYSTACK_RELAY_SECRET not configured");
          return new Response("server not configured", { status: 503 });
        }

        const raw = await request.text();
        const sigHeader = request.headers.get("x-relay-signature") ?? "";
        const tsHeader = request.headers.get("x-relay-timestamp") ?? "";

        // Replay window
        const ts = Number(tsHeader);
        if (!Number.isFinite(ts) || Math.abs(Date.now() - ts) > MAX_SKEW_MS) {
          return new Response("stale or missing timestamp", { status: 401 });
        }

        // Signature
        const expected = await hmacSha256Hex(secret, `${tsHeader}.${raw}`);
        const provided = sigHeader.replace(/^sha256=/, "");
        if (!timingSafeEqual(expected, provided)) {
          return new Response("invalid signature", { status: 401 });
        }

        let payload: any;
        try {
          payload = JSON.parse(raw);
        } catch {
          return new Response("bad json", { status: 400 });
        }

        if (payload?.event !== "charge.success") {
          return new Response("ignored", { status: 200 });
        }

        const tx = payload.data ?? {};
        if (tx.status !== "success") return new Response("not success", { status: 200 });

        const userId = tx?.metadata?.user_id as string | undefined;
        const purpose = tx?.metadata?.purpose as string | undefined;
        if (!userId || purpose !== "premium_subscription_1mo") {
          // Not a creator-app subscription; sokosauti.com may relay other events
          // for visibility but we only act on creator subscriptions here.
          return new Response("unrelated", { status: 200 });
        }

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { error } = await supabaseAdmin.rpc("activate_paid_grant", {
          _user_id: userId,
          _ref: tx.reference,
          _cents: tx.amount,
          _currency: tx.currency,
        });
        if (error) {
          console.error("[paystack-relay] activate_paid_grant failed", error);
          return new Response("activation failed", { status: 500 });
        }

        try {
          const { pushToMarketplace } = await import("@/lib/marketplace.server");
          await pushToMarketplace(userId, "upserted");
        } catch (e) {
          console.error("[paystack-relay] marketplace push failed", e);
        }

        return new Response("ok", { status: 200 });
      },
    },
  },
});
