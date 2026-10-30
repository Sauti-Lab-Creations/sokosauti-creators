/**
 * THE switch for purchases and sign-up in the creators Android app (the
 * Trusted Web Activity, detected by src/lib/appMode.ts). One line decides it:
 *
 * - "web_checkout" (now, owner decision 30 Oct 2026): the app is the website.
 *   Sign-up and account creation, Premium checkout through Paystack (card,
 *   M-Pesa, bank transfer, Apple Pay: every channel the web offers),
 *   renewals, plan changes, card management and the payment return on
 *   /billing all work inside the app, exactly as on the web.
 * - "play_billing" (once the app is in production on Google Play and the Play
 *   Billing build exists): the app shows Premium's status only and signs in
 *   only. Every control that buys, renews, upgrades or steers to a payment is
 *   hidden, and sign-up is a button that opens the web in the phone's browser.
 *
 * Changing it is this one line plus the Play Billing build. Everything that
 * hides keys on it: `useAppHidesPurchases` (src/hooks/useAppHidesPurchases.ts)
 * for React, and the pre-paint script's `data-app-purchases` attribute for the
 * markup that must hide before hydration (styles.css, `data-web-only`). App
 * mode itself (detection, status bar, back stack, the APP_PATHS allowlist)
 * runs in both positions. Both positions are tested (tests/appMode).
 */
export type AppPurchases = "web_checkout" | "play_billing";

export const APP_PURCHASES: AppPurchases = "web_checkout";

/** The <html> attribute the pre-paint script sets to the switch's value in app mode. */
export const APP_PURCHASES_ATTR = "data-app-purchases";

/**
 * Whether a page hides its purchase and sign-up surfaces: only in the
 * Android app, and only while the switch is "play_billing". The web never
 * hides them.
 */
export function purchasesHidden(appMode: boolean, setting: AppPurchases): boolean {
  return appMode && setting === "play_billing";
}
