import type { MouseEvent, ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/** The well every text field sits in: a soft fill with a visible edge, and a primary ring on focus. */
export const FIELD_WELL =
  "flex min-h-12 items-center gap-2 rounded-2xl bg-surface-elevated px-4 ring-1 ring-inset ring-foreground/35 transition-[box-shadow] duration-200 focus-within:ring-primary/60";

/** The input inside a well. 16px text, so iOS does not zoom the page when a field is focused. */
export const FIELD_INPUT =
  "min-w-0 flex-1 bg-transparent py-3 text-base text-foreground caret-primary outline-none placeholder:text-muted-foreground/85";

export function SectionCard({
  id,
  icon: Icon,
  title,
  description,
  children,
  tone = "default",
}: {
  id: string;
  icon: LucideIcon;
  title: string;
  description?: string;
  children: ReactNode;
  tone?: "default" | "danger";
}) {
  const titleId = `${id}-title`;
  const danger = tone === "danger";
  return (
    <section
      id={id}
      tabIndex={-1}
      aria-labelledby={titleId}
      className={cn(
        "scroll-mt-36 rounded-3xl p-5 ring-1 ring-inset focus:outline-none",
        danger
          ? "bg-destructive/[0.06] ring-destructive/25"
          : "bg-surface shadow-card ring-border/60",
      )}
    >
      <header className="mb-5 flex items-start gap-3">
        <span
          className={cn(
            "grid h-10 w-10 shrink-0 place-items-center rounded-2xl",
            danger
              ? "bg-destructive/15 text-destructive"
              : "bg-surface-elevated text-foreground/80",
          )}
        >
          <Icon className="h-[18px] w-[18px]" strokeWidth={2.2} aria-hidden />
        </span>
        <div className="min-w-0 pt-0.5">
          <h2 id={titleId} className="font-display text-[17px] font-bold leading-tight">
            {title}
          </h2>
          {description && (
            <p className="mt-1 text-[13px] leading-snug text-muted-foreground text-pretty">
              {description}
            </p>
          )}
        </div>
      </header>
      <div className="space-y-5">{children}</div>
    </section>
  );
}

/**
 * Marks a listing field that still needs filling. A finished field shows nothing:
 * the directory profile meter at the top of the page is the one success signal.
 */
export function CompletionMark({ done }: { done: boolean }) {
  if (done) return null;
  return (
    <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-warning">
      <span className="h-1.5 w-1.5 rounded-full bg-warning" aria-hidden />
      Needed
    </span>
  );
}

export function TextField({
  id,
  label,
  value,
  onChange,
  placeholder,
  hint,
  prefix,
  type = "text",
  locked,
  done,
  trailing,
  autoComplete,
  autoCapitalize = "sentences",
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  hint?: string;
  prefix?: string;
  type?: "text" | "password";
  locked?: boolean;
  /** Shows a Needed mark while the field is empty; leave unset for optional fields. */
  done?: boolean;
  trailing?: ReactNode;
  autoComplete?: string;
  autoCapitalize?: "none" | "sentences" | "words";
}) {
  const hintId = `${id}-hint`;
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={id} className="text-[13px] font-semibold text-foreground/90">
          {label}
        </label>
        {done !== undefined && <CompletionMark done={done} />}
      </div>
      <div className={FIELD_WELL}>
        {prefix && (
          <span className="text-base text-muted-foreground" aria-hidden>
            {prefix}
          </span>
        )}
        <input
          id={id}
          type={type}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          readOnly={locked}
          placeholder={placeholder}
          autoComplete={autoComplete ?? "off"}
          autoCapitalize={autoCapitalize}
          aria-describedby={hint ? hintId : undefined}
          className={cn(FIELD_INPUT, locked && "cursor-not-allowed text-muted-foreground")}
        />
        {trailing}
      </div>
      {hint && (
        <p id={hintId} className="text-xs leading-snug text-muted-foreground">
          {hint}
        </p>
      )}
    </div>
  );
}

export function Chip({
  id,
  selected,
  onClick,
  onMouseDown,
  children,
}: {
  id?: string;
  selected?: boolean;
  onClick?: (event: MouseEvent<HTMLButtonElement>) => void;
  /** Lets a caller keep focus where it is (for example, in a text field) when the chip is tapped. */
  onMouseDown?: (event: MouseEvent<HTMLButtonElement>) => void;
  children: ReactNode;
}) {
  return (
    <button
      id={id}
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      onMouseDown={onMouseDown}
      className={cn(
        "inline-flex min-h-11 items-center gap-1.5 rounded-full px-3.5 text-[13px] font-semibold transition-[background-color,color,transform] duration-200 active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100",
        selected
          ? "bg-primary text-primary-foreground"
          : "bg-surface-elevated text-foreground/75 hover:text-foreground",
      )}
    >
      {children}
    </button>
  );
}
