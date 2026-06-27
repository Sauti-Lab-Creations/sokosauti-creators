import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/public/webhooks/paystack")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const raw = await request.text();
        const signature = request.headers.get("x-paystack-signature");

        const { verifyWebhookSignature } = await import("@/lib/paystack.server");
        const valid = await verifyWebhookSignature(raw, signature);
        if (!valid) return new Response("invalid signature", { status: 401 });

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
          console.error("[paystack webhook] activate_paid_grant failed", error);
          return new Response("activation failed", { status: 500 });
        }

        try {
          const { pushToMarketplace } = await import("@/lib/marketplace.server");
          await pushToMarketplace(userId, "upserted");
        } catch (e) {
          console.error("[paystack webhook] marketplace push failed", e);
        }

        return new Response("ok", { status: 200 });
      },
    },
  },
});
