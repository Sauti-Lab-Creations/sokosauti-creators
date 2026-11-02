import { forwardRef, useState, type ReactNode, type InputHTMLAttributes } from "react";
import { AlertCircle, Check, CheckCircle2, Circle, Eye, EyeOff, Info } from "lucide-react";
import { cn } from "@/lib/utils";
import { t } from "./copy";
import { rich } from "./rich";

// The parts every auth page is built from (creators-social SPEC §4.3): a label above every field,
// one line under it, a banner above the one orange button, which is never disabled or faded.

/** Text buttons and links inside a sentence or a label row: underlined, 44 px tall. */
export const textLink =
  "inline-flex min-h-11 items-center px-0.5 font-semibold text-foreground underline decoration-[rgb(251_248_245/0.45)] decoration-[1.5px] underline-offset-4";

/** An email address in a sentence: never broken across lines, bold. */
export function Address({ children }: { children: ReactNode }) {
  return <b className="whitespace-nowrap font-semibold text-foreground">{children}</b>;
}

/**
 * The page's `h1`: Plus Jakarta Sans, the voice runs through it, focus lands on it on a step change.
 * The tight -0.045em tracking also closes the word gaps, so they get 0.1em back.
 */
export function AuthTitle({
  children,
  className,
  ...rest
}: { children: ReactNode; className?: string } & Record<`data-${string}`, string | undefined>) {
  return (
    <h1
      id="auth-title"
      tabIndex={-1}
      data-voice-anchor=""
      className={cn(
        "mb-2.5 mt-[22px] font-auth text-[clamp(34px,calc(14px+6.2vw),42px)] font-bold leading-[1.04] tracking-[-0.045em] [word-spacing:0.1em] [text-wrap:balance] focus:outline-none",
        className,
      )}
      {...rest}
    >
      {children}
    </h1>
  );
}

export function Lede({
  children,
  ...rest
}: { children: ReactNode } & Record<`data-${string}`, string | undefined>) {
  return (
    <p
      className="mb-6 text-[15.5px] leading-[1.5] text-muted-foreground [text-wrap:pretty]"
      {...rest}
    >
      {children}
    </p>
  );
}

export type LineTone = "help" | "error" | "ok" | "wait" | "info";

/** The one line under a field: help, a status or an error (with an icon, never colour alone). */
export function FieldLine({
  id,
  tone,
  children,
  live,
  role,
}: {
  id?: string;
  tone: LineTone;
  children: ReactNode;
  live?: "polite";
  role?: "alert";
}) {
  if (tone === "help") {
    return (
      <p id={id} className="mx-0.5 mt-2 text-[13px] leading-[1.45] text-muted-foreground">
        {children}
      </p>
    );
  }
  const Icon = tone === "error" ? AlertCircle : tone === "ok" ? CheckCircle2 : Info;
  return (
    <p
      id={id}
      aria-live={live}
      role={role}
      className={cn(
        "mx-0.5 mt-2 flex items-start gap-[7px] text-[13px] font-medium leading-[1.45]",
        tone === "error" && "text-destructive-strong",
        tone === "ok" && "text-foreground",
        (tone === "wait" || tone === "info") && "text-muted-foreground",
      )}
    >
      {tone === "wait" ? (
        <span
          aria-hidden
          className="mt-0.5 h-3.5 w-3.5 flex-none animate-spin rounded-full border-2 border-[rgb(162_150_140/0.3)] border-t-muted-foreground motion-reduce:animate-none"
        />
      ) : (
        <Icon
          aria-hidden
          className={cn("mt-px h-4 w-4 flex-none", tone === "ok" && "text-success-strong")}
        />
      )}
      <span>{children}</span>
    </p>
  );
}

/** The field's box: 54 px, radius 16, a 1 px edge; focus 2 px foreground; error 2 px red. */
function boxClass(invalid: boolean) {
  return cn(
    "relative flex h-[54px] items-center rounded-[16px] bg-surface transition-shadow duration-150 ease-standard motion-reduce:transition-none",
    invalid
      ? "shadow-[inset_0_0_0_2px_var(--destructive-strong)]"
      : "shadow-[inset_0_0_0_1px_var(--field-edge)] focus-within:shadow-[inset_0_0_0_2px_var(--foreground),0_0_0_4px_rgb(251_248_245/0.07)]",
  );
}

const inputClass =
  "h-full min-w-0 flex-1 bg-transparent px-4 text-[16.5px] text-foreground outline-none placeholder:text-quiet-foreground";

/** A label row above a field: the label, "Optional", and an action at the right. */
function LabelRow({
  htmlFor,
  label,
  optional,
  action,
}: {
  htmlFor: string;
  label: string;
  optional?: boolean;
  action?: ReactNode;
}) {
  return (
    <div className="mb-2 flex min-h-[22px] items-center justify-between">
      <label htmlFor={htmlFor} className="text-[14px] font-semibold tracking-[-0.005em]">
        {label}
        {optional && (
          <span className="ml-1.5 font-medium text-quiet-foreground">{t("optional")}</span>
        )}
      </label>
      {action}
    </div>
  );
}

type InputProps = Omit<InputHTMLAttributes<HTMLInputElement>, "className" | "id">;

/** A labelled text field with its one line. */
export const TextField = forwardRef<
  HTMLInputElement,
  InputProps & {
    id: string;
    label: string;
    optional?: boolean;
    action?: ReactNode;
    line?: { tone: LineTone; text: ReactNode; live?: "polite"; role?: "alert" } | null;
    invalid?: boolean;
    /** Inside the box before the input (the username's "@"). */
    leading?: ReactNode;
    status?: ReactNode;
    wrapperProps?: Record<`data-${string}`, string | undefined>;
  }
>(function TextField(
  { id, label, optional, action, line, invalid = false, leading, status, wrapperProps, ...input },
  ref,
) {
  const lineId = `${id}-line`;
  return (
    <div className="flex flex-col" {...wrapperProps}>
      <LabelRow htmlFor={id} label={label} optional={optional} action={action} />
      <div className={boxClass(invalid)}>
        {leading}
        <input
          ref={ref}
          id={id}
          aria-invalid={invalid || undefined}
          aria-describedby={line ? lineId : undefined}
          className={cn(inputClass, leading ? "pl-0.5" : undefined)}
          {...input}
        />
        {status}
      </div>
      {line && (
        <FieldLine id={lineId} tone={line.tone} live={line.live} role={line.role}>
          {line.text}
        </FieldLine>
      )}
    </div>
  );
});

/**
 * A password field: an eye button inside ("Show password" / "Hide password"), "Caps Lock is on."
 * while it is, and for a new password the live rule line ("○ At least n characters" → "✓ …").
 */
export const PasswordField = forwardRef<
  HTMLInputElement,
  InputProps & {
    id: string;
    label: string;
    value: string;
    action?: ReactNode;
    /** The flow's minimum, for a new password's rule line. */
    rule?: number;
    error?: string | null;
    invalid?: boolean;
  }
>(function PasswordField(
  { id, label, value, action, rule, error, invalid = false, onKeyUp, onKeyDown, onBlur, ...input },
  ref,
) {
  const [shown, setShown] = useState(false);
  const [caps, setCaps] = useState(false);
  const lineId = `${id}-line`;
  const capsId = `${id}-caps`;
  const readCaps = (e: React.KeyboardEvent) => setCaps(e.getModifierState("CapsLock"));
  const met = rule !== undefined && value.length >= rule;
  const bad = invalid || !!error;
  return (
    <div className="flex flex-col">
      <LabelRow htmlFor={id} label={label} action={action} />
      <div className={boxClass(bad)}>
        <input
          ref={ref}
          id={id}
          type={shown ? "text" : "password"}
          value={value}
          aria-invalid={bad || undefined}
          aria-describedby={
            [error || rule !== undefined ? lineId : "", caps ? capsId : ""]
              .filter(Boolean)
              .join(" ") || undefined
          }
          className={inputClass}
          onKeyUp={(e) => {
            readCaps(e);
            onKeyUp?.(e);
          }}
          onKeyDown={(e) => {
            readCaps(e);
            onKeyDown?.(e);
          }}
          onBlur={(e) => {
            setCaps(false);
            onBlur?.(e);
          }}
          {...input}
        />
        <button
          type="button"
          aria-label={shown ? t("pw.hide") : t("pw.show")}
          aria-pressed={shown}
          // Keep the caret where it was: the press doesn't take focus from the field.
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setShown((s) => !s)}
          className="mr-1 grid h-[46px] w-[46px] flex-none place-items-center rounded-xl text-muted-foreground"
        >
          {shown ? (
            <EyeOff aria-hidden className="h-5 w-5" />
          ) : (
            <Eye aria-hidden className="h-5 w-5" />
          )}
        </button>
      </div>
      {caps && (
        <p
          id={capsId}
          className="mx-0.5 mt-2 flex items-center gap-[7px] text-[13px] text-foreground"
        >
          <AlertCircle aria-hidden className="h-4 w-4" />
          {t("pw.caps")}
        </p>
      )}
      {error ? (
        <FieldLine id={lineId} tone="error">
          {error}
        </FieldLine>
      ) : rule !== undefined ? (
        <p
          id={lineId}
          className={cn(
            "mx-0.5 mt-2 flex items-center gap-[7px] text-[13px]",
            met ? "text-foreground" : "text-muted-foreground",
          )}
        >
          {met ? (
            <CheckCircle2 aria-hidden className="h-[15px] w-[15px] text-success-strong" />
          ) : (
            <Circle aria-hidden className="h-[15px] w-[15px]" />
          )}
          {t("pw.rule", { n: rule })}
        </p>
      ) : null}
    </div>
  );
});

/** A failure that is not about one field, directly above the button. */
export function Banner({
  title,
  body,
  className,
  ...rest
}: {
  title: string;
  body: ReactNode;
  className?: string;
} & Record<`data-${string}`, string | undefined>) {
  return (
    <div
      role="alert"
      className={cn(
        "auth-banner flex gap-[11px] rounded-[16px] bg-destructive-tint px-3.5 py-[13px] shadow-[inset_0_0_0_1px_var(--destructive-edge)]",
        className,
      )}
      {...rest}
    >
      <AlertCircle
        aria-hidden
        className="mt-px h-[19px] w-[19px] flex-none text-destructive-strong"
      />
      <div>
        <b className="mb-0.5 block text-[14.5px] font-bold text-destructive-strong">{title}</b>
        <span className="text-[13.5px] leading-[1.45] text-foreground">{body}</span>
      </div>
    </div>
  );
}

/**
 * The one orange button: #DB3300 with white words. Never `disabled`, never faded: busy shows a
 * spinner and its own words, `aria-busy`, and the form ignores further presses.
 */
export function MainButton({
  children,
  busy,
  busyText,
  type = "submit",
  onClick,
  ...rest
}: {
  children: ReactNode;
  busy?: boolean;
  busyText?: string;
  type?: "submit" | "button";
  onClick?: () => void;
} & Record<`data-${string}`, string | undefined>) {
  return (
    <button
      type={type}
      onClick={onClick}
      aria-busy={busy || undefined}
      className="relative flex h-14 w-full items-center justify-center gap-2.5 rounded-full bg-primary-cta font-auth text-[17px] font-bold tracking-[-0.01em] text-white shadow-[0_12px_30px_-14px_rgb(219_51_0/0.75),inset_0_1px_0_rgb(255_255_255/0.14)] transition-[transform,background-color] duration-[120ms] ease-standard active:scale-[0.985] active:bg-primary-cta-press motion-reduce:transition-none motion-reduce:active:scale-100"
      {...rest}
    >
      {busy ? (
        <>
          <span
            aria-hidden
            className="h-[18px] w-[18px] animate-spin rounded-full border-[2.2px] border-white/35 border-t-white motion-reduce:animate-none"
          />
          {busyText}
        </>
      ) : (
        children
      )}
    </button>
  );
}

export function GoogleIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden>
      <path
        fill="#4285F4"
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
      />
      <path
        fill="#34A853"
        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84A11 11 0 0 0 12 23z"
      />
      <path
        fill="#FBBC05"
        d="M5.84 14.1c-.22-.66-.35-1.36-.35-2.1s.13-1.44.35-2.1V7.07H2.18A11 11 0 0 0 1 12c0 1.77.42 3.45 1.18 4.93l3.66-2.83z"
      />
      <path
        fill="#EA4335"
        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84C6.71 7.31 9.14 5.38 12 5.38z"
      />
    </svg>
  );
}

/** Continue with Google: a quiet surface pill, never orange (the orange is the screen's one button). */
export const GoogleButton = forwardRef<
  HTMLButtonElement,
  { busy?: boolean; onClick: () => void; light?: boolean; className?: string } & Record<
    `data-${string}`,
    string | undefined
  >
>(function GoogleButton({ busy, onClick, light, className, ...rest }, ref) {
  return (
    <button
      ref={ref}
      type="button"
      onClick={onClick}
      aria-busy={busy || undefined}
      className={cn(
        "flex h-[52px] w-full items-center justify-center gap-2.5 rounded-full text-[15.5px] font-semibold",
        light
          ? "bg-foreground text-background"
          : "bg-surface shadow-[inset_0_0_0_1px_var(--hairline-strong)] active:bg-surface-elevated",
        className,
      )}
      {...rest}
    >
      <GoogleIcon />
      {busy ? t("google.busy") : t("google")}
    </button>
  );
});

/** "or" between two ways in. */
export function OrRule({
  children,
  ...rest
}: { children: ReactNode } & Record<`data-${string}`, string | undefined>) {
  return (
    <div
      className="my-4 flex items-center gap-3.5 text-[13px] text-quiet-foreground before:h-px before:flex-1 before:bg-hairline-strong after:h-px after:flex-1 after:bg-hairline-strong"
      {...rest}
    >
      {children}
    </div>
  );
}

/** The switch line under a form ("New here? Create account"), its link a 44 px text button. */
export function SwitchLine({
  text,
  onPress,
  ...rest
}: { text: string; onPress: () => void } & Record<`data-${string}`, string | undefined>) {
  return (
    <p
      className="mt-3 flex min-h-11 items-center justify-center gap-1.5 text-[14.5px] text-muted-foreground"
      {...rest}
    >
      {rich(text, {}, (words) => (
        <button type="button" onClick={onPress} className={textLink}>
          {words}
        </button>
      ))}
    </p>
  );
}

export function GhostButton({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex h-[52px] w-full items-center justify-center gap-2 rounded-full text-[15.5px] font-semibold shadow-[inset_0_0_0_1px_var(--hairline-strong)]"
    >
      {children}
    </button>
  );
}

/** A 56 px orange ring that draws itself with a tick (results). */
export function DoneMark() {
  return (
    <svg viewBox="0 0 56 56" aria-hidden className="auth-done mt-[22px] h-14 w-14">
      <circle cx="28" cy="28" r="26" fill="none" stroke="var(--primary)" strokeWidth="2.4" />
      <path
        d="m18 28.5 7 7 13-14"
        fill="none"
        stroke="var(--primary)"
        strokeWidth="2.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** The numbered next steps on a result; the first is filled orange. */
export function Steps({ items }: { items: Array<{ title: string; sub: string }> }) {
  return (
    <ol className="mb-6 mt-0.5 list-none p-0">
      {items.map((item, i) => (
        <li
          key={item.title}
          className={cn(
            "relative flex gap-3.5 pb-3.5 text-[14.5px] leading-[1.4]",
            i < items.length - 1 &&
              "before:absolute before:bottom-0.5 before:left-[11px] before:top-6 before:w-px before:bg-hairline-strong",
          )}
        >
          <span
            aria-hidden
            className={cn(
              "grid h-[23px] w-[23px] flex-none place-items-center rounded-full text-[12px] font-semibold",
              i === 0
                ? "bg-primary text-primary-foreground"
                : "bg-background text-muted-foreground shadow-[inset_0_0_0_1px_var(--hairline-strong)]",
            )}
          >
            {i + 1}
          </span>
          <span>
            {item.title}
            <small className="mt-0.5 block text-[13px] text-muted-foreground">{item.sub}</small>
          </span>
        </li>
      ))}
    </ol>
  );
}

/** "Step 1 of 2": two 9 px nodes and a connector that fills; `3` is "Next: confirm your email". */
export function StepRail({ step }: { step: 1 | 2 | 3 }) {
  const node = (state: "now" | "done" | "next") =>
    cn(
      "h-[9px] w-[9px] rounded-full",
      state === "now" && "bg-primary shadow-[0_0_0_4px_rgb(255_117_39/0.18)]",
      state === "done" && "bg-foreground",
      state === "next" && "bg-hairline-strong",
    );
  return (
    <span
      className="inline-flex items-center gap-2.5 text-[13px] font-medium text-muted-foreground"
      data-web-only=""
    >
      <span aria-hidden className="inline-flex items-center">
        <span className={node(step === 1 ? "now" : "done")} />
        <span
          className={cn(
            "auth-rail-seg h-px w-4",
            step > 1 ? "bg-foreground" : "bg-hairline-strong",
          )}
        />
        <span className={node(step === 2 ? "now" : step === 3 ? "done" : "next")} />
      </span>
      {step === 3 ? t("up.railDone") : t("up.rail", { n: step })}
    </span>
  );
}

/**
 * The agreement: two separate, unticked-by-default 24 px boxes in a fieldset. The links open in a
 * new tab, so reading them never loses a half-filled sign-up. With `error`, only the unticked boxes
 * are ringed red and one line sits under both.
 */
export function Agreement({
  privacy,
  terms,
  onChange,
  error,
  idPrefix,
}: {
  privacy: boolean;
  terms: boolean;
  onChange: (which: "privacy" | "terms", value: boolean) => void;
  error?: string | null;
  idPrefix: string;
}) {
  const errId = `${idPrefix}-agree-line`;
  const row = (which: "privacy" | "terms", checked: boolean, line: string, href: string) => (
    <label className="flex min-h-11 cursor-pointer items-center gap-3 text-[14.5px]">
      <input
        id={`${idPrefix}-${which}`}
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(which, e.target.checked)}
        aria-invalid={(!!error && !checked) || undefined}
        className="peer sr-only"
      />
      <span
        aria-hidden
        className={cn(
          "grid h-6 w-6 flex-none place-items-center rounded-[7px] peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-foreground",
          checked
            ? "bg-primary-cta"
            : error
              ? "bg-surface shadow-[inset_0_0_0_2px_var(--destructive-strong)]"
              : "bg-surface shadow-[inset_0_0_0_1.5px_var(--field-edge)]",
        )}
      >
        <Check
          className={cn("h-[15px] w-[15px] text-white", checked ? "opacity-100" : "opacity-0")}
          strokeWidth={3}
        />
      </span>
      <span>
        {rich(line, {}, (words) => (
          <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-11 items-center font-semibold underline decoration-[rgb(251_248_245/0.45)] decoration-[1.5px] underline-offset-[3px]"
          >
            {words}
          </a>
        ))}
      </span>
    </label>
  );
  return (
    <fieldset
      className="-mt-1 flex flex-col gap-0.5 border-0 p-0"
      aria-describedby={error ? errId : undefined}
    >
      <legend className="sr-only">{t("agree.legend")}</legend>
      {row("privacy", privacy, t("agree.privacy"), "/privacy")}
      {row("terms", terms, t("agree.terms"), "/terms")}
      {error && (
        <FieldLine id={errId} tone="error" role="alert">
          {error}
        </FieldLine>
      )}
    </fieldset>
  );
}

/** The display name's first word ("Ian" from "Ian Kamau"), or "". */
export function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? "";
}

/** A letter disc: the first letter of the display name, else of the handle. */
export function LetterDisc({ name, size }: { name: string; size: "sm" | "md" }) {
  const letter = name.trim()[0]?.toUpperCase();
  return (
    <span
      aria-hidden
      className={cn(
        "grid flex-none place-items-center rounded-full font-display font-bold",
        size === "sm" ? "h-[34px] w-[34px] text-[14px]" : "h-11 w-11 text-[18px]",
        // The app's letter avatar (Chat's initials): dark letters on the orange gradient (white on its
        // light end is under 3:1); the empty "@" in muted, since quiet words never sit on surface-elevated.
        letter
          ? "bg-gradient-primary text-primary-foreground"
          : "bg-surface-elevated text-muted-foreground",
      )}
    >
      {letter ?? "@"}
    </span>
  );
}
