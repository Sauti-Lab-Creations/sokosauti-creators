import { useAppMode } from "@/lib/appMode";
import { APP_PURCHASES, purchasesHidden } from "@/lib/appPurchases";

/**
 * React: true when this page must hide every control that buys, renews,
 * upgrades or steers to a payment, and must send sign-up to the browser.
 * That is the Android app with `APP_PURCHASES = "play_billing"`
 * (src/lib/appPurchases.ts); false on the web and, today, in the app.
 * False during SSR and the hydration pass, like `useAppMode`.
 *
 * Kept out of src/lib/appMode.ts on purpose: tests replace `useAppMode` with
 * vi.mock("@/lib/appMode"), and a hook inside that module would call the real one.
 */
export function useAppHidesPurchases(): boolean {
  return purchasesHidden(useAppMode(), APP_PURCHASES);
}
