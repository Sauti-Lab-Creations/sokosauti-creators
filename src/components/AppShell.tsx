import { Link, useLocation } from "@tanstack/react-router";
import { Home, PlaySquare, Briefcase, User, Plus, X, Film, Video as VideoIcon, Image as ImageIcon, PenLine, Bell } from "lucide-react";
import { useState, type ReactNode } from "react";
import logo from "@/assets/sokosauti-logo.png.asset.json";

const NAV = [
  { to: "/", label: "Home", icon: Home },
  { to: "/videos", label: "Videos", icon: PlaySquare },
  { to: "/collaborations", label: "Collabs", icon: Briefcase, badge: 2 },
  { to: "/account", label: "Account", icon: User },
] as const;

const CREATE = [
  { label: "Reel", icon: Film, bg: "bg-[oklch(0.65_0.22_15)]" },
  { label: "Video", icon: VideoIcon, bg: "bg-[oklch(0.55_0.22_295)]" },
  { label: "Photo", icon: ImageIcon, bg: "bg-primary" },
  { label: "Write", icon: PenLine, bg: "bg-[oklch(0.82_0.17_95)]" },
];

export function AppShell({ children, title, showHeader = true }: { children: ReactNode; title?: string; showHeader?: boolean }) {
  const [createOpen, setCreateOpen] = useState(false);
  const { pathname } = useLocation();

  return (
    <div className="relative mx-auto min-h-screen w-full max-w-[480px] bg-background pb-32">
      {showHeader && (
        <header className="sticky top-0 z-30 flex items-center justify-between bg-background/85 px-5 pt-6 pb-3 backdrop-blur-lg">
          <Link to="/" className="flex items-center gap-2">
            <img src={logo.url} alt="SokoSauti" className="h-8 w-8 object-contain" />
            <span className="font-display text-xl font-bold text-foreground">
              {title ?? "SokoSauti"}
            </span>
          </Link>
          <button
            type="button"
            className="relative grid h-10 w-10 place-items-center rounded-full bg-surface text-foreground"
            aria-label="Notifications"
          >
            <Bell className="h-5 w-5" />
            <span className="absolute -right-0.5 -top-0.5 grid h-5 w-5 place-items-center rounded-full bg-primary text-[10px] font-bold text-primary-foreground">
              3
            </span>
          </button>
        </header>
      )}

      <main className="px-5">{children}</main>

      {/* Create menu overlay */}
      {createOpen && (
        <button
          aria-label="Close create menu"
          onClick={() => setCreateOpen(false)}
          className="fixed inset-0 z-40 mx-auto max-w-[480px] bg-background/70 backdrop-blur-sm"
        />
      )}

      {/* Bottom dock */}
      <nav className="fixed bottom-4 left-1/2 z-50 w-[calc(100%-2rem)] max-w-[448px] -translate-x-1/2">
        {createOpen && (
          <div className="absolute -top-24 left-1/2 flex -translate-x-1/2 gap-4 rounded-3xl bg-popover/95 px-5 py-4 shadow-card backdrop-blur-xl">
            {CREATE.map(({ label, icon: Icon, bg }) => (
              <button
                key={label}
                onClick={() => setCreateOpen(false)}
                className="flex flex-col items-center gap-1.5"
              >
                <span className={`grid h-12 w-12 place-items-center rounded-2xl ${bg} text-white shadow-card`}>
                  <Icon className="h-6 w-6" />
                </span>
                <span className="text-xs font-medium text-foreground">{label}</span>
              </button>
            ))}
          </div>
        )}

        <div className="relative flex items-center justify-between rounded-full bg-popover/95 px-3 py-2.5 shadow-card backdrop-blur-xl">
          {NAV.slice(0, 2).map((item) => (
            <NavItem key={item.to} item={item} active={pathname === item.to} />
          ))}

          {/* FAB */}
          <button
            type="button"
            onClick={() => setCreateOpen((o) => !o)}
            aria-label="Create"
            className="relative -mt-8 grid h-14 w-14 place-items-center rounded-full bg-gradient-primary text-primary-foreground shadow-glow transition-transform active:scale-95"
          >
            {createOpen ? <X className="h-7 w-7" /> : <Plus className="h-7 w-7" />}
          </button>

          {NAV.slice(2).map((item) => (
            <NavItem key={item.to} item={item} active={pathname.startsWith(item.to)} />
          ))}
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
      className={`relative flex min-w-[64px] flex-col items-center gap-0.5 rounded-full px-2 py-1.5 ${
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
