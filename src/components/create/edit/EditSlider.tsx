import { useRef } from "react";
import * as SliderPrimitive from "@radix-ui/react-slider";
import { haptic } from "@/lib/android/haptics";
import { cn } from "@/lib/utils";

/**
 * The Edit layer's slider (create-v3 5.4 and 5.5): a Radix slider with a 48 px thumb hit area.
 * The value moves the preview on every step (`onChange`) and is committed when let go, or on each
 * key press (`onCommit`). A slider from −100 to 100 marks its centre, ticks as it crosses 0, and a
 * double-tap on the thumb puts it back to 0 (`onReset`). The reset holds until that finger lifts: a
 * finger always moves a pixel or two, and the thumb (which keeps the pointer) would follow it.
 */
export function EditSlider({
  value,
  min,
  max,
  label,
  valueText,
  onChange,
  onCommit,
  onReset,
  className = "h-8",
}: {
  value: number;
  min: number;
  max: number;
  /** The thumb's spoken name. */
  label: string;
  /** The value as spoken: "70 percent", "Contrast plus 12". */
  valueText: string;
  onChange: (v: number) => void;
  onCommit: (v: number) => void;
  onReset?: () => void;
  /** The row's height (the thumb's hit area reaches 48 px either way). */
  className?: string;
}) {
  const centred = min < 0 && max > 0;
  const last = useRef(value);
  // The last tap on the thumb (none yet: a first tap in the page's first 300 ms is no double-tap).
  const tap = useRef(-Infinity);
  /** A double-tap reset is held: moves and the release's commit are ignored until the finger lifts. */
  const resetHeld = useRef(false);
  const pct = (v: number) => ((v - min) / (max - min)) * 100;
  return (
    <SliderPrimitive.Root
      value={[value]}
      min={min}
      max={max}
      step={1}
      onValueChange={([v]) => {
        if (resetHeld.current) return;
        // The detent: a tick as the value crosses (or lands on) 0.
        if (centred && (v === 0 || Math.sign(v) !== Math.sign(last.current))) haptic("tick");
        last.current = v;
        onChange(v);
      }}
      onValueCommit={([v]) => {
        if (!resetHeld.current) onCommit(v);
      }}
      className={cn("relative flex w-full touch-none select-none items-center", className)}
    >
      <SliderPrimitive.Track className="relative h-1 w-full grow rounded-full bg-white/20">
        {centred ? (
          // Filled from the centre to the value, so "+12" and "−12" read apart.
          <span
            aria-hidden
            className="absolute inset-y-0 rounded-full bg-primary"
            style={{
              left: `${Math.min(pct(0), pct(value))}%`,
              width: `${Math.abs(pct(value) - pct(0))}%`,
            }}
          />
        ) : (
          <SliderPrimitive.Range className="absolute h-full rounded-full bg-primary" />
        )}
      </SliderPrimitive.Track>
      {centred && (
        <span
          aria-hidden
          className="pointer-events-none absolute left-1/2 top-1/2 h-3 w-0.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white/60"
        />
      )}
      <SliderPrimitive.Thumb
        aria-label={label}
        aria-valuetext={valueText}
        onPointerDown={() => {
          if (!onReset) return;
          const now = performance.now();
          if (now - tap.current < 300) {
            tap.current = -Infinity;
            resetHeld.current = true;
            onReset();
          } else tap.current = now;
        }}
        // Let go after the slider's own pointerup has run (it commits there), hence the timeout.
        onPointerUp={() => setTimeout(() => (resetHeld.current = false))}
        onPointerCancel={() => setTimeout(() => (resetHeld.current = false))}
        className={cn(
          "relative block h-5 w-5 rounded-full bg-white shadow-[0_1px_3px_rgb(0_0_0/0.5)] outline-none",
          "before:absolute before:-inset-3.5 before:content-['']",
          "focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-black",
        )}
      />
    </SliderPrimitive.Root>
  );
}
