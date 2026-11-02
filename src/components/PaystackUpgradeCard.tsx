import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Check, ChevronRight, Crown, Loader2 } from "lucide-react";
import { VerifiedBadge } from "@/components/VerifiedBadge";
import { describeStatus, money, paidWithLabel } from "@/components/billing/premium-status";
import { premiumBenefits, premiumNote, upgradeCardTitle } from "@/components/billing/copy";
import { usePremiumBilling } from "@/hooks/usePremiumBilling";
import { useBillingCurrency } from "@/lib/billing-currency";
import { settingsGapsHint } from "@/lib/billing/listing-readiness";
import { PRICING } from "@/lib/billing/pricing";
import { myDirectoryListingStatus } from "@/lib/paystack.functions";
import { useAppHidesPurchases } from "@/hooks/useAppHidesPurchases";
import { appModeStatus } from "@/lib/appModeText";
import { cn } from "@/lib/utils";

/**
 * Premium at a glance on the settings page: what it includes for this kind of account (a creator
 * or a brand, src/components/billing/copy.ts), the price, and the one thing that matters right now
 * (listing held, renewal due, and so on).
 * Plans and payments live on /billing.
 *
 * In the Android app it is the web's card while the app takes payments
 * (`APP_PURCHASES = "web_checkout"`, src/lib/appPurchases.ts). Under
 * "play_billing" nothing here buys: a Free account sees no card (not even a
 * loading placeholder), and a Premium account sees its read-only status with
 * no link to the billing page.
 */
export function PaystackUpgradeCard() {
  const readOnly = useAppHidesPurchases();
  const { subscription, currencies, profileGaps, accountKind, loading } = usePremiumBilling();
  const [currency] = useBillingCurrency(subscription, currencies);
  const listingFn = useServerFn(myDirectoryListingStatus);
  const isPremium = subscription?.plan === "premium";
  // A brand account is never listed in the Creator Directory: no listing line, no listing read.
  const creator = accountKind === "creator";
  const { data: listing } = useQuery({
    queryKey: ["directory-listing"],
    queryFn: () => listingFn(),
    enabled: isPremium && creator,
  });
  const note = premiumNote(accountKind);

  if (loading) {
    // Read-only, nothing shows until the plan is known: a Free account never gets a card.
    if (readOnly) return null;
    return (
      <div className="grid h-40 place-items-center rounded-3xl bg-surface ring-1 ring-inset ring-border/60">
        <Loader2 className="h-4 w-4 animate-spin text-primary" aria-hidden />
        <span role="status" className="sr-only">
          Loading Premium
        </span>
      </div>
    );
  }

  const status = readOnly
    ? appModeStatus(subscription, new Date())
    : describeStatus(subscription, new Date(), currency, accountKind);
  const warning = status.tone === "warning";

  if (isPremium && subscription) {
    return (
      <section
        aria-labelledby="premium-title"
        className="relative overflow-hidden rounded-3xl bg-gradient-primary p-5 text-primary-foreground shadow-glow"
      >
        <div
          aria-hidden
          className="pointer-events-none absolute -right-12 -top-12 h-44 w-44 rounded-full bg-white/20 blur-3xl"
        />
        <div className="relative space-y-4">
          <div className="flex items-center gap-3">
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-black/20">
              <VerifiedBadge className="h-6 w-6" kind={accountKind ?? undefined} />
            </span>
            <div className="min-w-0">
              <h2 id="premium-title" className="font-display text-lg font-bold leading-tight">
                Premium
              </h2>
              <p className="text-xs font-semibold opacity-80">{paidWithLabel(subscription)}</p>
            </div>
          </div>

          <p
            className={cn(
              "text-sm leading-relaxed",
              warning
                ? "rounded-2xl bg-black/40 px-3.5 py-2.5 font-medium text-white"
                : "opacity-90",
            )}
          >
            {status.line}
          </p>

          {!creator ? null : profileGaps.length > 0 ? (
            // pushToDirectory sends nothing for an incomplete profile.
            <p className="rounded-2xl bg-black/40 px-3.5 py-2.5 text-xs font-medium leading-relaxed text-white">
              Your directory listing is on hold until you add: {settingsGapsHint(profileGaps)}
            </p>
          ) : (
            listing && (
              <p className="flex items-center gap-2 text-xs font-semibold opacity-90">
                <Check className="h-3.5 w-3.5" aria-hidden />
                {listing.status === "listed"
                  ? "Live in the SokoSauti Creator Directory"
                  : "Directory listing: pending"}
              </p>
            )
          )}

          {!readOnly && (
            <Link
              to="/billing"
              className="inline-flex items-center gap-1 rounded-full bg-black/40 px-4 py-2.5 text-xs font-bold text-white transition hover:bg-black/50"
            >
              Manage Premium <ChevronRight className="h-3.5 w-3.5" aria-hidden />
            </Link>
          )}
        </div>
      </section>
    );
  }

  // Read-only (the app under Play Billing): no invitation to buy Premium.
  if (readOnly) return null;

  // The free state is an invitation, not a second copy of the page: the benefits, the
  // price and one action. The listing gaps are already in the meter at the top.
  return (
    <section
      aria-labelledby="premium-title"
      className="relative overflow-hidden rounded-3xl bg-surface p-5 shadow-card ring-1 ring-inset ring-primary/25"
    >
      <div
        aria-hidden
        className="pointer-events-none absolute -right-16 -top-16 h-52 w-52 rounded-full bg-primary/20 blur-3xl"
      />
      <div className="relative space-y-5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-primary">
              Premium
            </p>
            <h2 id="premium-title" className="mt-1 font-display text-xl font-bold leading-tight">
              {upgradeCardTitle(accountKind)}
            </h2>
          </div>
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-gradient-primary text-primary-foreground shadow-glow">
            <Crown className="h-5 w-5" aria-hidden />
          </span>
        </div>

        <p className="font-display text-3xl font-bold tracking-tight">
          {money(currency, PRICING[currency].premium.monthly)}
          <span className="text-sm font-medium text-muted-foreground"> / month</span>
        </p>

        <ul className="space-y-2.5">
          {premiumBenefits(accountKind).map((b) => (
            <li key={b} className="flex items-start gap-2.5 text-sm">
              <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-primary/15 text-primary">
                <Check className="h-3 w-3" strokeWidth={3} aria-hidden />
              </span>
              {b}
            </li>
          ))}
        </ul>
        {note && <p className="text-xs leading-relaxed text-muted-foreground">{note}</p>}

        {warning && (
          <p className="rounded-2xl border border-warning/40 bg-warning/10 px-3.5 py-2.5 text-xs leading-relaxed text-foreground">
            {status.line}
          </p>
        )}

        <Link
          to="/billing"
          className="flex w-full items-center justify-center gap-1.5 rounded-2xl bg-gradient-primary py-3.5 text-sm font-bold text-primary-foreground shadow-glow transition active:scale-[0.99] motion-reduce:active:scale-100"
        >
          See plans and pay <ChevronRight className="h-4 w-4" aria-hidden />
        </Link>
      </div>
    </section>
  );
}
