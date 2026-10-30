import { useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { AlertCircle, Check, ChevronRight, Handshake, MapPin, ShieldCheck, X } from "lucide-react";
import { haptic } from "@/lib/android/haptics";
import { topicOrder } from "@/lib/create/postFields";
import { MAX_LOCATION_LENGTH } from "@/lib/posts.shared";
import { cn } from "@/lib/utils";
import { EYEBROW, FOCUS, GROUP, SEGMENT_ON } from "@/components/collab/ui";
import { FIELD_INPUT, FIELD_WELL } from "@/components/settings/SettingsPrimitives";
import { collabLocked } from "./collabLabels";
import { t } from "./copy";
import { locationChoices } from "./composerLogic";
import type { DraftPatch } from "./createMachine";
import { LOCATION_ENABLED } from "./flags";
import { STATE_LAYER } from "./composerHooks";
import { M3Switch } from "./M3Switch";
import type { Draft } from "./types";

/** The paid brand name's limit (CreateSchema's collab_brand). */
export const BRAND_MAX = 80;

const ICON = "h-5 w-5 shrink-0 text-muted-foreground";
const ICON_STROKE = 1.75;
const CHIP = cn(
  "relative inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full px-4 text-sm font-semibold transition active:scale-[0.98] motion-reduce:transition-none before:absolute before:-inset-y-0.5 before:inset-x-0 before:content-['']",
  FOCUS,
  STATE_LAYER,
);
const CHIP_OFF = "bg-surface-elevated text-chip-foreground ring-1 ring-inset ring-hairline";

/** A field with an error keeps its red ring while focused (the well's own focus ring is orange). */
const ERROR_RING = "ring-destructive/70 focus-within:ring-destructive/70";

/** A field's inline error, 13/18 in destructive. */
function FieldError({ id, text }: { id: string; text: string }) {
  return (
    <p id={id} className="mt-2 flex items-center gap-1 text-[13px] leading-[18px] text-destructive">
      <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden />
      {text}
    </p>
  );
}

/**
 * The settings group (spec S5 item 7): only what is saved on the post. Topic chips (optional; the
 * default first), the location once migration 0020 is live (LOCATION_ENABLED), and the paid
 * partnership switch with its brand name, locked for a booking. Every chip and switch ticks.
 */
export function PostSettings({
  draft,
  you = null,
  firstTopic,
  city,
  onEdit,
  brandRef,
  locationRef,
  brandError,
  locationError,
}: {
  draft: Draft;
  /** The creator's handle, for the locked label "@brand × @you". */
  you?: string | null;
  /** The topic the composer opened with: its chip leads (the order doesn't jump while choosing). */
  firstTopic: string | null;
  /** The profile's city: the first location chip. */
  city: string | null;
  onEdit: (patch: DraftPatch) => void;
  brandRef: RefObject<HTMLInputElement | null>;
  locationRef: RefObject<HTMLInputElement | null>;
  /** The message under the brand field (missing name, or a link), or null. */
  brandError: string | null;
  locationError: string | null;
}) {
  return (
    <div className={cn(GROUP, "mx-4 divide-white/6")}>
      <TopicRow topic={draft.topic} firstTopic={firstTopic} onEdit={onEdit} />
      {LOCATION_ENABLED && (
        <LocationRow
          location={draft.location}
          city={city}
          onEdit={onEdit}
          inputRef={locationRef}
          error={locationError}
        />
      )}
      {draft.collab ? (
        <LockedPaidRow draft={draft} you={you} />
      ) : (
        <PaidRow paid={draft.paid} onEdit={onEdit} inputRef={brandRef} error={brandError} />
      )}
    </div>
  );
}

function TopicRow({
  topic,
  firstTopic,
  onEdit,
}: {
  topic: string | null;
  firstTopic: string | null;
  onEdit: (patch: DraftPatch) => void;
}) {
  const chips = useRef<Array<HTMLButtonElement | null>>([]);
  const [order] = useState(() => topicOrder(firstTopic));
  const selected = order.findIndex((o) => o === topic);
  const focusable = selected >= 0 ? selected : 0;

  const onKey = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const step =
      e.key === "ArrowRight" || e.key === "ArrowDown"
        ? 1
        : e.key === "ArrowLeft" || e.key === "ArrowUp"
          ? -1
          : 0;
    if (!step) return;
    e.preventDefault();
    const next = (i + step + order.length) % order.length;
    chips.current[next]?.focus();
  };

  return (
    <div className="p-4">
      <p id="composer-topic-label" className={EYEBROW}>
        {t("topic.eyebrow")}
      </p>
      <div
        role="radiogroup"
        aria-label={t("topic.a11y")}
        className="scrollbar-hide -mx-4 mt-2 flex gap-2 overflow-x-auto px-4 py-0.5"
      >
        {order.map((name, i) => {
          const on = name === topic;
          return (
            <button
              key={name}
              ref={(el) => {
                chips.current[i] = el;
              }}
              type="button"
              role="radio"
              aria-checked={on}
              tabIndex={i === focusable ? 0 : -1}
              onKeyDown={(e) => onKey(e, i)}
              onClick={() => {
                haptic("tick");
                onEdit({ topic: on ? null : name });
              }}
              className={cn(CHIP, on ? SEGMENT_ON : CHIP_OFF)}
            >
              {on && <Check className="h-4 w-4" aria-hidden />}
              {name}
            </button>
          );
        })}
      </div>
      <p className="mt-2 text-[13px] leading-[18px] text-muted-foreground">
        {topic ? t("topic.help.on", { topic }) : t("topic.help.off")}
      </p>
    </div>
  );
}

function LocationRow({
  location,
  city,
  onEdit,
  inputRef,
  error,
}: {
  location: string | null;
  city: string | null;
  onEdit: (patch: DraftPatch) => void;
  inputRef: RefObject<HTMLInputElement | null>;
  error: string | null;
}) {
  const [open, setOpen] = useState(false);
  const [other, setOther] = useState(false);
  const [text, setText] = useState("");
  const errorId = "composer-location-error";
  const choose = (place: string | null) => {
    haptic("tick");
    onEdit({ location: place });
    setOpen(false);
    setOther(false);
  };
  return (
    <div>
      <div className="flex min-h-14 items-center">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          className={cn(
            "relative flex min-h-14 min-w-0 flex-1 items-center gap-4 px-4 text-left",
            FOCUS,
            STATE_LAYER,
          )}
        >
          <MapPin className={ICON} strokeWidth={ICON_STROKE} aria-hidden />
          <span className="flex-1 text-[15px] leading-5">{t("location.label")}</span>
          <span className="min-w-0 truncate text-[15px] leading-5 text-muted-foreground">
            {location ?? t("location.add")}
          </span>
          {!location && (
            <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden />
          )}
        </button>
        {location && (
          <button
            type="button"
            aria-label={t("location.clear.a11y")}
            onClick={() => choose(null)}
            className={cn(
              "relative mr-1 grid h-11 w-11 shrink-0 place-items-center rounded-full",
              FOCUS,
              STATE_LAYER,
            )}
          >
            <X className="h-5 w-5 text-muted-foreground" aria-hidden />
          </button>
        )}
      </div>
      {open && (
        <div className="px-4 pb-4">
          {other ? (
            <>
              <div className={cn(FIELD_WELL, error && ERROR_RING)}>
                <input
                  ref={inputRef}
                  value={text}
                  autoFocus
                  maxLength={MAX_LOCATION_LENGTH}
                  enterKeyHint="done"
                  aria-label={t("location.label")}
                  aria-invalid={error ? true : undefined}
                  aria-describedby={error ? errorId : undefined}
                  placeholder={t("location.placeholder")}
                  onChange={(e) => {
                    setText(e.target.value);
                    onEdit({ location: e.target.value.trim() || null });
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && text.trim() && !error) {
                      e.preventDefault();
                      choose(text.trim());
                    }
                  }}
                  className={FIELD_INPUT}
                />
              </div>
              {error && <FieldError id={errorId} text={error} />}
            </>
          ) : (
            <div className="scrollbar-hide -mx-4 flex gap-2 overflow-x-auto px-4 py-0.5">
              {locationChoices(city).map((place) => (
                <button
                  key={place}
                  type="button"
                  onClick={() => choose(place)}
                  className={cn(CHIP, place === location ? SEGMENT_ON : CHIP_OFF)}
                >
                  {place}
                </button>
              ))}
              <button
                type="button"
                onClick={() => {
                  haptic("tick");
                  setOther(true);
                }}
                className={cn(CHIP, CHIP_OFF)}
              >
                {t("location.other")}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function PaidRow({
  paid,
  onEdit,
  inputRef,
  error,
}: {
  paid: Draft["paid"];
  onEdit: (patch: DraftPatch) => void;
  inputRef: RefObject<HTMLInputElement | null>;
  error: string | null;
}) {
  const brand = paid.brand.trim();
  const errorId = "composer-brand-error";
  return (
    <div>
      <div className="flex min-h-14 items-center gap-4 py-2 pl-4 pr-2">
        <Handshake className={ICON} strokeWidth={ICON_STROKE} aria-hidden />
        <div className="min-w-0 flex-1">
          <p id="composer-paid-label" className="text-[15px] leading-5">
            {t("paid.label")}
          </p>
          <p id="composer-paid-sub" className="text-[13px] leading-[18px] text-muted-foreground">
            {paid.on ? t("paid.sub.on", { brand: brand || t("paid.brand") }) : t("paid.sub.off")}
          </p>
        </div>
        <M3Switch
          checked={paid.on}
          labelledBy="composer-paid-label"
          describedBy="composer-paid-sub"
          onChange={(on) => onEdit({ paid: { ...paid, on } })}
        />
      </div>
      {paid.on && (
        <div className="px-4 pb-4">
          <label
            htmlFor="composer-paid-brand"
            className="mb-1.5 block text-[13px] leading-[18px] text-muted-foreground"
          >
            {t("paid.brand")}
          </label>
          <div className={cn(FIELD_WELL, error && ERROR_RING)}>
            <input
              ref={inputRef}
              id="composer-paid-brand"
              value={paid.brand}
              maxLength={BRAND_MAX}
              enterKeyHint="done"
              autoComplete="off"
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? errorId : undefined}
              onChange={(e) => onEdit({ paid: { on: true, brand: e.target.value } })}
              className={FIELD_INPUT}
            />
          </div>
          {error && <FieldError id={errorId} text={error} />}
        </div>
      )}
    </div>
  );
}

/** A booked post: SokoSauti adds the verified label for the brand and it can't be changed. */
function LockedPaidRow({ draft, you }: { draft: Draft; you: string | null }) {
  if (!draft.collab) return null;
  const copy = collabLocked(draft.collab, you);
  return (
    <div className="flex min-h-14 items-center gap-4 p-4">
      <ShieldCheck className={cn(ICON, "text-primary")} strokeWidth={ICON_STROKE} aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="text-[15px] leading-5">{copy.title}</p>
        <p className="text-[13px] leading-[18px] text-muted-foreground">{copy.sub}</p>
      </div>
    </div>
  );
}
