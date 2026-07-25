import { useEffect, useRef } from "react";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { authenticateWithPi, setIncompletePaymentHandler } from "@/lib/pi-client";
import { piSignIn } from "@/lib/pi-auth.functions";
import { completePiPremium } from "@/lib/pi-payments.functions";

/**
 * Auto-triggers Pi.authenticate() whenever the Pi SDK is available on the page
 * (Pi Browser or Pi App Studio preview) and the visitor has no active session.
 * This satisfies Pi App Studio's "Verifying Your App" check, which listens for
 * a Pi.authenticate call on app load — not just on the /auth route.
 */
export function PiAutoAuth() {
  const tried = useRef(false);
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const piSignInFn = useServerFn(piSignIn);
  const completePiFn = useServerFn(completePiPremium);

  useEffect(() => {
    // Any incomplete Pi payment surfaced by the SDK — finish it server-side
    // instead of silently dropping it.
    setIncompletePaymentHandler(async (payment) => {
      try {
        const txid = payment?.transaction?.txid;
        if (!payment?.identifier || !txid) return;
        const res = await completePiFn({ data: { paymentId: payment.identifier, txid } });
        if (res?.testnet) {
          toast.message("Recovered a pending Pi testnet payment. Premium unlocks when Pi mainnet is live.");
        } else {
          toast.success("Premium activated (recovered a pending Pi payment).");
        }
      } catch (e) {
        console.error("[pi] failed to complete incomplete payment", e);
      }
    });

    if (tried.current) return;
    if (typeof window === "undefined") return;

    let cancelled = false;
    const start = Date.now();

    const attempt = async () => {
      // Wait up to 8s for the Pi SDK script to load.
      while (!cancelled && !window.Pi && Date.now() - start < 8000) {
        await new Promise((r) => setTimeout(r, 150));
      }
      if (cancelled || !window.Pi) return;

      // Skip if the user already has a Supabase session.
      const { data: sess } = await supabase.auth.getSession();
      if (cancelled || sess.session) return;

      tried.current = true;
      try {
        const auth = await authenticateWithPi();
        const { email, token_hash } = await piSignInFn({
          data: { accessToken: auth.accessToken },
        });
        const { error } = await supabase.auth.verifyOtp({
          type: "magiclink",
          email,
          token_hash,
        });
        if (error) throw error;
        toast.success(`Welcome, @${auth.user.username}!`);
        if (pathname === "/auth") navigate({ to: "/account" });
      } catch (e) {
        // Silent: /auth page surfaces its own error UI if the user retries.
        console.error("Pi auto-auth failed:", e);
      }
    };

    void attempt();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return null;
}
