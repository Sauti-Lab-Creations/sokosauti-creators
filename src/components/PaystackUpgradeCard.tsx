import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { BadgeCheck, Crown, Loader2, Sparkles, Tag } from "lucide-react";
import {
  beta50SlotsRemaining,
  cancelPremium,
  createPaystackUpgrade,
  getPaystackPublicKey,
  myPremiumStatus,
  verifyPaystackUpgrade,
} from "@/lib/paystack.functions";

declare global {
  interface Window {
    PaystackPop?: {
      resumeTransaction: (accessCode: string) => void;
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
  const pubKeyFn = useServerFn(getPaystackPublicKey);

  const { data: status } = useQuery({ queryKey: ["premium-status"], queryFn: () => statusFn() });
  const { data: slots } = useQuery({ queryKey: ["beta50-slots"], queryFn: () => slotsFn() });
  useQuery({ queryKey: ["paystack-pubkey"], queryFn: () => pubKeyFn(), staleTime: Infinity });

  const [promo, setPromo] = useState("");
  const [busy, setBusy] = useState(false);

  const isPremium = !!status?.is_premium;
  const expiresAt = status?.grant?.expires_at ? new Date(status.grant.expires_at) : null;
  const cancelled = !!status?.grant?.cancelled_at;

  useEffect(() => {
    // Pre-load Paystack JS so first click feels instant
    if (!isPremium) loadPaystackInline().catch(() => {});
  }, [isPremium]);

  const upgrade = async () => {
    setBusy(true);
    try {
      const res = await createFn({ data: { promo_code: promo.trim() || null } });
      if (res.kind === "free") {
        toast.success("🎉 Welcome to Beta Creator Premium — 1 month on the house.");
        qc.invalidateQueries({ queryKey: ["premium-status"] });
        qc.invalidateQueries({ queryKey: ["my-profile"] });
        qc.invalidateQueries({ queryKey: ["beta50-slots"] });
        setPromo("");
        return;
      }
      // Paid — open Paystack inline popup
      await loadPaystackInline();
      if (!window.PaystackPop) throw new Error("Paystack failed to load");
      window.PaystackPop.resumeTransaction(res.access_code);
      // Poll verification for up to 2 min
      const reference = res.reference;
      const start = Date.now();
      while (Date.now() - start < 120_000) {
        await new Promise((r) => setTimeout(r, 4000));
        try {
          const v = await verifyFn({ data: { reference } });
          if (v.ok) {
            toast.success("Premium activated. Welcome to the marketplace.");
            qc.invalidateQueries({ queryKey: ["premium-status"] });
            qc.invalidateQueries({ queryKey: ["my-profile"] });
            return;
          }
        } catch {
          // keep polling; webhook is the source of truth
        }
      }
      toast.message("Still confirming your payment. We'll activate Premium as soon as it clears.");
    } catch (e: any) {
      toast.error(e?.message ?? "Couldn't start upgrade");
    } finally {
      setBusy(false);
    }
  };

  const cancelMut = useMutation({
    mutationFn: () => cancelFn(),
    onSuccess: () => {
      toast("Premium will end on the expiry date.");
      qc.invalidateQueries({ queryKey: ["premium-status"] });
    },
    onError: (e: any) => toast.error(e?.message ?? "Couldn't cancel"),
  });

  const slotsRemaining = slots?.remaining ?? null;

  if (isPremium) {
    return (
      <section className="space-y-3 rounded-2xl bg-gradient-primary p-5 text-primary-foreground shadow-glow">
        <div className="flex items-center gap-2">
          <BadgeCheck className="h-5 w-5" />
          <h2 className="font-display text-lg font-bold">Premium · Verified</h2>
        </div>
        <ul className="space-y-1 text-xs opacity-90">
          <li>· Blue tick on your profile</li>
          <li>· Listed in the SokoSauti creators marketplace</li>
          <li>· Brand collabs land in your inbox</li>
          <li>· Ad-free across the app</li>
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
        <h2 className="font-display text-lg font-bold">Go Premium · $20/month</h2>
      </div>
      <ul className="space-y-1 text-xs text-muted-foreground">
        <li>✓ Verified blue tick</li>
        <li>✓ Listed in the SokoSauti brands marketplace</li>
        <li>✓ Receive brand collab briefs in your inbox</li>
        <li>✓ Ad-free experience</li>
      </ul>
      {slotsRemaining !== null && slotsRemaining > 0 && (
        <p className="rounded-xl bg-primary/10 px-3 py-2 text-xs font-semibold text-primary">
          <Sparkles className="mr-1 inline h-3 w-3" />
          {slotsRemaining} of 50 free Beta Creator slots left — use code{" "}
          <code className="rounded bg-primary/20 px-1 font-mono">betacreator-50</code>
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
      <button
        onClick={upgrade}
        disabled={busy}
        className="w-full rounded-full bg-primary py-3 text-sm font-bold text-primary-foreground disabled:opacity-60"
      >
        {busy ? <Loader2 className="mx-auto h-4 w-4 animate-spin" /> : promo.trim() ? "Apply promo" : "Upgrade — $20/month"}
      </button>
      <p className="text-[10px] text-muted-foreground">
        Secure payment by Paystack. We never store your card details.
      </p>
    </section>
  );
}
