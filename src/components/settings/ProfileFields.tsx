import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Lock, LocateFixed, Loader2, Plus, X } from "lucide-react";
import { BIO_MIN_CHARS, type ListingGapKey } from "@/lib/billing/listing-readiness";
import {
  addLanguage,
  isPresetNiche,
  LANGUAGE_SUGGESTIONS,
  MAX_LANGUAGES,
  NICHES,
  type HandleLock,
  type ProfileForm,
} from "@/lib/settings/settings-rules";
import { cn } from "@/lib/utils";
import { Chip, CompletionMark, FIELD_INPUT, FIELD_WELL, TextField } from "./SettingsPrimitives";

const BIO_MAX_CHARS = 500;

export function ProfileFields({
  form,
  formEpoch,
  onChange,
  handleLock,
  missing,
  detecting,
  onDetect,
  listing = true,
}: {
  form: ProfileForm;
  /** Changes whenever the form is replaced from the server or discarded, so local UI state restarts from the values. */
  formEpoch: number;
  onChange: (patch: Partial<ProfileForm>) => void;
  handleLock: HandleLock;
  missing: ReadonlySet<ListingGapKey>;
  detecting: boolean;
  onDetect: () => void;
  /** The Creator Directory's bio minimum; off for a brand account, which is never listed. */
  listing?: boolean;
}) {
  return (
    <>
      <TextField
        id="settings-display-name"
        label="Display name"
        value={form.displayName}
        onChange={(v) => onChange({ displayName: v })}
        placeholder="The name brands will see"
        autoComplete="name"
        done={!missing.has("display_name")}
      />

      <TextField
        id="settings-handle"
        label="Username"
        prefix="@"
        value={form.handle}
        onChange={(v) => onChange({ handle: v })}
        locked={handleLock.locked}
        hint={handleLock.hint}
        autoCapitalize="none"
        trailing={
          handleLock.locked ? (
            <Lock className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
          ) : undefined
        }
      />

      <BioField
        value={form.bio}
        onChange={(v) => onChange({ bio: v })}
        done={!missing.has("bio")}
        listing={listing}
      />

      <NicheField
        key={formEpoch}
        niche={form.niche}
        onChange={(v) => onChange({ niche: v })}
        done={!missing.has("niche")}
      />

      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
            Location
          </span>
          <button
            type="button"
            onClick={onDetect}
            disabled={detecting}
            aria-busy={detecting}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-surface-elevated px-3.5 text-xs font-semibold text-primary transition hover:brightness-110 disabled:opacity-60"
          >
            {detecting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
            ) : (
              <LocateFixed className="h-3.5 w-3.5" aria-hidden />
            )}
            {detecting ? "Detecting…" : "Use my location"}
          </button>
        </div>
        <div className="grid gap-5 sm:grid-cols-2">
          <TextField
            id="settings-region"
            label="Region / country"
            value={form.region}
            onChange={(v) => onChange({ region: v })}
            placeholder="e.g. Kenya"
            autoComplete="country-name"
            done={!missing.has("region")}
          />
          <TextField
            id="settings-city"
            label="City"
            value={form.city}
            onChange={(v) => onChange({ city: v })}
            placeholder="e.g. Nairobi"
            autoComplete="address-level2"
            done={!missing.has("city")}
          />
        </div>
      </div>

      <LanguagesField
        languages={form.languages}
        onChange={(v) => onChange({ languages: v })}
        done={!missing.has("languages")}
      />
    </>
  );
}

function BioField({
  value,
  onChange,
  done,
  listing,
}: {
  value: string;
  onChange: (v: string) => void;
  done: boolean;
  listing: boolean;
}) {
  // The listing minimum is measured on the trimmed text; the counter shows the cap the field enforces.
  const length = value.trim().length;
  const short = length < BIO_MIN_CHARS;
  const remaining = BIO_MIN_CHARS - length;
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor="settings-bio" className="text-[13px] font-semibold text-foreground/90">
          Bio
        </label>
        <CompletionMark done={done} />
      </div>
      <div className={cn(FIELD_WELL, "items-start py-1")}>
        <textarea
          id="settings-bio"
          rows={3}
          maxLength={BIO_MAX_CHARS}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="What you create, and who it is for"
          aria-describedby="settings-bio-hint"
          className={cn(FIELD_INPUT, "min-h-20 resize-none py-3 leading-relaxed")}
        />
      </div>
      <div className="flex items-center justify-between gap-3">
        <p
          id="settings-bio-hint"
          className={cn("text-xs", short || !listing ? "text-muted-foreground" : "text-success")}
        >
          {!listing
            ? "What people see on your brand profile."
            : short
              ? `${remaining} more ${remaining === 1 ? "character" : "characters"} for your listing`
              : "Meets the listing minimum"}
        </p>
        <p className="shrink-0 text-xs tabular-nums text-muted-foreground">
          {value.length}/{BIO_MAX_CHARS}
        </p>
      </div>
    </div>
  );
}

function NicheField({
  niche,
  onChange,
  done,
}: {
  niche: string;
  onChange: (v: string) => void;
  done: boolean;
}) {
  // Starts open when the saved niche is a custom one. The parent remounts this field on Discard.
  const [otherOpen, setOtherOpen] = useState(() => niche !== "" && !isPresetNiche(niche));
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <span id="settings-niche-label" className="text-[13px] font-semibold text-foreground/90">
          Niche
        </span>
        <CompletionMark done={done} />
      </div>
      <div role="group" aria-labelledby="settings-niche-label" className="flex flex-wrap gap-2">
        {NICHES.map((n, i) => (
          <Chip
            key={n}
            id={i === 0 ? "settings-niche" : undefined}
            selected={!otherOpen && niche === n}
            onClick={() => {
              setOtherOpen(false);
              onChange(n);
            }}
          >
            {n}
          </Chip>
        ))}
        <Chip
          selected={otherOpen}
          onClick={() => {
            setOtherOpen(true);
            if (isPresetNiche(niche)) onChange("");
          }}
        >
          Other
        </Chip>
      </div>
      {otherOpen && (
        <TextField
          id="settings-niche-other"
          label="Your niche"
          value={niche}
          onChange={onChange}
          placeholder="e.g. Sustainable fashion"
        />
      )}
    </div>
  );
}

function LanguagesField({
  languages,
  onChange,
  done,
}: {
  languages: string[];
  onChange: (v: string[]) => void;
  done: boolean;
}) {
  const [draft, setDraft] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const wellRef = useRef<HTMLDivElement>(null);
  // Set when a keyboard user adds or removes a language, because the control they used is about to leave the page.
  const refocus = useRef(false);
  useEffect(() => {
    if (!refocus.current) return;
    refocus.current = false;
    const input = inputRef.current;
    if (input && !input.disabled) input.focus();
    else wellRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
  });

  const suggestions = LANGUAGE_SUGGESTIONS.filter(
    (s) => !languages.some((l) => l.toLowerCase() === s.toLowerCase()),
  ).slice(0, 5);
  const commit = () => {
    const next = addLanguage(languages, draft);
    if (next.length !== languages.length) onChange(next);
    setDraft("");
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" || e.key === ",") {
      e.preventDefault();
      commit();
    } else if (e.key === "Backspace" && draft === "" && languages.length > 0) {
      onChange(languages.slice(0, -1));
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <label
          htmlFor="settings-languages"
          className="text-[13px] font-semibold text-foreground/90"
        >
          Languages
        </label>
        <CompletionMark done={done} />
      </div>
      <div ref={wellRef} className={cn(FIELD_WELL, "min-h-12 flex-wrap py-2")}>
        {languages.map((l) => (
          <span
            key={l}
            className="inline-flex min-h-8 items-center gap-1 rounded-full bg-primary/15 py-0.5 pl-3 pr-0.5 text-[13px] font-semibold text-foreground"
          >
            {l}
            <button
              type="button"
              aria-label={`Remove ${l}`}
              onClick={(e) => {
                refocus.current = e.detail === 0;
                onChange(languages.filter((x) => x !== l));
              }}
              className="grid h-8 w-8 place-items-center rounded-full text-foreground/70 transition hover:bg-black/20 hover:text-foreground"
            >
              <X className="h-3.5 w-3.5" aria-hidden />
            </button>
          </span>
        ))}
        <input
          ref={inputRef}
          id="settings-languages"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onKeyDown}
          onBlur={commit}
          placeholder={languages.length === 0 ? "Type a language" : "Add another"}
          autoComplete="off"
          aria-describedby="settings-languages-hint"
          disabled={languages.length >= MAX_LANGUAGES}
          className={cn(FIELD_INPUT, "min-w-[8rem] py-1.5 disabled:opacity-50")}
        />
      </div>
      {suggestions.length > 0 && languages.length < MAX_LANGUAGES && (
        <div className="flex flex-wrap gap-2">
          {suggestions.map((s) => (
            <Chip
              key={s}
              // Keeps focus in the input, so a half-typed language is not saved when a suggestion is tapped.
              onMouseDown={(e) => e.preventDefault()}
              onClick={(e) => {
                refocus.current = e.detail === 0;
                onChange(addLanguage(languages, s));
              }}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden />
              {s}
            </Chip>
          ))}
        </div>
      )}
      <p id="settings-languages-hint" className="text-xs text-muted-foreground">
        Type a language, then press Return or tap a suggestion. Up to {MAX_LANGUAGES}.
      </p>
    </div>
  );
}
