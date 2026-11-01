import { useEffect, useRef, useState } from "react";
import * as AlertDialog from "@radix-ui/react-alert-dialog";
import { Image, LayoutGrid, Loader2, X } from "lucide-react";
import { KIND_ICON } from "@/lib/vocabulary";
import { cn } from "@/lib/utils";
import { FIELD_INPUT, FIELD_WELL } from "@/components/settings/SettingsPrimitives";
import { formatMoney, parseRateInput } from "@/lib/collab/format";
import type { DType, RateRow } from "@/lib/collab/model";
import { CollabSheet } from "./CollabSheet";
import { RATE_FIELDS, ratePlace, ratesCurrencyLine } from "@/lib/collab/rates";
import { BTN_DANGER, BTN_PRIMARY, BTN_SECONDARY, FOCUS } from "./ui";

/** Key `reel` is a Video on Home (Play), key `video` a Reel in the Reels tab (Clapperboard). */
const ICONS: Record<DType, typeof Image> = {
  photo: Image,
  reel: KIND_ICON.Reel,
  video: KIND_ICON.Video,
  post: LayoutGrid,
};

type Draft = Record<DType, string>;

const AMOUNT = /^\d+(\.\d{1,2})?$/;

/** "1,000" for display; the raw number while editing. */
function grouped(raw: string): string {
  const n = Number(raw);
  if (!raw || !AMOUNT.test(raw) || !Number.isFinite(n)) return raw;
  return new Intl.NumberFormat("en-US", {
    minimumFractionDigits: Number.isInteger(n) ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(n);
}

function draftFrom(rate: RateRow, legacy: boolean): Draft {
  const out = {} as Draft;
  for (const [t] of RATE_FIELDS) {
    const v = rate[`${t}_rate` as keyof RateRow] as number | null;
    out[t] = legacy || v == null || v <= 0 ? "" : String(v);
  }
  return out;
}

/** Edit your prices. Saves exactly the rate card the screen loaded, with the new prices. */
export function RateCardSheet({
  open,
  onOpenChange,
  initial,
  savedCurrency,
  focus,
  saving,
  onSave,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The full rate card row as loaded. */
  initial: RateRow;
  /** The currency SokoSauti has the rates stored in. */
  savedCurrency: string;
  focus?: DType;
  saving: boolean;
  onSave: (row: RateRow) => void;
}) {
  // SokoSauti now quotes in USD. Older cards saved in another currency start
  // empty so "KSh 5,000" is never re-saved as "$5,000".
  const legacy =
    savedCurrency !== "USD" &&
    RATE_FIELDS.some(([t]) => ((initial[`${t}_rate` as keyof RateRow] as number | null) ?? 0) > 0);
  const [draft, setDraft] = useState<Draft>(() => draftFrom(initial, legacy));
  const [editing, setEditing] = useState<DType | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const inputs = useRef<Partial<Record<DType, HTMLInputElement | null>>>({});

  useEffect(() => {
    if (open) setDraft(draftFrom(initial, legacy));
    // Reset only when the sheet opens; later refetches must not wipe an edit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const parsed = RATE_FIELDS.map(([t]) => [t, parseRateInput(draft[t])] as const);
  const valid = parsed.every(([, p]) => p.ok);
  const next = { ...initial };
  for (const [t, p] of parsed) if (p.ok) (next as Record<string, unknown>)[`${t}_rate`] = p.value;
  const base = draftFrom(initial, legacy);
  const strip = (v: string) => v.replace(/[,\s]/g, "");
  // Something typed differs from what the sheet opened with.
  const edited = RATE_FIELDS.some(([t]) => strip(draft[t]) !== base[t]);
  // The prices to save differ from the saved card.
  const dirty = RATE_FIELDS.some(
    ([t]) =>
      (initial[`${t}_rate` as keyof RateRow] ?? null) !==
      (next[`${t}_rate` as keyof RateRow] ?? null),
  );
  const anyPrice = parsed.some(([, p]) => p.ok && p.value != null);
  const canSave = valid && dirty && !saving && (!legacy || anyPrice);

  const requestClose = (o: boolean) => {
    if (o) return onOpenChange(true);
    if (edited && !saving) {
      setConfirmDiscard(true);
      return;
    }
    onOpenChange(false);
  };

  return (
    <>
      <CollabSheet
        open={open}
        onOpenChange={requestClose}
        title="Your rates"
        description="Brands book from these prices. Leave a box empty if you don't offer it."
        onOpenAutoFocus={(e) => {
          if (!focus) return;
          e.preventDefault();
          inputs.current[focus]?.focus();
        }}
        footer={
          <button
            type="button"
            disabled={!canSave}
            onClick={() => onSave(next)}
            className={BTN_PRIMARY}
          >
            {saving ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden />
                Saving…
              </>
            ) : (
              "Save rates"
            )}
          </button>
        }
      >
        {legacy && (
          <p className="mb-4 rounded-2xl bg-warning/10 p-3.5 text-[13px] leading-[18px] ring-1 ring-inset ring-warning/30">
            Your saved rates are in {savedCurrency}. SokoSauti now quotes rates in US dollars. Enter
            your prices in USD before saving.
          </p>
        )}
        <div className="space-y-3">
          {RATE_FIELDS.map(([t, label]) => {
            const Icon = ICONS[t];
            const p = parseRateInput(draft[t]);
            const id = `rate-${t}`;
            const old = initial[`${t}_rate` as keyof RateRow] as number | null;
            const hint = legacy && old && old > 0 ? `Was ${formatMoney(old, savedCurrency)}` : null;
            return (
              <div key={t}>
                <div className="flex items-center gap-3">
                  <span className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl bg-surface-elevated text-foreground/80">
                    <Icon className="h-[18px] w-[18px]" aria-hidden />
                  </span>
                  <label htmlFor={id} className="w-[76px] shrink-0">
                    <span className="block text-[15px] font-semibold leading-5">{label}</span>
                    <span className="block text-[12px] leading-4 text-muted-foreground">
                      {ratePlace(t)}
                    </span>
                  </label>
                  <div
                    className={cn(
                      FIELD_WELL,
                      "min-w-0 flex-1 pr-1",
                      !p.ok && "ring-destructive/70",
                    )}
                  >
                    <span className="text-base text-muted-foreground" aria-hidden>
                      $
                    </span>
                    <input
                      id={id}
                      ref={(el) => {
                        inputs.current[t] = el;
                      }}
                      type="text"
                      inputMode="decimal"
                      autoComplete="off"
                      placeholder="Not offered"
                      value={editing === t ? draft[t] : grouped(draft[t].replace(/[,\s]/g, ""))}
                      onFocus={() => {
                        setEditing(t);
                        setDraft((d) => ({ ...d, [t]: d[t].replace(/[,\s]/g, "") }));
                      }}
                      onBlur={() => setEditing(null)}
                      onChange={(e) => setDraft((d) => ({ ...d, [t]: e.target.value }))}
                      aria-invalid={!p.ok}
                      aria-describedby={!p.ok || hint ? `${id}-note` : undefined}
                      className={cn(FIELD_INPUT, "tabular-nums")}
                    />
                    {draft[t] !== "" && (
                      <button
                        type="button"
                        aria-label={`Clear ${label} rate`}
                        onClick={() => {
                          setDraft((d) => ({ ...d, [t]: "" }));
                          inputs.current[t]?.focus();
                        }}
                        className={cn(
                          "grid h-11 w-11 shrink-0 place-items-center rounded-full text-muted-foreground",
                          FOCUS,
                        )}
                      >
                        <X className="h-4 w-4" aria-hidden />
                      </button>
                    )}
                  </div>
                </div>
                {(!p.ok || hint) && (
                  <p
                    id={`${id}-note`}
                    className={cn(
                      "mt-1 pl-[120px] text-[13px] leading-[18px]",
                      p.ok ? "text-muted-foreground" : "text-destructive",
                    )}
                  >
                    {p.ok ? hint : "Enter an amount above 0, or leave it empty."}
                  </p>
                )}
              </div>
            );
          })}
        </div>
        <p className="mt-4 text-[13px] leading-[18px] text-muted-foreground">
          {ratesCurrencyLine("USD")}
        </p>
        <p className="mt-1 text-[13px] leading-[18px] text-muted-foreground">
          You receive each booking minus the 5% SokoSauti fee.
        </p>
      </CollabSheet>

      <AlertDialog.Root open={confirmDiscard} onOpenChange={setConfirmDiscard}>
        <AlertDialog.Portal>
          <AlertDialog.Overlay className="fixed inset-0 z-[110] bg-black/70 motion-reduce:animate-none" />
          <AlertDialog.Content className="fixed inset-x-4 bottom-[max(1rem,env(safe-area-inset-bottom))] z-[120] mx-auto max-w-[440px] rounded-3xl bg-background p-5 shadow-2xl ring-1 ring-border focus:outline-none">
            <AlertDialog.Title className="font-display text-[20px] font-bold leading-[26px] tracking-tight">
              Discard your changes?
            </AlertDialog.Title>
            <AlertDialog.Description className="mt-2 text-[15px] leading-[22px] text-muted-foreground">
              Your new prices haven't been saved.
            </AlertDialog.Description>
            <div className="mt-5 grid grid-cols-2 gap-2">
              <AlertDialog.Cancel className={BTN_SECONDARY}>Keep editing</AlertDialog.Cancel>
              <AlertDialog.Action
                className={BTN_DANGER}
                onClick={() => {
                  setConfirmDiscard(false);
                  onOpenChange(false);
                }}
              >
                Discard
              </AlertDialog.Action>
            </div>
          </AlertDialog.Content>
        </AlertDialog.Portal>
      </AlertDialog.Root>
    </>
  );
}
