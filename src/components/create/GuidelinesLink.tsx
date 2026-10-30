import type { ReactNode } from "react";
import { newTabHref, useAppMode } from "@/lib/appMode";

/** The page the guidelines link opens: the public child safety standards. */
const GUIDELINES_PATH = "/child-safety";

/**
 * "Guidelines" in the composer's footer and the first-post acknowledgement (spec S5 and S11): the
 * child safety standards in a new tab over the app, so the flow and its draft stay as they are. In
 * the Android app the link carries `source=android` (newTabHref), so the same-site link guard
 * leaves it alone instead of loading the page in the app tab, which would lose the draft.
 */
export function GuidelinesLink({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  const appMode = useAppMode();
  return (
    <a
      href={newTabHref(GUIDELINES_PATH, appMode)}
      target="_blank"
      rel="noopener"
      className={className}
    >
      {children}
    </a>
  );
}
