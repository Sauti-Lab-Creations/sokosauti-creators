type Props = { className?: string; markOnly?: boolean };

// Brand mark: orange rounded triangle (play) with a stylized angular "S" cutout.
// Rendered as pure SVG so it is uniformly crisp at any size.
export function SokoSautiLogo({ className, markOnly = false }: Props) {
  const mark = (
    <svg viewBox="0 0 100 100" className="h-full w-auto" aria-hidden="true">
      {/* Rounded right-pointing triangle */}
      <path
        d="M18 14 L86 46 a6 6 0 0 1 0 8 L18 86 a6 6 0 0 1 -9 -5 L9 19 a6 6 0 0 1 9 -5 Z"
        fill="#F26B2A"
      />
      {/* Stylized angular S cutout in white */}
      <path
        d="M28 34 L60 34 L60 42 L40 42 L60 58 L60 66 L28 66 L28 58 L48 58 L28 42 Z"
        fill="#FFFFFF"
      />
    </svg>
  );

  if (markOnly) {
    return <span className={className}>{mark}</span>;
  }

  return (
    <span className={`inline-flex items-center gap-2 ${className ?? ""}`}>
      <span className="h-full aspect-square">{mark}</span>
      <span className="font-display text-[1.35em] font-bold leading-none tracking-tight text-[#F26B2A]">
        SokoSauti
      </span>
    </span>
  );
}
