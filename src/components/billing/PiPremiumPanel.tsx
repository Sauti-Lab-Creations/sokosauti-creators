import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { PI_PREMIUM_MONTHLY, PURPOSE } from "@/lib/billing/pricing";
import { approvePiPremium, completePiPremium, PI_PREMIUM_MEMO } from "@/lib/pi-payments.functions";
import { createPiPayment, initPi, isPiBrowser } from "@/lib/pi-client";

/**
 * Pay for one month of Premium with Pi, inside the Pi Browser. Only a mainnet
 * payment activates Premium; the server decides from the payment's network.
 * A Pi payment retires any card subscription, so a card payer is told first.
 */
export function PiPremiumPanel({
  onPaid,
  onUseCard,
  cardRenews = false,
  blocked = false,
}: {
  onPaid: () => void;
  onUseCard: () => void;
  /** The account's Premium renews on a card today. */
  cardRenews?: boolean;
  /**
   * A new Premium whose marketplace profile is incomplete: no Pi payment is
   * created at all, since the server would refuse to approve it.
   */
  blocked?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const approveFn = useServerFn(approvePiPremium);
  const completeFn = useServerFn(completePiPremium);
  const inPi = typeof window !== "undefined" && isPiBrowser();

  const pay = async () => {
    if (blocked) return;
    setBusy(true);
    try {
      // The payment's metadata binds it to this account.
      const { supabase } = await import("@/integrations/supabase/client");
      const { data: sess } = await supabase.auth.getUser();
      const userId = sess.user?.id;
      if (!userId) throw new Error("Please sign in first.");

      await initPi();
      // The `payments` scope must be granted for this session before
      // createPayment, or Pi refuses accounts that signed in another way.
      const { authenticateWithPi } = await import("@/lib/pi-client");
      await authenticateWithPi();

      await new Promise<void>((resolve, reject) => {
        void createPiPayment(
          {
            amount: PI_PREMIUM_MONTHLY,
            memo: PI_PREMIUM_MEMO,
            metadata: { user_id: userId, purpose: PURPOSE, plan: "premium", billing: "monthly" },
          },
          {
            onReadyForServerApproval: (paymentId) => {
              void approveFn({ data: { paymentId } }).catch((e) => {
                console.error("[pi] approve failed", e);
                reject(e instanceof Error ? e : new Error("Approval failed"));
              });
            },
            onReadyForServerCompletion: (paymentId, txid) => {
              void completeFn({ data: { paymentId, txid } })
                .then((res) => {
                  toast.success(
                    res?.testnet
                      ? "Testnet payment complete. Testnet payments don't activate Premium."
                      : "Premium extended by one month.",
                  );
                  onPaid();
                  resolve();
                })
                .catch((e) => {
                  console.error("[pi] complete failed", e);
                  reject(e instanceof Error ? e : new Error("Completion failed"));
                });
            },
            onCancel: () => {
              toast.message("Pi payment cancelled.");
              resolve();
            },
            onError: (err) => {
              console.error("[pi] payment error", err);
              reject(err);
            },
          },
        ).catch(reject);
      });
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : "Pi payment failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="space-y-3 rounded-2xl bg-surface p-5">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="font-display text-lg font-bold">Premium with Pi</h3>
        <p className="font-display text-xl font-bold tabular-nums">
          {PI_PREMIUM_MONTHLY} π{" "}
          <span className="text-xs font-normal text-muted-foreground">/ month</span>
        </p>
      </div>
      <p className="text-xs text-muted-foreground">
        One month at a time. Pay again before it ends to keep Premium. Only Pi mainnet payments
        activate Premium.
      </p>
      {cardRenews && (
        <p
          role="note"
          className="rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-foreground"
        >
          Paying with Pi stops your card renewal.
        </p>
      )}
      {blocked && (
        <p
          role="note"
          className="rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-foreground"
        >
          Complete your profile above to pay with Pi.
        </p>
      )}
      {inPi ? (
        <button
          type="button"
          onClick={pay}
          disabled={busy || blocked}
          className="w-full rounded-full bg-[#8a2be2] py-3 text-sm font-bold text-white disabled:opacity-60"
        >
          {busy ? (
            <Loader2 className="mx-auto h-4 w-4 animate-spin" />
          ) : (
            `Pay ${PI_PREMIUM_MONTHLY} π`
          )}
        </button>
      ) : (
        <p className="rounded-xl bg-surface-elevated px-3 py-2 text-xs">
          Open SokoSauti Creators in the Pi Browser to pay with Pi.
        </p>
      )}
      <button
        type="button"
        onClick={onUseCard}
        className="w-full text-center text-xs font-semibold text-primary"
      >
        Pay by card or M-Pesa instead
      </button>
    </section>
  );
}
