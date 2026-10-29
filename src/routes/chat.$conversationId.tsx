import { useEffect, useRef, useState } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ArrowLeft, Flag, Send, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { VerifiedBadge } from "@/components/VerifiedBadge";
import { ReportSheet } from "@/components/report/ReportSheet";
import { useSession } from "@/hooks/use-session";
import { supabase } from "@/integrations/supabase/client";
import { getConversation, markConversationRead, sendMessage } from "@/lib/chat.functions";

export const Route = createFileRoute("/chat/$conversationId")({
  head: () => ({
    meta: [
      { title: "Conversation · SokoSauti Creators" },
      { name: "description", content: "Your private conversation on SokoSauti Creators Hub." },
      { property: "og:title", content: "Conversation · SokoSauti Creators" },
      { property: "og:description", content: "Private creator-to-creator messaging on SokoSauti." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: ConversationPage,
  errorComponent: () => <div className="p-6 text-sm text-muted-foreground">Couldn&#39;t open this conversation.</div>,
});

function ConversationPage() {
  const { conversationId } = Route.useParams();
  const { user, loading } = useSession();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const getFn = useServerFn(getConversation);
  const sendFn = useServerFn(sendMessage);
  const readFn = useServerFn(markConversationRead);
  const [draft, setDraft] = useState("");
  const [reportOpen, setReportOpen] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!loading && !user) navigate({ to: "/auth" });
  }, [loading, user, navigate]);

  const key = ["conversation", conversationId] as const;
  const { data, isLoading } = useQuery({
    queryKey: key,
    queryFn: () => getFn({ data: { conversation_id: conversationId } }),
    enabled: !!user,
  });

  // Live thread
  useEffect(() => {
    if (!user) return;
    const ch = supabase
      .channel(`conversation:${conversationId}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "messages", filter: `conversation_id=eq.${conversationId}` },
        () => qc.invalidateQueries({ queryKey: key }),
      )
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [conversationId, user, qc]);

  // Mark read whenever the thread updates while open.
  useEffect(() => {
    if (!user || !data) return;
    void readFn({ data: { conversation_id: conversationId } }).then(() => {
      qc.invalidateQueries({ queryKey: ["chat-unread"] });
      qc.invalidateQueries({ queryKey: ["conversations"] });
    });
  }, [data, user, conversationId, readFn, qc]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
    // Not while the Report sheet is open: typing there must never land in this chat.
    if (!reportOpen) inputRef.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data?.messages.length]);

  const send = useMutation({
    mutationFn: (body: string) => sendFn({ data: { conversation_id: conversationId, body } }),
    onSuccess: (res) => {
      if (res.brand_sync_failed) {
        toast.warning("Sent here, but it couldn't reach the brand's SokoSauti inbox yet.");
      }
      setDraft("");
      qc.invalidateQueries({ queryKey: key });
      qc.invalidateQueries({ queryKey: ["conversations"] });
      inputRef.current?.focus();
    },
    onError: (e: unknown) => toast.error(e instanceof Error ? e.message : "Couldn't send"),
  });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const body = draft.trim();
    if (!body || send.isPending) return;
    send.mutate(body);
  };

  const peer = data?.peers[0];
  const name = data?.is_group ? data.title ?? "Community" : peer?.display_name ?? "Creator";
  const avatar = data?.is_group ? data.avatar_url : peer?.avatar_url;

  return (
    <div className="relative mx-auto flex min-h-screen w-full max-w-[480px] flex-col bg-background">
      <header className="sticky top-0 z-30 flex items-center gap-3 border-b border-border/40 bg-background/95 px-4 py-3 backdrop-blur-lg">
        <button type="button" onClick={() => navigate({ to: "/chat" })} aria-label="Back to chats" className="text-muted-foreground">
          <ArrowLeft className="h-5 w-5" />
        </button>
        {avatar ? (
          <img src={avatar} alt="" className="h-9 w-9 rounded-full object-cover" />
        ) : (
          <span className="grid h-9 w-9 place-items-center rounded-full bg-gradient-primary text-sm font-bold text-primary-foreground">
            {name.slice(0, 1).toUpperCase()}
          </span>
        )}
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1 truncate text-sm font-bold">
            {name}
            {peer?.verified && peer?.is_premium && <VerifiedBadge className="h-3.5 w-3.5 shrink-0" />}
          </p>
          {peer && (
            <Link to="/c/$handle" params={{ handle: peer.handle }} className="truncate text-[11px] text-muted-foreground">
              @{peer.handle} · View profile
            </Link>
          )}
        </div>
        {data && (
          <button
            type="button"
            onClick={() => setReportOpen(true)}
            aria-label="Report chat"
            className="grid h-9 w-9 place-items-center rounded-full text-muted-foreground active:bg-surface"
          >
            <Flag className="h-4 w-4" />
          </button>
        )}
      </header>
      {reportOpen && data && (
        <ReportSheet
          subjects={[
            { type: "conversation", id: conversationId, label: "This chat", name: name },
            ...(!data.is_group && peer
              ? [
                  {
                    type: "profile" as const,
                    id: peer.id,
                    label: `@${peer.handle}'s account`,
                    name: peer.display_name,
                  },
                ]
              : []),
          ]}
          onClose={() => setReportOpen(false)}
        />
      )}

      <main className="flex-1 space-y-2 px-4 py-4 pb-28">
        {isLoading && <Loader2 className="mx-auto mt-10 h-5 w-5 animate-spin text-primary" />}

        {!isLoading && data && (
          <div className="flex flex-col items-center gap-2 pb-6 pt-2">
            {avatar ? (
              <img src={avatar} alt="" className="h-20 w-20 rounded-full object-cover" />
            ) : (
              <span className="grid h-20 w-20 place-items-center rounded-full bg-gradient-primary text-2xl font-bold text-primary-foreground">
                {name.slice(0, 1).toUpperCase()}
              </span>
            )}
            <p className="flex items-center gap-1 text-lg font-bold">
              {name}
              {peer?.verified && peer?.is_premium && <VerifiedBadge className="h-4 w-4 shrink-0" />}
            </p>
            {peer && <p className="text-sm text-muted-foreground">@{peer.handle}</p>}
            {peer && (
              <Link
                to="/c/$handle"
                params={{ handle: peer.handle }}
                className="mt-1 rounded-full bg-surface px-5 py-2 text-sm font-semibold text-foreground"
              >
                View profile
              </Link>
            )}
          </div>
        )}

        {!isLoading && data?.messages.length === 0 && (
          <p className="text-center text-xs text-muted-foreground">
            This is the start of your conversation with {name}.
          </p>
        )}
        {data?.messages.map((m, idx) => {
          const mine = m.sender_id === user?.id;
          const prev = data.messages[idx - 1];
          const day = new Date(m.created_at).toDateString();
          const showDay = !prev || new Date(prev.created_at).toDateString() !== day;
          return (
            <div key={m.id}>
              {showDay && (
                <p className="py-3 text-center text-xs text-muted-foreground">
                  {new Date(m.created_at).toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" })}
                </p>
              )}
              <div className={`flex ${mine ? "justify-end" : "justify-start"}`}>
                <div
                  className={`max-w-[78%] rounded-2xl px-3.5 py-2.5 text-sm ${
                    mine
                      ? "rounded-br-md bg-primary text-primary-foreground"
                      : "rounded-bl-md bg-surface text-foreground"
                  }`}
                >
                  <p className="whitespace-pre-wrap break-words">{m.body}</p>
                  <p className={`mt-1 text-right text-[10px] ${mine ? "text-primary-foreground/70" : "text-muted-foreground"}`}>
                    {new Date(m.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                  </p>
                </div>
              </div>
            </div>
          );
        })}
        <div ref={endRef} />
      </main>


      <form
        onSubmit={submit}
        className="fixed bottom-0 left-1/2 z-40 w-full max-w-[480px] -translate-x-1/2 border-t border-border/40 bg-popover/95 px-4 py-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] backdrop-blur-xl"
      >
        <div className="flex items-end gap-2">
          <textarea
            ref={inputRef}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) submit(e);
            }}
            rows={1}
            placeholder="Message"
            className="max-h-32 flex-1 resize-none rounded-2xl bg-surface px-4 py-3 text-base text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
          />
          <button
            type="submit"
            disabled={!draft.trim() || send.isPending}
            aria-label="Send message"
            className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-gradient-primary text-primary-foreground disabled:opacity-40"
          >
            {send.isPending ? <Loader2 className="h-5 w-5 animate-spin" /> : <Send className="h-5 w-5" />}
          </button>
        </div>
      </form>
    </div>
  );
}
