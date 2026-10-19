import { useCallback } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useSession } from "@/hooks/use-session";
import { myPremiumBilling, type PremiumRow } from "@/lib/billing.functions";

export type { PremiumRow };
export {
  formatPlanDate,
  pendingChangeOf,
  rowBilling,
  rowCurrency,
  type PendingChange,
} from "@/components/billing/premium-status";

/** Query key of the account's Premium row; invalidate it after any payment or change. */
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
    void qc.invalidateQueries({ queryKey: ["marketplace-listing"] });
  }, [qc]);

  return {
    user,
    subscription: query.data?.subscription ?? null,
    currencies: query.data?.currencies ?? null,
    /** The row has been read (it may be null). */
    loaded: query.isSuccess,
    loading: sessionLoading || (!!user && query.isPending),
    error: query.error,
    refresh,
  };
}
