import { Link, useLocation } from "@tanstack/react-router";
import { Home, Clapperboard, Briefcase, User, Plus, X, Bell, MessageCircle } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import logo from "@/assets/sokosauti-wordmark.png.asset.json";
import { CreatePostSheet } from "./CreatePostSheet";
import { NotificationsSheet } from "./NotificationsSheet";
import { VideoNormalizerWorker } from "./VideoNormalizerWorker";
import { CreateFlow } from "./create/CreateFlow";
import { PickerInputs } from "./create/PickerInputs";
import { RootSnackbar } from "./create/RootSnackbar";
import { PostActionsHost } from "./posts/PostActionsHost";
import { t as tc } from "./create/copy";
import { getCreateMe, openCreate, useCreateActive } from "./create/createStore";
import { CREATE_V2, NORMALIZER_QUIET, PLUS_HOLD_TO_UPLOAD } from "./create/flags";
import { createHold, liveFeedback } from "./create/flowShell";
import { useLowTier, usePrefetchCreate } from "./create/shellUi";
import { FirstPostSheet } from "./upload/FirstPostSheet";
import { LiveCard } from "./upload/LiveCard";
import { UploadPill } from "./upload/UploadPill";
import { UploadTray } from "./upload/UploadTray";
import { closeUploadTray, openUploadTray, useUploadTray } from "./upload/hooks";
import { useUnreadNotifications } from "@/hooks/use-notifications";
import { useChatUnread } from "@/hooks/use-chat-unread";
import { haptic } from "@/lib/android/haptics";
import { sweepEdits } from "@/lib/create/videoEdit";
import { uploadActions } from "@/lib/upload/manager";
import { isPostingRowVisible } from "@/lib/upload/rowVisible";
import type { Job } from "@/lib/upload/uploadMachine";
import { cn } from "@/lib/utils";
import { REELS_PATH, reelsTabLabel } from "@/lib/vocabulary";

type NavItemDef = { to: string; label: string; icon: typeof Home; badge?: number };

const HOME_NAV: NavItemDef = { to: "/", label: "Home", icon: Home };
// The Reels tab (owner, 1 Nov 2026: the Videos tab renamed; /videos redirects to /reels). Its label
// is the tab's own name, "Reels" in every language, not a kind's plural.
const VIDEOS_NAV: NavItemDef = { to: REELS_PATH, label: reelsTabLabel(), icon: Clapperboard };
const COLLABS_NAV: NavItemDef = { to: "/collaborations", label: "Collabs", icon: Briefcase };
const CHAT_NAV: NavItemDef = { to: "/chat", label: "Chat", icon: MessageCircle };
const ACCOUNT_NAV: NavItemDef = { to: "/account", label: "Account", icon: User };

/** The trimmed-copies sweep waits this long after AppShell mounts (the page settles first). */
const SWEEP_AFTER_MS = 4000;

/** A scroll this soon after a swipe, a wheel turn or a scrolling key is the creator's own. */
const USER_SCROLL_MS = 1000;
const SCROLL_KEYS = new Set(["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "]);

export function AppShell({
  children,
  showHeader = true,
  onHomeReselect,
  backgroundTask = "silent",
}: {
  children: ReactNode;
  showHeader?: boolean;
  onHomeReselect?: () => void;
  /**
   * Where the background video worker shows its progress (create-v3 4, NORMALIZER_QUIET): nowhere
   * ("silent"); "row", where the page draws NormalizerRow itself (/account, own mode); or "inline",
   * a card at the end of the page (/collaborations, community mode). With the flag off, "silent"
   * and "row" bring back the floating pill.
   */
  backgroundTask?: "silent" | "row" | "inline";
}) {
  // The old sheet, only while CREATE_V2 is off (rollback).
  const [legacyOpen, setLegacyOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const { pathname } = useLocation();
  const unread = useUnreadNotifications();
  const chatUnread = useChatUnread();
  const navItems: NavItemDef[] = [
    HOME_NAV,
    VIDEOS_NAV,
    COLLABS_NAV,
    { ...CHAT_NAV, badge: chatUnread || undefined },
    ACCOUNT_NAV,
  ];

  // On the home feed the dock hides while scrolling down and returns on scroll up.
  const hideOnScroll = pathname === "/";
  const [dockVisible, setDockVisible] = useState(true);
  const lastY = useRef(0);

  useEffect(() => {
    if (!hideOnScroll) {
      setDockVisible(true);
      return;
    }
    lastY.current = window.scrollY;
    // Only the creator's own scrolling moves the dock. When the posting row or JustPosted appears
    // above the screen, the browser shifts the page to keep the feed still, and that shift must not
    // hide the dock, with the upload pill or the Live card riding on it.
    let lastInput = -Infinity;
    const onInput = () => {
      lastInput = performance.now();
    };
    const onKey = (e: KeyboardEvent) => {
      if (SCROLL_KEYS.has(e.key)) onInput();
    };
    const onScroll = () => {
      const y = window.scrollY;
      if (performance.now() - lastInput > USER_SCROLL_MS) {
        lastY.current = y;
        return;
      }
      const delta = y - lastY.current;
      if (Math.abs(delta) < 8) return;
      setDockVisible(delta < 0 || y < 80);
      lastY.current = y;
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("touchmove", onInput, { passive: true });
    window.addEventListener("wheel", onInput, { passive: true });
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("touchmove", onInput);
      window.removeEventListener("wheel", onInput);
      window.removeEventListener("keydown", onKey);
    };
  }, [hideOnScroll]);

  // The dock's height, for what floats above it (the upload pill, the snackbar), and how far it is
  // moved off screen while hidden.
  const navRef = useRef<HTMLElement>(null);
  useDockHeight(navRef);
  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty("--dock-shift", dockVisible ? "0px" : "calc(var(--dock-h, 0px) + 7rem)");
    return () => {
      root.style.removeProperty("--dock-shift");
    };
  }, [dockVisible]);

  // ---- Create (spec S0) ----
  const createActive = useCreateActive();
  const lowTier = useLowTier();
  const prefetchCreate = usePrefetchCreate();
  const [holding, setHolding] = useState(false);
  const hold = useMemo(
    () =>
      createHold({
        onThreshold: () => {
          haptic("tick");
          setHolding(true);
        },
      }),
    [],
  );
  useEffect(() => () => hold.cancel(), [hold]);

  // Trimmed copies left in the phone's private storage (create-v3 5.11): on every mount, once the
  // page has settled, those older than 24 h that no upload job claims are deleted (an app closed
  // mid-post, a renderer that was killed). Runs whatever VIDEO_TRIM is, so a rollback cleans up.
  useEffect(() => {
    const timer = setTimeout(() => {
      void sweepEdits(uploadActions.getJobs().map((j) => j.id)).catch(() => {});
    }, SWEEP_AFTER_MS);
    return () => clearTimeout(timer);
  }, []);

  // After Post: the tray (the pill's and home's posting row's), the Live card where the pill was,
  // and the first-post sheet (S14 to S16).
  const trayJob = useUploadTray();
  // The tray belongs to the page it was opened on.
  useEffect(() => closeUploadTray, []);
  const [liveJob, setLiveJob] = useState<Job | null>(null);
  const [firstPost, setFirstPost] = useState<{ job: Job; handle: string | null } | null>(null);
  useEffect(() => {
    if (!CREATE_V2) return;
    return uploadActions.onEvent((e) => {
      const show = liveFeedback(e.type, e.job, isPostingRowVisible());
      if (show === "card") setLiveJob(e.job);
      if (show === "first") setFirstPost({ job: e.job, handle: getCreateMe()?.handle ?? null });
    });
  }, []);

  const fabClass = cn(
    "absolute -top-[4.5rem] right-4 z-10 grid h-14 w-14 select-none place-items-center rounded-full bg-gradient-primary text-primary-foreground shadow-glow [-webkit-touch-callout:none] touch-manipulation transition-transform ease-standard motion-reduce:transition-none",
    holding ? "scale-[1.08] duration-150" : "duration-100 active:scale-[0.92]",
  );

  return (
    <>
      <div
        inert={createActive}
        className="relative mx-auto min-h-screen w-full max-w-[480px] bg-background pb-32"
      >
        {showHeader && (
          // Only the wordmark: no page puts a word beside it (the plan lives on /billing's own h1).
          // 20 + 44 + 12 = the bar's 76 px, which Home's 4:5 maths uses.
          <header className="sticky top-0 z-30 flex items-center justify-between bg-background/85 px-5 pt-5 pb-3 backdrop-blur-lg">
            <Link to="/" className="flex h-11 items-center" aria-label="SokoSauti home">
              <img src={logo.url} alt="SokoSauti" className="h-10 w-auto object-contain" />
            </Link>
            <button
              type="button"
              onClick={() => setNotifOpen(true)}
              className="relative grid h-11 w-11 place-items-center rounded-full bg-surface text-foreground"
              aria-label="Notifications"
            >
              <Bell className="h-5 w-5" />
              {unread > 0 && (
                <span className="absolute -right-0.5 -top-0.5 grid h-5 min-w-5 place-items-center rounded-full bg-primary px-1 text-[10px] font-bold text-primary-foreground">
                  {unread > 99 ? "99+" : unread}
                </span>
              )}
            </button>
          </header>
        )}

        <main className="px-5">
          {children}
          {backgroundTask === "inline" && <VideoNormalizerWorker ui="card" />}
        </main>

        {!CREATE_V2 && <CreatePostSheet open={legacyOpen} onClose={() => setLegacyOpen(false)} />}
        <NotificationsSheet open={notifOpen} onClose={() => setNotifOpen(false)} />
        {backgroundTask !== "inline" && (
          <VideoNormalizerWorker ui={NORMALIZER_QUIET ? "none" : "pill"} />
        )}
        {CREATE_V2 && (
          <>
            <UploadPill onOpen={openUploadTray} />
            {liveJob && (
              <LiveCard
                key={liveJob.id}
                job={liveJob}
                lowTier={lowTier}
                onDone={() => setLiveJob(null)}
              />
            )}
            <UploadTray open={trayJob !== null} jobId={trayJob} onClose={closeUploadTray} />
            <FirstPostSheet
              open={firstPost !== null}
              job={firstPost?.job ?? null}
              handle={firstPost?.handle ?? null}
              onClose={() => setFirstPost(null)}
            />
          </>
        )}

        {/* Bottom dock — flat icon row with a floating compose button */}
        <nav
          ref={navRef}
          style={{
            transform: `translateX(-50%) translateY(${dockVisible ? "0px" : "calc(100% + 7rem)"})`,
            paddingBottom: "env(safe-area-inset-bottom)",
          }}
          className="fixed bottom-0 left-1/2 z-50 w-full max-w-[480px] transition-transform duration-300"
        >
          {/* Compose FAB — home dock only */}
          {pathname === "/" && CREATE_V2 && (
            <button
              type="button"
              data-create-fab=""
              aria-label={tc("fab.a11y")}
              aria-haspopup="dialog"
              onPointerDown={(e) => {
                prefetchCreate();
                if (PLUS_HOLD_TO_UPLOAD) hold.down(e);
              }}
              onPointerMove={(e) => {
                if (hold.move(e)) setHolding(false);
              }}
              onPointerUp={(e) => {
                setHolding(false);
                // Held past the threshold and lifted on +: the picker opens inside this event.
                if (hold.up(e, e.currentTarget.getBoundingClientRect())) {
                  openCreate({ source: "hold" });
                }
              }}
              onPointerCancel={() => {
                hold.cancel();
                setHolding(false);
              }}
              onContextMenu={(e) => e.preventDefault()}
              // After a hold the tap must not land: the launcher is under the finger by then.
              onTouchEnd={(e) => {
                if (hold.consumeClick()) e.preventDefault();
              }}
              onClick={() => {
                if (hold.consumeClick()) return;
                openCreate();
              }}
              className={fabClass}
            >
              <Plus className="h-7 w-7" aria-hidden="true" />
            </button>
          )}
          {pathname === "/" && !CREATE_V2 && (
            <button
              type="button"
              onClick={() => setLegacyOpen((o) => !o)}
              aria-label={tc("fab.a11y")}
              className="absolute -top-[4.5rem] right-4 z-10 grid h-14 w-14 place-items-center rounded-full bg-gradient-primary text-primary-foreground shadow-glow transition-transform active:scale-95"
            >
              {legacyOpen ? <X className="h-7 w-7" /> : <Plus className="h-7 w-7" />}
            </button>
          )}

          <div className="flex items-stretch border-t border-border/40 bg-popover/95 px-3 py-2 backdrop-blur-xl">
            {navItems.map((item) => (
              <NavItem
                key={item.to}
                item={item}
                active={item.to === "/" ? pathname === "/" : pathname.startsWith(item.to)}
                onReselect={item.to === "/" ? onHomeReselect : undefined}
              />
            ))}
          </div>
        </nav>
      </div>
      {CREATE_V2 && (
        <>
          <PickerInputs />
          <CreateFlow />
        </>
      )}
      {/* Whatever CREATE_V2 is: Post options, the tiles and Home's ?p= speak through it too. */}
      <RootSnackbar lowTier={lowTier} />
      <PostActionsHost />
    </>
  );
}

/** Writes the dock's height to `--dock-h`, for what floats above it (the upload pill, the snackbar). */
function useDockHeight(navRef: { current: HTMLElement | null }) {
  useEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    const root = document.documentElement;
    const write = () => root.style.setProperty("--dock-h", `${nav.offsetHeight}px`);
    write();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(write);
    observer?.observe(nav);
    return () => {
      observer?.disconnect();
      root.style.removeProperty("--dock-h");
    };
  }, [navRef]);
}

/**
 * Standalone bottom nav for fullscreen pages (the Reels tab) that don't use AppShell. It writes
 * `--dock-h` too, so the page's own RootSnackbar sits above it. `solid` (the Reels tab's layout,
 * reels-rename 7.4): plain black with its top hairline; without it the dark dock is translucent over
 * the page. Reels' dock: solid black, hides like Home's (`hidden`; reels-fix 3): the same 177 px
 * slide, 300 ms and easing as Home's nav, and none with reduced motion. Hidden, it stays in the tab
 * order and the accessibility tree, as Home's does; the Reels page shows it as soon as focus moves
 * into it. Without `hidden` it never moves.
 */
export function BottomNav({
  dark = false,
  solid = false,
  hidden = false,
}: {
  dark?: boolean;
  solid?: boolean;
  hidden?: boolean;
}) {
  const { pathname } = useLocation();
  const chatUnread = useChatUnread();
  const navRef = useRef<HTMLElement>(null);
  useDockHeight(navRef);
  const items: NavItemDef[] = [
    HOME_NAV,
    VIDEOS_NAV,
    COLLABS_NAV,
    { ...CHAT_NAV, badge: chatUnread || undefined },
    ACCOUNT_NAV,
  ];
  return (
    <nav
      ref={navRef}
      data-dock-hidden={hidden ? "" : undefined}
      style={{
        paddingBottom: "env(safe-area-inset-bottom)",
        transform: `translateX(-50%) translateY(${hidden ? "calc(100% + 7rem)" : "0px"})`,
      }}
      className="fixed bottom-0 left-1/2 z-50 w-full max-w-[480px] transition-transform duration-300 motion-reduce:transition-none"
    >
      <div
        data-dock={dark && solid ? "solid" : undefined}
        className={cn(
          "flex items-stretch px-3 py-2",
          dark && solid
            ? "border-t border-white/10 bg-black"
            : dark
              ? "border-t border-white/10 bg-black/70 backdrop-blur-xl"
              : "border-t border-border/40 bg-popover/95 backdrop-blur-xl",
        )}
      >
        {items.map((item) => (
          <NavItem
            key={item.to}
            item={item}
            active={item.to === "/" ? pathname === "/" : pathname.startsWith(item.to)}
            dark={dark}
          />
        ))}
      </div>
    </nav>
  );
}

function NavItem({
  item,
  active,
  dark = false,
  onReselect,
}: {
  item: { to: string; label: string; icon: typeof Home; badge?: number };
  active: boolean;
  dark?: boolean;
  /** Runs instead of navigating when the tab is tapped while already active. */
  onReselect?: () => void;
}) {
  const Icon = item.icon;
  const tone = dark
    ? active
      ? "text-white"
      : "text-white/60"
    : active
      ? "text-primary"
      : "text-muted-foreground";
  return (
    <Link
      to={item.to}
      aria-label={item.label}
      onClick={
        active && onReselect
          ? (e) => {
              e.preventDefault();
              onReselect();
            }
          : undefined
      }
      style={{ touchAction: "manipulation", WebkitTapHighlightColor: "transparent" }}
      className={`relative flex min-h-12 flex-1 items-center justify-center rounded-xl ${dark ? "active:bg-white/10" : "active:bg-surface"} ${tone}`}
    >
      <Icon
        className={`h-7 w-7 ${active && !dark ? "fill-primary/20" : ""}`}
        strokeWidth={active ? 2.4 : 1.8}
      />

      {item.badge ? (
        <span className="absolute right-2 top-1 grid h-4 min-w-4 place-items-center rounded-full bg-primary px-1 text-[10px] font-bold text-primary-foreground">
          {item.badge}
        </span>
      ) : null}
    </Link>
  );
}
