import type { AccountKind } from "@/lib/account-kind";
import { cn } from "@/lib/utils";
import { BADGE_TITLE } from "@/lib/verifiedBadge";

type Props = {
  className?: string;
  /** Whose badge it is: its spoken name says "Verified brand" for a brand account. */
  kind?: AccountKind;
  title?: string;
};

/**
 * SokoSauti verification badge: scalloped blue badge with a white check. It is Premium's
 * (src/lib/verifiedBadge.ts: shown only while `verified` and `is_premium`). The SVG ships its own
 * background, so place it directly (no surrounding colored ring).
 */
export function VerifiedBadge({ className, kind, title = BADGE_TITLE[kind ?? "creator"] }: Props) {
  return (
    <svg
      viewBox="0 0 24 24"
      role="img"
      aria-label={title}
      className={cn("inline-block shrink-0", className)}
    >
      <title>{title}</title>
      <path
        fill="#1D9BF0"
        d="M22.25 12c0-1.43-.88-2.67-2.19-3.34.46-1.39.2-2.9-.81-3.91s-2.52-1.27-3.91-.81c-.66-1.31-1.91-2.19-3.34-2.19s-2.67.88-3.33 2.19c-1.4-.46-2.91-.2-3.92.81S3.48 7.27 3.94 8.66C2.63 9.32 1.75 10.57 1.75 12s.88 2.67 2.19 3.34c-.46 1.39-.2 2.9.81 3.91s2.52 1.26 3.91.81c.67 1.31 1.91 2.19 3.34 2.19s2.68-.88 3.34-2.19c1.39.45 2.9.2 3.91-.81s1.27-2.52.81-3.91c1.31-.67 2.19-1.91 2.19-3.34z"
      />
      <path fill="#FFFFFF" d="M10.54 16.2L6.8 12.46l1.41-1.42 2.26 2.26 4.8-5.23 1.47 1.36z" />
    </svg>
  );
}
