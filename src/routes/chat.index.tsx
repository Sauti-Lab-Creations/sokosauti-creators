import { useEffect, useMemo, useState } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ChevronDown, Search, MessageSquare, Users, Settings, Inbox, Loader2 } from "lucide-react";
import { formatDistanceToNowStrict } from "date-fns";
import { AppShell } from "@/components/AppShell";
import { StoryRail } from "@/components/chat/StoryRail";
import { VerifiedBadge } from "@/components/VerifiedBadge";
import { useSession } from "@/hooks/use-session";
import { supabase } from "@/integrations/supabase/client";
import { listConversations, type ConversationSummary } from "@/lib/chat.functions";
import { myProfile } from "@/lib/posts.functions";

type Filter = "all" | "unread" | "direct" | "community";

const FILTERS: { key: Filter; label: string; icon: typeof Inbox }[] = [
  { key: "all", label: "All", icon: Inbox },
  { key: "unread", label: "Unread", icon: MessageSquare },
  { key: "direct", label: "Direct", icon: MessageSquare },
  { key: "community", label: "Community", icon: Users },
];

export const Route = createFileRoute("/chat/")({
  head: () => ({
    meta: [
      { title: "Chat · SokoSauti Creators" },
      { name: "description", content: "Message creators you follow, share 24-hour stories and keep your collabs moving." },
      { property: "og:title", content: "Chat · SokoSauti Creators" },
      { property: "og:description", content: "Message creators you follow and share 24-hour stories on SokoSauti." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: ChatInboxPage,
});

function ChatInboxPage() {
  const { user, loading } = useSession();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const listFn = useServerFn(listConversations);
  const profileFn = useServerFn(myProfile);
  const [filter, setFilter] = useState<Filter>("all");
  const [menuOpen, setMenuOpen] = useState(false);
  const [q, setQ] = useState("");

  useEffect(() => {
    if (!loading && !user) navigate({ to: "/auth" });
  }, [loading, user, navigate]);

  const { data: prof } = useQuery({
    queryKey: ["my-profile", user?.id],
    queryFn: () => profileFn(),
    enabled: !!user,
  });

  const { data: convs, isLoading } = useQuery({
    queryKey: ["conversations", user?.id, filter],
    queryFn: () => listFn({ data: { filter } }),
    enabled: !!user,
    staleTime: 10_000,
  });

  // Live inbox: any new message re-sorts and re-counts the list.
  useEffect(() => {
    if (!user) return;
    const ch = supabase
      .channel("chat-inbox")
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "messages" }, () => {
        qc.invalidateQueries({ queryKey: ["conversations"] });
        qc.invalidateQueries({ queryKey: ["chat-unread"] });
      })
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [user, qc]);

  const filtered = useMemo(() => {
    const term = q.trim().toLowerCase();
    if (!term) return convs ?? [];
    return (convs ?? []).filter((c) => {
      const names = c.peers.map((p) => `${p.display_name} ${p.handle}`).join(" ");
      return `${c.title ?? ""} ${names} ${c.last_message ?? ""}`.toLowerCase().includes(term);
    });
  }, [convs, q]);

  const activeLabel = FILTERS.find((f) => f.key === filter)?.label ?? "All";

  return (
    <AppShell showHeader={false}>
      <header className="sticky top-0 z-30 -mx-5 flex items-center justify-between gap-3 bg-background/90 px-5 pt-6 pb-3 backdrop-blur-lg">
        <Link to="/account" aria-label="Your profile" className="shrink-0">
          {prof?.profile.avatar_url ? (
            <img src={prof.profile.avatar_url} alt="Your profile" className="h-10 w-10 rounded-full object-cover" />
          ) : (
            <span className="grid h-10 w-10 place-items-center rounded-full bg-gradient-primary text-sm font-bold text-primary-foreground">
              {(prof?.profile.display_name ?? "S").slice(0, 1).toUpperCase()}
            </span>
          )}
        </Link>

        <h1 className="font-display text-xl font-bold">Chat</h1>

        <div className="relative shrink-0">
          <button
            type="button"
            onClick={() => setMenuOpen((o) => !o)}
            className="flex items-center gap-1 rounded-full bg-surface px-3 py-2 text-xs font-semibold"
            aria-expanded={menuOpen}
          >
            {activeLabel}
            <ChevronDown className={`h-4 w-4 transition-transform ${menuOpen ? "rotate-180" : ""}`} />
          </button>
          {menuOpen && (
            <>
              <button type="button" aria-label="Close menu" className="fixed inset-0 z-10 cursor-default" onClick={() => setMenuOpen(false)} />
              <div className="absolute right-0 z-20 mt-2 w-44 overflow-hidden rounded-2xl border border-border bg-popover shadow-xl">
                {FILTERS.map((f) => (
                  <button
                    key={f.key}
                    type="button"
                    onClick={() => {
                      setFilter(f.key);
                      setMenuOpen(false);
                    }}
                    className={`flex w-full items-center gap-2 px-4 py-3 text-left text-sm ${
                      filter === f.key ? "bg-surface text-primary" : "text-foreground"
                    }`}
                  >
                    <f.icon className="h-4 w-4" />
                    {f.label}
                  </button>
                ))}
                <Link
                  to="/settings"
                  onClick={() => setMenuOpen(false)}
                  className="flex w-full items-center gap-2 border-t border-border px-4 py-3 text-left text-sm text-muted-foreground"
                >
                  <Settings className="h-4 w-4" /> Settings
                </Link>
              </div>
            </>
          )}
        </div>
      </header>

      <section className="pt-2">
        <StoryRail />
      </section>

      <div className="mt-4 flex items-center gap-3 rounded-2xl bg-surface px-4 py-3.5">
        <Search className="h-5 w-5 text-muted-foreground" />
        <input
          type="text"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search conversations"
          className="flex-1 bg-transparent text-base text-foreground placeholder:text-muted-foreground focus:outline-none"
        />
      </div>

      <section className="mt-4 space-y-1">
        {isLoading && <Loader2 className="mx-auto mt-8 h-5 w-5 animate-spin text-primary" />}
        {!isLoading && filtered.length === 0 && (
          <div className="rounded-2xl border border-dashed border-border bg-surface p-8 text-center">
            <MessageSquare className="mx-auto h-6 w-6 text-primary" />
            <p className="mt-2 text-sm font-semibold">No conversations yet</p>
            <p className="mt-1 text-xs text-muted-foreground">
              Follow a creator, open their profile and tap the message icon to start chatting.
            </p>
          </div>
        )}
        {filtered.map((c) => (
          <ConversationRow key={c.id} conv={c} />
        ))}
      </section>
    </AppShell>
  );
}

function ConversationRow({ conv }: { conv: ConversationSummary }) {
  const peer = conv.peers[0];
  const name = conv.is_group ? conv.title ?? "Community" : peer?.display_name ?? "Creator";
  const avatar = conv.is_group ? conv.avatar_url : peer?.avatar_url;

  return (
    <Link
      to="/chat/$conversationId"
      params={{ conversationId: conv.id }}
      className="flex items-center gap-3 rounded-2xl px-2 py-3 active:bg-surface"
    >
      {avatar ? (
        <img src={avatar} alt="" className="h-12 w-12 shrink-0 rounded-full object-cover" />
      ) : (
        <span className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-gradient-primary text-base font-bold text-primary-foreground">
          {name.slice(0, 1).toUpperCase()}
        </span>
      )}
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1">
          <p className="truncate text-sm font-semibold">{name}</p>
          {peer?.verified && peer?.is_premium && <VerifiedBadge className="h-3.5 w-3.5 shrink-0" />}
        </div>
        <p className={`truncate text-xs ${conv.unread ? "font-semibold text-foreground" : "text-muted-foreground"}`}>
          {conv.last_message ?? "Say hello"}
        </p>
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1">
        <span className="text-[10px] text-muted-foreground">
          {formatDistanceToNowStrict(new Date(conv.last_message_at), { addSuffix: false })}
        </span>
        {conv.unread > 0 && (
          <span className="grid h-5 min-w-5 place-items-center rounded-full bg-primary px-1 text-[10px] font-bold text-primary-foreground">
            {conv.unread > 99 ? "99+" : conv.unread}
          </span>
        )}
      </div>
    </Link>
  );
}
