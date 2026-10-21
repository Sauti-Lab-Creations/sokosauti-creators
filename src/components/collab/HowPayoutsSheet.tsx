import { howPayoutsWork } from "@/lib/collab/view";
import { CollabSheet } from "./CollabSheet";

/** The rules of getting paid as a numbered list. `only` picks steps (1-based). */
export function HowPayoutsBody({
  brand = "the brand",
  rail = "fiat",
  only,
}: {
  brand?: string;
  rail?: "pi" | "fiat";
  only?: number[];
}) {
  const steps = howPayoutsWork(brand, rail)
    .map((text, i) => ({ n: i + 1, text }))
    .filter((s) => !only || only.includes(s.n));
  return (
    <ol className="space-y-3">
      {steps.map((s, i) => (
        <li key={s.n} className="flex gap-3">
          <span
            aria-hidden
            className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-surface-elevated text-[12px] font-bold tabular-nums text-foreground/80"
          >
            {i + 1}
          </span>
          <span className="text-[15px] leading-[22px] text-foreground/90">{s.text}</span>
        </li>
      ))}
    </ol>
  );
}

export function HowPayoutsSheet({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <CollabSheet open={open} onOpenChange={onOpenChange} title="How payouts work">
      <div className="pt-1">
        <HowPayoutsBody />
      </div>
    </CollabSheet>
  );
}
