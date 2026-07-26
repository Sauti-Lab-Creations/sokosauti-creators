import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Crown, Loader2, Mail, Sparkles, Tag } from "lucide-react";
import { VerifiedBadge } from "@/components/VerifiedBadge";
import {
  beta50SlotsRemaining,
  cancelPremium,
  createPaystackUpgrade,
  myMarketplaceListingStatus,
  myPremiumStatus,
  verifyPaystackUpgrade,
} from "@/lib/paystack.functions";
import {
  approvePiPremium,
  completePiPremium,
} from "@/lib/pi-payments.functions";
import { createPiPayment, initPi, isPiBrowser } from "@/lib/pi-client";

declare global {
  interface Window {
    PaystackPop?: new () => {
      resumeTransaction: (accessCode: string) => void;
      newTransaction: (args: Record<string, unknown>) => void;
    };
  }
}

const PAYSTACK_INLINE_SRC = "https://js.paystack.co/v2/inline.js";

function loadPaystackInline(): Promise<void> {
  return new Promise((resolve, reject) => {
    if (typeof window === "undefined") return reject(new Error("not in browser"));
    if (window.PaystackPop) return resolve();
    const existing = document.querySelector(`script[src="${PAYSTACK_INLINE_SRC}"]`);
    if (existing) {
      existing.addEventListener("load", () => resolve(), { once: true });
      existing.addEventListener("error", () => reject(new Error("paystack load failed")), { once: true });
      return;
    }
    const s = document.createElement("script");
    s.src = PAYSTACK_INLINE_SRC;
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error("paystack load failed"));
    document.head.appendChild(s);
  });
}

export function PaystackUpgradeCard() {
  const qc = useQueryClient();
  const statusFn = useServerFn(myPremiumStatus);
  const slotsFn = useServerFn(beta50SlotsRemaining);
  const createFn = useServerFn(createPaystackUpgrade);
  const verifyFn = useServerFn(verifyPaystackUpgrade);
  const cancelFn = useServerFn(cancelPremium);
  const listingFn = useServerFn(myMarketplaceListingStatus);
  const approvePiFn = useServerFn(approvePiPremium);
  const completePiFn = useServerFn(completePiPremium);

  const { data: status } = useQuery({ queryKey: ["premium-status"], queryFn: () => statusFn() });
  const { data: slots } = useQuery({ queryKey: ["beta50-slots"], queryFn: () => slotsFn() });
  const isPremium = !!status?.is_premium;
  const { data: listing } = useQuery({
    queryKey: ["marketplace-listing"],
    queryFn: () => listingFn(),
    enabled: isPremium,
  });

  const [promo, setPromo] = useState("");
  const [billingEmail, setBillingEmail] = useState("");
  const [needsEmail, setNeedsEmail] = useState(false);
  const [busy, setBusy] = useState(false);
  const [piBusy, setPiBusy] = useState(false);
  const inPi = typeof window !== "undefined" && isPiBrowser();

  const expiresAt = status?.grant?.expires_at ? new Date(status.grant.expires_at) : null;
  const cancelled = !!status?.grant?.cancelled_at;

  useEffect(() => {
    if (!isPremium) loadPaystackInline().catch(() => {});
  }, [isPremium]);

  const upgrade = async () => {
    setBusy(true);
    try {
      const res = await createFn({
        data: {
          promo_code: promo.trim() || null,
          billing_email: billingEmail.trim() || null,
        },
      });
      if (res.kind === "free") {
        toast.success("🎉 Welcome to Beta Creator Premium — 1 year on the house.");
        qc.invalidateQueries({ queryKey: ["premium-status"] });
        qc.invalidateQueries({ queryKey: ["my-profile"] });
        qc.invalidateQueries({ queryKey: ["beta50-slots"] });
        qc.invalidateQueries({ queryKey: ["marketplace-listing"] });
        setPromo("");
        return;
      }
      if (res.kind === "need_email") {
        setNeedsEmail(true);
        toast.message("Add an email address for your receipt to continue to checkout.");
        return;
      }
      setNeedsEmail(false);
      await loadPaystackInline();
      if (!window.PaystackPop) throw new Error("Paystack failed to load");
      const popup = new window.PaystackPop();
      popup.resumeTransaction(res.access_code);

      const reference = res.reference;
      const start = Date.now();
      while (Date.now() - start < 180_000) {
        await new Promise((r) => setTimeout(r, 4000));
        try {
          const v = await verifyFn({ data: { reference } });
          if (v.ok) {
            toast.success("Premium activated.");
            qc.invalidateQueries({ queryKey: ["premium-status"] });
            qc.invalidateQueries({ queryKey: ["my-profile"] });
            qc.invalidateQueries({ queryKey: ["marketplace-listing"] });
            return;
          }
        } catch {
          // keep polling; webhook is source of truth
        }
      }
      toast.message("Still confirming your payment. Premium activates as soon as it clears.");
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : "Couldn't start upgrade";
      toast.error(msg);
    } finally {
      setBusy(false);
    }
  };

  const upgradeWithPi = async () => {
    setPiBusy(true);
    try {
      // Read the current Supabase user id for payment metadata binding.
      const { supabase } = await import("@/integrations/supabase/client");
      const { data: sess } = await supabase.auth.getUser();
      const userId = sess.user?.id;
      if (!userId) throw new Error("Please sign in first.");

      await initPi();
      // Ensure the `payments` scope is granted for this session before
      // createPayment — otherwise Pi throws "Cannot create a payment without
      // 'payments' scope" for users who signed in without the Pi flow.
      const { authenticateWithPi } = await import("@/lib/pi-client");
      await authenticateWithPi();



      await new Promise<void>((resolve, reject) => {
        void createPiPayment(
          {
            amount: 240,
            memo: "SokoSauti Creators Premium — 1 month",
            metadata: { user_id: userId, purpose: "premium_subscription_1mo" },
          },
          {
            onReadyForServerApproval: (paymentId) => {
              void approvePiFn({ data: { paymentId } }).catch((e) => {
                console.error("[pi] approve failed", e);
                reject(e instanceof Error ? e : new Error("Approval failed"));
              });
            },
            onReadyForServerCompletion: (paymentId, txid) => {
              void completePiFn({ data: { paymentId, txid } })
                .then((res) => {
                  if (res?.testnet) {
                    toast.success(
                      "Test payment received on Pi testnet. Premium unlocks automatically once Pi mainnet is live.",
                    );
                  } else {
                    toast.success("Premium activated with Pi.");
                    qc.invalidateQueries({ queryKey: ["premium-status"] });
                    qc.invalidateQueries({ queryKey: ["my-profile"] });
                    qc.invalidateQueries({ queryKey: ["marketplace-listing"] });
                  }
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
      const msg = e instanceof Error ? e.message : "Pi payment failed";
      toast.error(msg);
    } finally {
      setPiBusy(false);
    }
  };

  const cancelMut = useMutation({
    mutationFn: () => cancelFn(),
    onSuccess: () => {
      toast("Premium will end on the expiry date.");
      qc.invalidateQueries({ queryKey: ["premium-status"] });
    },
    onError: (e: unknown) => toast.error(e instanceof Error ? e.message : "Couldn't cancel"),
  });

  const slotsRemaining = slots?.remaining ?? null;
  const listed = listing?.status === "listed";

  if (isPremium) {
    return (
      <section className="space-y-3 rounded-2xl bg-gradient-primary p-5 text-primary-foreground shadow-glow">
        <div className="flex items-center gap-2">
          <VerifiedBadge className="h-6 w-6" />
          <h2 className="font-display text-lg font-bold">Premium · Verified</h2>
        </div>
        <ul className="space-y-1 text-xs opacity-90">
          <li>· Blue tick on your profile</li>
          <li>· Brand collab briefs land in your inbox</li>
          <li>· Ad-free across the app</li>
          <li>
            ·{" "}
            {listed
              ? "Live on the SokoSauti brands marketplace"
              : "Marketplace listing: pending — goes live the moment the brands marketplace is wired up"}
          </li>
        </ul>
        {expiresAt && (
          <p className="text-xs opacity-90">
            {cancelled ? "Ends" : "Renews"} on {expiresAt.toLocaleDateString()}
          </p>
        )}
        {!cancelled && (
          <button
            onClick={() => cancelMut.mutate()}
            disabled={cancelMut.isPending}
            className="rounded-full bg-black/25 px-4 py-2 text-xs font-semibold"
          >
            {cancelMut.isPending ? "…" : "Cancel auto-renewal"}
          </button>
        )}
      </section>
    );
  }

  return (
    <section className="space-y-3 rounded-2xl bg-surface p-5">
      <div className="flex items-center gap-2">
        <Crown className="h-5 w-5 text-primary" />
        <h2 className="font-display text-lg font-bold">Go Premium · KES 2,600 / month</h2>
      </div>
      <ul className="space-y-1 text-xs text-muted-foreground">
        <li>✓ Verified blue tick</li>
        <li>✓ Receive brand collab briefs in your inbox</li>
        <li>✓ Ad-free experience</li>
        <li>✓ Eligible for the SokoSauti brands marketplace (rolling out)</li>
      </ul>
      {slotsRemaining !== null && slotsRemaining > 0 && (
        <p className="rounded-xl bg-primary/10 px-3 py-2 text-xs font-semibold text-primary">
          <Sparkles className="mr-1 inline h-3 w-3" />
          {slotsRemaining} of 50 free Beta Creator slots left — use code{" "}
          <code className="rounded bg-primary/20 px-1 font-mono">betacreator-50</code> for 1 free year
        </p>

      )}
      <div className="flex items-center gap-2 rounded-2xl bg-surface-elevated px-3">
        <Tag className="h-4 w-4 text-muted-foreground" />
        <input
          value={promo}
          onChange={(e) => setPromo(e.target.value)}
          placeholder="Promo code (optional)"
          className="flex-1 bg-transparent py-3 text-sm outline-none"
        />
      </div>
      {needsEmail && (
        <div className="space-y-1">
          <label className="flex items-center gap-2 rounded-2xl bg-surface-elevated px-3 focus-within:ring-2 focus-within:ring-primary">
            <Mail className="h-4 w-4 text-muted-foreground" />
            <input
              value={billingEmail}
              onChange={(e) => setBillingEmail(e.target.value)}
              type="email"
              inputMode="email"
              autoComplete="email"
              placeholder="Email address for your receipt"
              className="flex-1 bg-transparent py-3 text-base outline-none"
            />
          </label>
          <p className="text-[10px] text-muted-foreground">
            Pi Network accounts have no email, so Paystack needs one for the receipt. We'll save it
            to your account.
          </p>
        </div>
      )}
      <button
        onClick={upgrade}
        disabled={busy}
        className="w-full rounded-full bg-primary py-3 text-sm font-bold text-primary-foreground disabled:opacity-60"
      >
        {busy ? (
          <Loader2 className="mx-auto h-4 w-4 animate-spin" />
        ) : promo.trim() ? (
          "Apply promo"
        ) : (
          "Upgrade — KES 2,600 / month"
        )}
      </button>
      <p className="text-[10px] text-muted-foreground">
        Secure card & M-Pesa payment by Paystack. Card details never touch our servers.
      </p>

      {inPi && (
        <div className="mt-2 space-y-2 border-t border-border/50 pt-3">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold text-foreground">Or pay with Pi</p>
            <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-500">
              Testnet
            </span>
          </div>
          <button
            onClick={upgradeWithPi}
            disabled={piBusy}
            className="w-full rounded-full bg-[#8a2be2] py-3 text-sm font-bold text-white disabled:opacity-60"
          >
            {piBusy ? (
              <Loader2 className="mx-auto h-4 w-4 animate-spin" />
            ) : (
              "Test 240 π payment (testnet)"
            )}
          </button>
          <p className="text-[10px] text-muted-foreground">
            Pi is on testnet — this only tests the wallet flow and does <strong>not</strong> unlock
            Premium yet. When Pi mainnet goes live, the same 240 π payment will activate Premium
            automatically. To get Premium today, use Paystack above (promo code still works while
            free Beta Creator slots last).
          </p>
        </div>
      )}
    </section>
  );
}
