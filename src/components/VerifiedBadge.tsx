import { cn } from "@/lib/utils";

type Props = {
  className?: string;
  title?: string;
};

/**
 * SokoSauti verified mark — scalloped blue badge with a white check.
 * Used wherever a creator has verified === true (premium-verified creators).
 * The SVG includes its own background, so render it directly without a
 * surrounding colored circle.
 */
export function VerifiedBadge({ className, title = "Verified creator" }: Props) {
  return (
    <svg
      viewBox="0 0 24 24"
      role="img"
      aria-label={title}
      className={cn("inline-block shrink-0", className)}
    >
      <title>{title}</title>
      {/* 12-point rounded scalloped burst */}
      <path
        fill="#1D9BF0"
        d="M12 1.6l1.84 1.34 2.24-.42.96 2.07 2.07.96-.42 2.24L20.4 9.6l-1.34 1.84.42 2.24-2.07.96-.96 2.07-2.24-.42L12 17.6l-1.84-1.31-2.24.42-.96-2.07-2.07-.96.42-2.24L3.6 9.6l1.34-1.84-.42-2.24 2.07-.96.96-2.07 2.24.42L12 1.6z"
      />
      <path
        fill="#FFFFFF"
        d="M10.6 13.4l-2.2-2.2-1.25 1.25 3.45 3.45 6.4-6.4-1.25-1.25z"
      />
    </svg>
  );
}
