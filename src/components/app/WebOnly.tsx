import type { ReactNode } from "react";
import { useAppHidesPurchases } from "@/hooks/useAppHidesPurchases";

/**
 * Renders its children on the web, in the PWA and in the Android app while it
 * takes payments like the web (`APP_PURCHASES = "web_checkout"`), and
 * `fallback` (or nothing) in the app under "play_billing"
 * (src/lib/appPurchases.ts). Use it around any control that buys, renews,
 * upgrades or steers toward a payment.
 */
export function WebOnly({ children, fallback }: { children: ReactNode; fallback?: ReactNode }) {
  return <>{useAppHidesPurchases() ? (fallback ?? null) : children}</>;
}
