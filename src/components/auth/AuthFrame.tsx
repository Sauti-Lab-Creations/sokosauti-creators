import { useRef, type FormEvent, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import wordmark from "@/assets/sokosauti-wordmark.png.asset.json";
import { VoiceField, type VoiceFieldHandle } from "@/components/brand/VoiceField";
import { HELP_EMAIL, t } from "./copy";

/**
 * Every auth page (creators-social SPEC §4.2): a 60 px top row with the app bar's wordmark (it reads
 * on dark, unlike the old black-lettered logo) and, on sign-up, the step rail; the voice behind the
 * title; the page's content; the legal footer at the bottom. A column of 440 px at most, centred.
 */
export function AuthFrame({
  rail,
  screen,
  children,
}: {
  /** The step rail (sign-up only). */
  rail?: ReactNode;
  /** Changes when the screen does: the voice re-measures the new title and speaks again. */
  screen: string;
  children: ReactNode;
}) {
  const voice = useRef<VoiceFieldHandle | null>(null);
  // Each keystroke sends one "word" along the strands, from the field being typed in.
  const onInput = (e: FormEvent<HTMLDivElement>) => {
    const el = e.target as HTMLElement;
    if (!(el instanceof HTMLInputElement) || el.type === "checkbox") return;
    const r = el.getBoundingClientRect();
    voice.current?.pulse(r.left + r.width * (0.3 + Math.random() * 0.4));
  };
  const legal = "inline-flex min-h-11 min-w-11 items-center justify-center px-1.5";
  return (
    <div className="auth-page relative isolate flex min-h-dvh flex-col overflow-x-clip">
      <div aria-hidden className="pointer-events-none absolute inset-x-0 top-[52px] z-0 h-[150px]">
        <VoiceField quiet restAfterMs={4800} speakKey={screen} handle={voice} />
      </div>
      <div
        onInput={onInput}
        className="relative z-[1] mx-auto flex w-full max-w-[440px] flex-1 flex-col px-5 pb-4"
      >
        <div className="flex h-[60px] items-center justify-between">
          <Link
            to="/"
            aria-label={t("home.a11y")}
            className="-ml-1 inline-flex h-11 items-center rounded-xl px-1"
          >
            <img src={wordmark.url} alt="SokoSauti" className="h-10 w-auto" />
          </Link>
          {rail}
        </div>
        {children}
        <nav
          aria-label={t("footer.label")}
          className="mt-auto flex flex-wrap items-center justify-center gap-x-1 pt-6 text-[13px] text-quiet-foreground"
        >
          <a href="/terms" target="_blank" rel="noopener noreferrer" className={legal}>
            {t("footer.terms")}
          </a>
          <span aria-hidden>·</span>
          <a href="/privacy" target="_blank" rel="noopener noreferrer" className={legal}>
            {t("footer.privacy")}
          </a>
          <span aria-hidden>·</span>
          <a href="/child-safety" target="_blank" rel="noopener noreferrer" className={legal}>
            {t("footer.safety")}
          </a>
          <span aria-hidden>·</span>
          <a href={`mailto:${HELP_EMAIL}`} className={legal}>
            {t("footer.help")}
          </a>
        </nav>
      </div>
    </div>
  );
}
