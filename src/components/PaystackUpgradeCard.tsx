import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ChevronRight, Crown, Loader2 } from "lucide-react";
import { VerifiedBadge } from "@/components/VerifiedBadge";
import { describeStatus, money, paidWithLabel } from "@/components/billing/premium-status";
import { usePremiumBilling } from "@/hooks/usePremiumBilling";
import { useBillingCurrency } from "@/lib/billing-currency";
import { settingsGapsHint } from "@/lib/billing/listing-readiness";
import { PRICING } from "@/lib/billing/pricing";
import { myMarketplaceListingStatus } from "@/lib/paystack.functions";
import { cn } from "@/lib/utils";

/**
 * Premium at a glance for the settings page: one status line and a link to
 * /billing, where plans, payments and changes live.
 */
export function PaystackUpgradeCard() {
  const { subscription, currencies, listingGaps, profileGaps, loading } = usePremiumBilling();
  const [currency] = useBillingCurrency(subscription, currencies);
  const listingFn = useServerFn(myMarketplaceListingStatus);
  const isPremium = subscription?.plan === "premium";
  const { data: listing } = useQuery({
    queryKey: ["marketplace-listing"],
    queryFn: () => listingFn(),
    enabled: isPremium,
  });

  if (loading) {
    return (
      <section className="grid place-items-center rounded-2xl bg-surface p-5">
        <Loader2 className="h-4 w-4 animate-spin text-primary" />
      </section>
    );
  }

  const status = describeStatus(subscription, new Date(), currency);
  const warning = status.tone === "warning";

  if (isPremium && subscription) {
    return (
      <section className="space-y-3 rounded-2xl bg-gradient-primary p-5 text-primary-foreground shadow-glow">
        <div>
          <div className="flex items-center gap-2">
            <VerifiedBadge className="h-6 w-6" />
            <h2 className="font-display text-lg font-bold">Premium</h2>
          </div>
          <p className="mt-0.5 text-xs font-semibold opacity-80">{paidWithLabel(subscription)}</p>
        </div>
        <p
          className={cn(
            "text-sm leading-relaxed",
            warning ? "rounded-xl bg-black/25 px-3 py-2 font-medium" : "opacity-90",
          )}
        >
          {status.line}
        </p>
        {profileGaps.length > 0 ? (
          // pushToMarketplace sends nothing for an incomplete profile.
          <p className="rounded-xl bg-black/25 px-3 py-2 text-xs font-medium">
            Your marketplace listing is on hold until you add: {settingsGapsHint(profileGaps)}
          </p>
        ) : (
          listing && (
            <p className="text-xs opacity-90">
              {listing.status === "listed"
                ? "Live on the SokoSauti brands marketplace"
                : "Marketplace listing: pending"}
            </p>
          )
        )}
        <Link
          to="/billing"
          className="inline-flex items-center gap-1 rounded-full bg-black/25 px-4 py-2 text-xs font-semibold"
        >
          Manage Premium <ChevronRight className="h-3.5 w-3.5" />
        </Link>
      </section>
    );
  }

  return (
    <section className="space-y-3 rounded-2xl bg-surface p-5">
      <div className="flex items-center gap-2">
        <Crown className="h-5 w-5 text-primary" />
        <h2 className="font-display text-lg font-bold">
          Go Premium · {money(currency, PRICING[currency].premium.monthly)}/month
        </h2>
      </div>
      <p
        className={cn(
          "text-xs leading-relaxed",
          warning
            ? "rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 text-foreground"
            : "text-muted-foreground",
        )}
      >
        {status.line}
      </p>
      {listingGaps.length > 0 && (
        <p className="text-[11px] text-muted-foreground">
          Premium needs a complete marketplace profile. Still missing:{" "}
          {settingsGapsHint(listingGaps)}
        </p>
      )}
      <Link
        to="/billing"
        className="flex w-full items-center justify-center gap-1 rounded-full bg-primary py-3 text-sm font-bold text-primary-foreground"
      >
        See Premium <ChevronRight className="h-4 w-4" />
      </Link>
    </section>
  );
}
