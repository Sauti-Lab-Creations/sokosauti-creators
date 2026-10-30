import { Link } from "@tanstack/react-router";
import { useEffect, useRef, useState, type MouseEvent } from "react";
import { ArrowLeft } from "lucide-react";
import { cn } from "@/lib/utils";
import { SETTINGS_SECTIONS, currentSettingsSection, scrollToSettingsSection } from "./settings-nav";
import { useAppHidesPurchases } from "@/hooks/useAppHidesPurchases";

/** Whether the jump row has chips beyond its right edge. */
function hasMoreToRight(nav: HTMLElement): boolean {
  return nav.scrollLeft + nav.clientWidth < nav.scrollWidth - 4;
}

/** The page title, the way back, and jump links to each section that highlight as the creator scrolls. */
export function SettingsHeader({ ready }: { ready: boolean }) {
  // The Android app under Play Billing has no Premium purchase, so its jump to the Premium
  // card goes too. Today the app keeps it, like the web.
  const readOnly = useAppHidesPurchases();
  const sections = readOnly
    ? SETTINGS_SECTIONS.filter((s) => s.id !== "premium")
    : SETTINGS_SECTIONS;
  const [active, setActive] = useState<string>(SETTINGS_SECTIONS[0].id);
  const [moreRight, setMoreRight] = useState(false);
  const navRef = useRef<HTMLElement>(null);

  // The section in view comes from the scroll position, so the highlight is right at
  // the top, at the bottom and on tall screens alike.
  useEffect(() => {
    if (!ready) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      setActive(currentSettingsSection());
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [ready]);

  // Keep the highlighted chip on screen; the jump row scrolls, the page does not.
  useEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    const chip = nav.querySelector<HTMLElement>('[aria-current="location"]');
    if (chip) {
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const left = chip.offsetLeft - (nav.clientWidth - chip.offsetWidth) / 2;
      nav.scrollTo({ left, behavior: reduce ? "auto" : "smooth" });
    }
    setMoreRight(hasMoreToRight(nav));
  }, [active]);

  const jump = (event: MouseEvent<HTMLAnchorElement>, id: string) => {
    event.preventDefault();
    setActive(id);
    scrollToSettingsSection(id);
  };

  return (
    <header className="sticky top-0 z-30 border-b border-border/50 bg-background/85 backdrop-blur-xl">
      <div className="flex items-center gap-3 px-4 pb-1.5 pt-3">
        <Link
          to="/account"
          aria-label="Back to account"
          className="grid h-11 w-11 place-items-center rounded-full bg-surface ring-1 ring-border/60 transition hover:bg-surface-elevated"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden />
        </Link>
        <h1
          id="settings-title"
          tabIndex={-1}
          className="font-display text-xl font-bold tracking-tight focus:outline-none"
        >
          Settings
        </h1>
      </div>
      <nav
        ref={navRef}
        aria-label="Settings sections"
        onScroll={(e) => setMoreRight(hasMoreToRight(e.currentTarget))}
        className={cn(
          "scrollbar-hide relative flex gap-1.5 overflow-x-auto px-4 pb-2 pt-1.5",
          moreRight &&
            "[mask-image:linear-gradient(to_right,black_calc(100%_-_2.5rem),transparent)]",
        )}
      >
        {sections.map((s) => {
          const current = active === s.id;
          return (
            <a
              key={s.id}
              href={`#${s.id}`}
              onClick={(e) => jump(e, s.id)}
              aria-current={current ? "location" : undefined}
              className={cn(
                "shrink-0 rounded-full px-3.5 py-2 text-[13px] font-semibold transition-colors duration-200",
                current
                  ? "bg-foreground text-background"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {s.label}
            </a>
          );
        })}
      </nav>
    </header>
  );
}
