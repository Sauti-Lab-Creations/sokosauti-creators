import { Check } from "lucide-react";
import { haptic } from "@/lib/android/haptics";
import { cn } from "@/lib/utils";
import { FOCUS } from "@/components/collab/ui";
import { STATE_LAYER } from "./composerHooks";

/**
 * The Material 3 switch (spec S5 item 7): a 52×32 track inside a 48 px hit area. On, a primary
 * track with a dark 24 px thumb and a check; off, a #231E1B track with a muted outline and a 16 px
 * thumb. The thumb moves and grows by transform only. `tick` on every change.
 */
export function M3Switch({
  checked,
  onChange,
  label,
  labelledBy,
  describedBy,
  disabled,
  className,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  /** The spoken name, when no visible label names it through `labelledBy`. */
  label?: string;
  labelledBy?: string;
  describedBy?: string;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={labelledBy ? undefined : label}
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      disabled={disabled}
      onClick={() => {
        haptic("tick");
        onChange(!checked);
      }}
      className={cn(
        "relative grid h-12 w-[60px] shrink-0 place-items-center rounded-full disabled:opacity-40",
        FOCUS,
        STATE_LAYER,
        className,
      )}
    >
      <span
        aria-hidden
        className={cn(
          "relative block h-8 w-[52px] rounded-full",
          checked ? "bg-primary" : "bg-secondary ring-2 ring-inset ring-muted-foreground",
        )}
      >
        <span
          className={cn(
            "absolute left-1 top-1 grid h-6 w-6 place-items-center rounded-full transition-transform duration-150 ease-standard motion-reduce:transition-none",
            checked
              ? "translate-x-5 scale-100 bg-background"
              : "translate-x-0 scale-[0.667] bg-muted-foreground",
          )}
        >
          {checked && <Check className="h-4 w-4 text-primary" strokeWidth={3} />}
        </span>
      </span>
    </button>
  );
}
