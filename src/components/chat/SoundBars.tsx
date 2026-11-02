/**
 * A sound toggle's voice bars (creators-social SPEC §7, §8.2): five, the middle one orange; flat
 * with a slash when muted. `speaking` makes them talk while sound plays (still under reduced
 * motion, styles.css `story-talk`).
 */
export function SoundBars({ muted, speaking = false }: { muted: boolean; speaking?: boolean }) {
  const heights = muted ? [2, 2, 2, 2, 2] : [6, 10, 14, 10, 6];
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden
      className={`h-5 w-5 ${speaking && !muted ? "story-talk" : ""}`}
    >
      {heights.map((h, i) => (
        <rect
          key={i}
          x={3 + i * 4}
          y={12 - h / 2}
          width={2}
          height={h}
          rx={1}
          fill={i === 2 ? "var(--primary)" : "#fff"}
        />
      ))}
      {muted && <path d="M4 20 20 4" stroke="#fff" strokeWidth={2} strokeLinecap="round" />}
    </svg>
  );
}
