import { Link, useLocation } from "@tanstack/react-router";
import { Home, PlaySquare, Briefcase, User, Plus, X, Bell, MessageCircle } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import logo from "@/assets/sokosauti-wordmark.png.asset.json";
import { CreatePostSheet } from "./CreatePostSheet";
import { NotificationsSheet } from "./NotificationsSheet";
import { VideoNormalizerWorker } from "./VideoNormalizerWorker";
import { useUnreadNotifications } from "@/hooks/use-notifications";
import { useChatUnread } from "@/hooks/use-chat-unread";

type NavItemDef = { to: string; label: string; icon: typeof Home; badge?: number };

const HOME_NAV: NavItemDef = { to: "/", label: "Home", icon: Home };
const VIDEOS_NAV: NavItemDef = { to: "/videos", label: "Videos", icon: PlaySquare };
const COLLABS_NAV: NavItemDef = { to: "/collaborations", label: "Collabs", icon: Briefcase };
const CHAT_NAV: NavItemDef = { to: "/chat", label: "Chat", icon: MessageCircle };
const ACCOUNT_NAV: NavItemDef = { to: "/account", label: "Account", icon: User };

export function AppShell({
  children,
  title,
  showHeader = true,
  onHomeReselect,
  backgroundTask = "floating",
}: {
  children: ReactNode;
  title?: string;
  showHeader?: boolean;
  onHomeReselect?: () => void;
  /** Where the background video worker shows its progress: a floating pill, or a card at the end of the page. */
  backgroundTask?: "floating" | "inline";
}) {
  const [createOpen, setCreateOpen] = useState(false);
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
    const onScroll = () => {
      const y = window.scrollY;
      const delta = y - lastY.current;
      if (Math.abs(delta) < 8) return;
      setDockVisible(delta < 0 || y < 80);
      lastY.current = y;
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [hideOnScroll]);




  return (
    <div className="relative mx-auto min-h-screen w-full max-w-[480px] bg-background pb-32">
      {showHeader && (
        <header className="sticky top-0 z-30 flex items-center justify-between bg-background/85 px-5 pt-6 pb-3 backdrop-blur-lg">
          <Link to="/" className="flex items-center" aria-label="SokoSauti home">
            <img src={logo.url} alt="SokoSauti" className="h-10 w-auto object-contain" />
            {title ? (
              <span className="ml-2 font-display text-xl font-bold text-foreground">{title}</span>
            ) : null}
          </Link>
          <button
            type="button"
            onClick={() => setNotifOpen(true)}
            className="relative grid h-10 w-10 place-items-center rounded-full bg-surface text-foreground"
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
        {backgroundTask === "inline" && <VideoNormalizerWorker />}
      </main>

      <CreatePostSheet open={createOpen} onClose={() => setCreateOpen(false)} />
      <NotificationsSheet open={notifOpen} onClose={() => setNotifOpen(false)} />
      {backgroundTask === "floating" && <VideoNormalizerWorker compact />}


      {/* Bottom dock — flat icon row with a floating compose button */}
      <nav
        style={{
          transform: `translateX(-50%) translateY(${dockVisible ? "0px" : "calc(100% + 7rem)"})`,
          paddingBottom: "env(safe-area-inset-bottom)",
        }}
        className="fixed bottom-0 left-1/2 z-50 w-full max-w-[480px] transition-transform duration-300"
      >
        {/* Compose FAB — home dock only */}
        {pathname === "/" && (
          <button
            type="button"
            onClick={() => setCreateOpen((o) => !o)}
            aria-label="Create"
            className="absolute -top-[4.5rem] right-4 z-10 grid h-14 w-14 place-items-center rounded-full bg-gradient-primary text-primary-foreground shadow-glow transition-transform active:scale-95"
          >
            {createOpen ? <X className="h-7 w-7" /> : <Plus className="h-7 w-7" />}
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
  );
}

/** Standalone bottom nav for fullscreen pages (e.g. the video reel) that don't use AppShell. */
export function BottomNav({ dark = false }: { dark?: boolean }) {
  const { pathname } = useLocation();
  const chatUnread = useChatUnread();
  const items: NavItemDef[] = [
    HOME_NAV,
    VIDEOS_NAV,
    COLLABS_NAV,
    { ...CHAT_NAV, badge: chatUnread || undefined },
    ACCOUNT_NAV,
  ];
  return (
    <nav
      style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
      className="fixed bottom-0 left-1/2 z-50 w-full max-w-[480px] -translate-x-1/2"
    >
      <div
        className={`flex items-stretch px-3 py-2 backdrop-blur-xl ${
          dark ? "border-t border-white/10 bg-black/70" : "border-t border-border/40 bg-popover/95"
        }`}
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
      <Icon className={`h-7 w-7 ${active && !dark ? "fill-primary/20" : ""}`} strokeWidth={active ? 2.4 : 1.8} />

      {item.badge ? (
        <span className="absolute right-2 top-1 grid h-4 min-w-4 place-items-center rounded-full bg-primary px-1 text-[10px] font-bold text-primary-foreground">
          {item.badge}
        </span>
      ) : null}
    </Link>
  );
}

