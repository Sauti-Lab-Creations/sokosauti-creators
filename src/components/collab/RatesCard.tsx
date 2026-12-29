import { Check, ChevronRight, Tag } from "lucide-react";
import { cn } from "@/lib/utils";
import { currencyName, formatRate } from "@/lib/collab/format";
import type { DType, RateRow } from "@/lib/collab/model";
import { RATE_FIELDS, pricedCount, ratePlace, rateOf } from "@/lib/collab/rates";
import { FOCUS, ICON_TILE, LINK_QUIET, PRESS, SECTION, SKELETON } from "./ui";

/** "in US dollars (USD)", or "in XOF" when the code has no name. */
function currencyPhrase(code: string): string {
  const name = currencyName(code);
  return name ? `in ${name} (${code})` : `in ${code}`;
}

/** Your prices per format, never "$0": a missing or zero rate reads "Not set". */
export function RatesCard({
  rate,
  currency,
  state,
  onEdit,
  onRetry,
}: {
  rate: RateRow | null;
  /** The rate card's own currency code. */
  currency: string;
  state: "loading" | "error" | "ready";
  onEdit: (focus?: DType) => void;
  onRetry: () => void;
}) {
  const priced = pricedCount(rate);
  const firstUnset = rate ? RATE_FIELDS.find(([t]) => !(rateOf(rate, t)! > 0)) : RATE_FIELDS[0];
  const tile = cn(
    "flex min-h-[72px] min-w-0 flex-col items-start justify-center rounded-2xl bg-surface-elevated p-3.5 text-left",
    PRESS,
    FOCUS,
  );
  return (
    <section aria-labelledby="rates-title" className={SECTION}>
      <header className="flex items-start gap-3">
        <span className={ICON_TILE}>
          <Tag className="h-[18px] w-[18px]" strokeWidth={2.2} aria-hidden />
        </span>
        <div className="min-w-0 flex-1 pt-0.5">
          <h2 id="rates-title" className="font-display text-[17px] font-bold leading-tight">
            Your rates
          </h2>
          <p className="mt-1 text-[13px] leading-snug text-muted-foreground">
            What brands pay per format, {currencyPhrase(currency)}.
          </p>
        </div>
        <button
          type="button"
          onClick={() => onEdit()}
          disabled={state !== "ready"}
          className={cn(LINK_QUIET, "-mr-1 -mt-2.5 disabled:opacity-50")}
        >
          Edit
          <ChevronRight className="h-4 w-4" aria-hidden />
        </button>
      </header>

      {state === "error" ? (
        <div className="mt-3 flex min-h-11 items-center justify-between gap-2">
          <p className="text-[13px] leading-[18px] text-muted-foreground">
            We couldn't load your rates.
          </p>
          <button type="button" onClick={onRetry} className={cn(LINK_QUIET, "px-1")}>
            Try again
          </button>
        </div>
      ) : (
        <>
          {state === "ready" &&
            (priced === RATE_FIELDS.length ? (
              <p className="mt-3 flex min-h-11 items-center gap-2 text-[13px] font-semibold leading-[18px] text-success">
                <Check className="h-4 w-4 shrink-0" strokeWidth={3} aria-hidden />
                All {RATE_FIELDS.length} formats priced. Brands can book any of them.
              </p>
            ) : (
              <button
                type="button"
                onClick={() => onEdit(firstUnset?.[0])}
                className={cn(LINK_QUIET, "mt-1 text-[13px]")}
              >
                {priced} of {RATE_FIELDS.length} priced · Add {firstUnset?.[1]} rate
                <ChevronRight className="h-4 w-4" aria-hidden />
              </button>
            ))}
          <div className={cn("grid grid-cols-2 gap-2", state === "ready" ? "mt-2" : "mt-4")}>
            {RATE_FIELDS.map(([t, label], i) => {
              const v = rate ? rateOf(rate, t) : null;
              const text = formatRate(v, currency);
              const set = text !== "Not set";
              const wide = i === RATE_FIELDS.length - 1 && RATE_FIELDS.length % 2 === 1;
              return (
                <button
                  key={t}
                  type="button"
                  className={cn(tile, wide && "col-span-2")}
                  disabled={state !== "ready"}
                  onClick={() => onEdit(t)}
                  aria-label={`${label}, ${ratePlace(t)}: ${state === "ready" ? text : "loading"}. Edit`}
                >
                  <span className="block max-w-full truncate text-[13px] font-semibold text-muted-foreground">
                    {label}
                    <span className="font-normal"> · {ratePlace(t)}</span>
                  </span>
                  {state === "loading" ? (
                    <span aria-hidden className={cn(SKELETON, "mt-1.5 block h-[18px] w-[60px]")} />
                  ) : (
                    <span
                      className={cn(
                        "mt-0.5 block max-w-full truncate font-display tabular-nums",
                        set
                          ? "text-[18px] font-bold text-foreground"
                          : "text-[15px] font-semibold text-muted-foreground",
                      )}
                    >
                      {text}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </>
      )}
    </section>
  );
}
