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

export function AppShell({ children, title, showHeader = true }: { children: ReactNode; title?: string; showHeader?: boolean }) {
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

      <main className="px-5">{children}</main>

      <CreatePostSheet open={createOpen} onClose={() => setCreateOpen(false)} />
      <NotificationsSheet open={notifOpen} onClose={() => setNotifOpen(false)} />
      <VideoNormalizerWorker compact />


      {/* Bottom dock — flush to bottom edge */}
      <nav className="fixed bottom-0 left-1/2 z-50 w-full max-w-[480px] -translate-x-1/2 pb-[env(safe-area-inset-bottom)]">
        <div className="relative flex items-center border-t border-border/40 bg-popover/95 px-3 pt-2 pb-2 backdrop-blur-xl">
          <div className="flex flex-1 items-center justify-around pr-8">
            {leftNav.map((item) => (
              <NavItem key={item.to} item={item} active={pathname === item.to} />
            ))}
          </div>

          {/* FAB — absolutely centred so the dock stays symmetrical */}
          <button
            type="button"
            onClick={() => setCreateOpen((o) => !o)}
            aria-label="Create"
            className="absolute left-1/2 top-0 z-10 grid h-14 w-14 -translate-x-1/2 -translate-y-7 place-items-center rounded-full bg-gradient-primary text-primary-foreground shadow-glow transition-transform active:scale-95"
          >
            {createOpen ? <X className="h-7 w-7" /> : <Plus className="h-7 w-7" />}
          </button>

          <div className="flex flex-1 items-center justify-around pl-8">
            {rightNav.map((item) => (
              <NavItem key={item.to} item={item} active={pathname.startsWith(item.to)} />
            ))}
          </div>
        </div>

      </nav>
    </div>
  );
}

function NavItem({
  item,
  active,
}: {
  item: { to: string; label: string; icon: typeof Home; badge?: number };
  active: boolean;
}) {
  const Icon = item.icon;
  return (
    <Link
      to={item.to}
      className={`relative flex min-w-[52px] flex-col items-center gap-0.5 rounded-full px-2 py-1.5 ${
        active ? "text-primary" : "text-muted-foreground"
      }`}
    >
      <span className="relative">
        <Icon className={`h-6 w-6 ${active ? "fill-primary/20" : ""}`} strokeWidth={active ? 2.4 : 1.8} />
        {item.badge ? (
          <span className="absolute -right-2 -top-1.5 grid h-4 min-w-4 place-items-center rounded-full bg-primary px-1 text-[10px] font-bold text-primary-foreground">
            {item.badge}
          </span>
        ) : null}
      </span>
      <span className="text-[11px] font-medium">{item.label}</span>
    </Link>
  );
}
