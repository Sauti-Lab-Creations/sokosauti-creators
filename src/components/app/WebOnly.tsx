import type { ReactNode } from "react";
import { useAppMode } from "@/lib/appMode";

/**
 * Renders its children on the web and in the PWA, and `fallback` (or
 * nothing) in the Android app. Use it around any control that buys, renews,
 * upgrades or steers toward a payment.
 */
export function WebOnly({ children, fallback }: { children: ReactNode; fallback?: ReactNode }) {
  return <>{useAppMode() ? (fallback ?? null) : children}</>;
}
