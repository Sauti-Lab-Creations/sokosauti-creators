import { useCallback } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useSession } from "@/hooks/use-session";
import { myPremiumBilling, type PremiumRow } from "@/lib/billing.functions";
import type { ListingGap } from "@/lib/billing/listing-readiness";

export type { PremiumRow, ListingGap };
export {
  formatPlanDate,
  pendingChangeOf,
  rowBilling,
  rowCurrency,
  type PendingChange,
} from "@/components/billing/premium-status";

const EMPTY_GAPS: ListingGap[] = [];

/** Query key of the account's Premium row; invalidate it after any payment, change or profile edit. */
export const PREMIUM_BILLING_KEY = "premium-billing";

/**
 * The signed-in account's Premium row (settled on read), plus the currencies
 * checkout can charge in. `subscription` is null for an account that never
 * had Premium: that reads as Free.
 */
export function usePremiumBilling() {
  const { user, loading: sessionLoading } = useSession();
  const fn = useServerFn(myPremiumBilling);
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: [PREMIUM_BILLING_KEY, user?.id],
    queryFn: () => fn(),
    enabled: !!user,
  });

  /** Re-read the row and everything that mirrors it (profile flags, listing). */
  const refresh = useCallback(() => {
    void qc.invalidateQueries({ queryKey: [PREMIUM_BILLING_KEY] });
    void qc.invalidateQueries({ queryKey: ["my-profile"] });
    void qc.invalidateQueries({ queryKey: ["premium-status"] });
    void qc.invalidateQueries({ queryKey: ["directory-listing"] });
  }, [qc]);

  return {
    user,
    subscription: query.data?.subscription ?? null,
    currencies: query.data?.currencies ?? null,
    /** What the profile lacks before Premium can START; empty for renewals and complete profiles. */
    listingGaps: query.data?.listingGaps ?? EMPTY_GAPS,
    /** What the profile lacks for the directory listing, renewals included; it never blocks a payment. */
    profileGaps: query.data?.profileGaps ?? EMPTY_GAPS,
    /** Creator or brand; null until read, or when it couldn't be (the lists then name only the badge). */
    accountKind: query.data?.accountKind ?? null,
    /** The row has been read (it may be null). */
    loaded: query.isSuccess,
    loading: sessionLoading || (!!user && query.isPending),
    error: query.error,
    refresh,
  };
}
