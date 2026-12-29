import { Fragment, useEffect, useRef, useState } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ArrowLeft, ArrowUp, Copy, Flag, Info, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { BottomSheet, SheetAction } from "@/components/chat/BottomSheet";
import { ChatAvatar } from "@/components/chat/ChatAvatar";
import { StoryViewer } from "@/components/chat/StoryViewer";
import { t } from "@/components/chat/copy";
import { chatReportSubjects, messageReportSubjects } from "@/components/chat/reportSubjects";
import { useLongPress } from "@/components/chat/useLongPress";
import { ringOf, useStories } from "@/components/chat/useStories";
import { ReportSheet, type ReportSubject } from "@/components/report/ReportSheet";
import { VerifiedBadge } from "@/components/VerifiedBadge";
import { useSession } from "@/hooks/use-session";
import { supabase } from "@/integrations/supabase/client";
import {
  getConversation,
  markConversationRead,
  sendMessage,
  type ChatMessage,
} from "@/lib/chat.functions";
import { chatDay, clockTime, sameDay } from "@/lib/chat/chatTime";
import { firstName } from "@/lib/chat/chatFilters";
import { MAX_MESSAGE_LENGTH } from "@/lib/chat/limits";
import { openAt, type StoryPos } from "@/lib/chat/storyOrder";
import { userFacingMessage } from "@/lib/userFacingError";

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
  errorComponent: () => <div className="p-6 text-sm text-muted-foreground">{t("convo.error")}</div>,
});

/** Bubbles from one sender within this long of each other are one run (one time under it). */
const RUN_GAP_MS = 5 * 60_000;

/**
 * A conversation (creators-social SPEC §5.4): a 64 px header (Back; the picture, ringed and a
 * button to their stories when they have one; the name with a real ellipsis, badge and Brand tag,
 * one link to the profile; the Report chat flag), the brand line on a brand's thread, day lines,
 * bubbles in runs with the time once under each run, and a composer whose Send turns orange once
 * there is text (never `disabled`). A long press (or the context-menu key) on someone else's
 * message offers Copy text and Report message; on yours, Copy text. Sending, moderation, the
 * brand mirror, mark read and realtime are as before.
 */
function ConversationPage() {
  const { conversationId } = Route.useParams();
  const { user, loading } = useSession();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const getFn = useServerFn(getConversation);
  const sendFn = useServerFn(sendMessage);
  const readFn = useServerFn(markConversationRead);
  const [draft, setDraft] = useState("");
  const [report, setReport] = useState<ReportSubject[] | null>(null);
  const [held, setHeld] = useState<ChatMessage | null>(null);
  const [viewing, setViewing] = useState<StoryPos | null>(null);
  // The thread is one Tab stop (the last message, or the one last focused); the arrows move in it.
  const [focusId, setFocusId] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const stories = useStories();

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
        {
          event: "INSERT",
          schema: "public",
          table: "messages",
          filter: `conversation_id=eq.${conversationId}`,
        },
        () => qc.invalidateQueries({ queryKey: key }),
      )
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
    if (!report) inputRef.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data?.messages.length]);

  const send = useMutation({
    mutationFn: (body: string) => sendFn({ data: { conversation_id: conversationId, body } }),
    onSuccess: (res) => {
      if (res.brand_sync_failed) {
        toast.warning(t("convo.syncFailed"));
      }
      setDraft("");
      qc.invalidateQueries({ queryKey: key });
      qc.invalidateQueries({ queryKey: ["conversations"] });
      inputRef.current?.focus();
    },
    onError: (e: unknown) => toast.error(userFacingMessage(e, t("convo.sendFailed"))),
  });

  const hasText = draft.trim().length > 0;
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const body = draft.trim();
    if (!body || send.isPending) return;
    send.mutate(body);
  };

  const peer = data && !data.is_group ? (data.peers[0] ?? null) : null;
  const name = data?.is_group
    ? data.title?.trim() || "Community"
    : peer?.display_name?.trim() || (peer ? `@${peer.handle}` : "Creator");
  const photo = data?.is_group ? data.avatar_url : peer?.avatar_url;
  const badge = !!peer && peer.verified && peer.is_premium;
  const brand = !!peer?.is_brand;
  const story = peer ? stories.byUser.get(peer.id) : undefined;
  const nameOf = (senderId: string) => {
    const p = data?.peers.find((x) => x.id === senderId);
    return p?.display_name || (p ? `@${p.handle}` : name);
  };

  const avatar = (size: 42 | 80) =>
    story ? (
      <button
        type="button"
        onClick={() => setViewing(openAt(story, user?.id))}
        aria-label={t("row.story", { name })}
        className="grid shrink-0 place-items-center rounded-full"
        style={{ width: Math.max(44, size), height: Math.max(44, size) }}
      >
        <ChatAvatar
          name={name}
          photo={photo}
          brand={brand}
          group={data?.is_group}
          size={size}
          ring={ringOf(story)}
        />
      </button>
    ) : (
      <ChatAvatar name={name} photo={photo} brand={brand} group={data?.is_group} size={size} />
    );

  const messages = data?.messages ?? [];
  const tabbable = messages.some((x) => x.id === focusId) ? focusId : messages.at(-1)?.id;
  const now = new Date();

  return (
    <div className="relative mx-auto flex min-h-screen w-full max-w-[480px] flex-col bg-background">
      <header className="sticky top-0 z-30 flex h-16 items-center gap-1 border-b border-[rgb(255_236_220/0.08)] bg-background/[0.92] pl-1 pr-1.5 backdrop-blur-[16px]">
        <button
          type="button"
          onClick={() => navigate({ to: "/chat" })}
          aria-label={t("convo.back")}
          className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-foreground"
        >
          <ArrowLeft className="h-5 w-5" />
        </button>
        {data && (
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            {avatar(42)}
            {peer ? (
              <Link
                to="/c/$handle"
                params={{ handle: peer.handle }}
                aria-label={t("convo.headA11y", {
                  name,
                  verified: badge ? t("row.verified") : "",
                  brand: brand ? t("row.isBrand") : "",
                  h: peer.handle,
                })}
                className="flex min-h-11 min-w-0 flex-1 flex-col justify-center"
              >
                <TitleLine name={name} badge={badge} brand={brand} />
                <span className="truncate text-[12.5px] text-muted-foreground">
                  {t("convo.handle", { h: peer.handle })}
                </span>
              </Link>
            ) : (
              <div className="flex min-h-11 min-w-0 flex-1 flex-col justify-center">
                <TitleLine name={name} badge={false} brand={false} />
              </div>
            )}
          </div>
        )}
        {!data && <div className="flex-1" />}
        {data && (
          <button
            type="button"
            onClick={() => setReport(chatReportSubjects({ ...data, id: conversationId, name }))}
            aria-label="Report chat"
            className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-foreground active:bg-surface"
          >
            <Flag className="h-5 w-5" />
          </button>
        )}
      </header>
      {report && <ReportSheet subjects={report} onClose={() => setReport(null)} />}

      <main className="flex flex-1 flex-col gap-1 px-3.5 pb-[110px] pt-3.5">
        {isLoading && <Loader2 className="mx-auto mt-10 h-5 w-5 animate-spin text-primary" />}

        {data && brand && (
          <p className="mx-auto mb-1.5 mt-1 max-w-[300px] text-center text-[12.5px] leading-[1.45] text-quiet-foreground">
            <Info aria-hidden className="mr-1 inline h-[13px] w-[13px] align-[-2px]" />
            {t("convo.sync", { brand: name })}
          </p>
        )}

        {data && messages.length === 0 && (
          <div className="flex flex-col items-center gap-1 pb-2.5 pt-3 text-center">
            {avatar(80)}
            <p className="mt-2.5 flex max-w-full items-center justify-center gap-1.5 font-display text-[19px] font-bold tracking-[-0.015em]">
              <span className="min-w-0 truncate">{name}</span>
              {badge && (
                <VerifiedBadge className="h-[18px] w-[18px]" kind={brand ? "brand" : "creator"} />
              )}
            </p>
            {peer && <p className="text-sm text-muted-foreground">@{peer.handle}</p>}
            {peer && (
              <Link
                to="/c/$handle"
                params={{ handle: peer.handle }}
                className="mt-2 inline-flex h-11 items-center rounded-full bg-surface px-5 text-sm font-semibold text-foreground"
              >
                {t("convo.profile")}
              </Link>
            )}
            <p className="mt-4 text-[13px] text-quiet-foreground">{t("convo.start", { name })}</p>
          </div>
        )}

        {messages.map((m, i) => {
          const prev = messages[i - 1];
          const next = messages[i + 1];
          const mine = m.sender_id === user?.id;
          const newDay = !prev || !sameDay(prev.created_at, m.created_at);
          const endsRun =
            !next ||
            next.sender_id !== m.sender_id ||
            !sameDay(next.created_at, m.created_at) ||
            new Date(next.created_at).getTime() - new Date(m.created_at).getTime() > RUN_GAP_MS;
          return (
            <Fragment key={m.id}>
              {newDay && (
                <p className="mb-2 mt-3 self-center text-xs font-semibold text-quiet-foreground">
                  {chatDay(m.created_at, now)}
                </p>
              )}
              <Bubble
                message={m}
                mine={mine}
                who={mine ? t("row.you") : `${firstName(nameOf(m.sender_id))}:`}
                last={endsRun}
                held={held?.id === m.id}
                tabbable={m.id === tabbable}
                onFocus={() => setFocusId(m.id)}
                onHold={() => setHeld(m)}
              />
              {endsRun && (
                <p
                  className={`mx-1.5 mb-2 mt-0.5 text-[11.5px] tabular-nums text-quiet-foreground ${
                    mine ? "self-end" : "self-start"
                  }`}
                >
                  {clockTime(m.created_at)}
                </p>
              )}
            </Fragment>
          );
        })}
        <div ref={endRef} />
      </main>

      <form
        onSubmit={submit}
        className="fixed bottom-0 left-1/2 z-40 flex w-full max-w-[480px] -translate-x-1/2 items-end gap-2 border-t border-[rgb(255_236_220/0.08)] bg-background/[0.94] px-3 pb-[calc(10px+env(safe-area-inset-bottom))] pt-2.5 backdrop-blur-[16px]"
      >
        <textarea
          ref={inputRef}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) submit(e);
          }}
          rows={1}
          maxLength={MAX_MESSAGE_LENGTH}
          placeholder={t("convo.ph")}
          aria-label={t("convo.ph")}
          enterKeyHint="send"
          className="max-h-32 min-h-[46px] flex-1 resize-none rounded-[23px] bg-surface px-4 py-[11px] text-base leading-6 text-foreground shadow-[inset_0_0_0_1px_var(--hairline-strong)] placeholder:text-quiet-foreground focus:outline-none focus:shadow-[inset_0_0_0_1.5px_var(--field-edge)]"
        />
        <button
          type="submit"
          aria-label={t("convo.send")}
          aria-disabled={!hasText || undefined}
          aria-busy={send.isPending || undefined}
          className={`grid h-[46px] w-[46px] shrink-0 place-items-center rounded-full transition-colors duration-150 motion-reduce:transition-none ${
            hasText
              ? "bg-primary-cta text-white active:bg-primary-cta-press"
              : "bg-surface-elevated text-quiet-foreground"
          }`}
        >
          {send.isPending ? (
            <Loader2 className="h-5 w-5 animate-spin" />
          ) : (
            <ArrowUp className="h-5 w-5" strokeWidth={2.4} />
          )}
        </button>
      </form>

      {held && (
        <BottomSheet
          label={t("msg.label", {
            name: held.sender_id === user?.id ? t("row.you") : nameOf(held.sender_id),
          })}
          onClose={() => setHeld(null)}
        >
          <p className="mb-1.5 line-clamp-4 whitespace-pre-wrap break-words rounded-2xl bg-surface-elevated px-3.5 py-2.5 text-[14.5px] leading-[1.45]">
            {held.body}
          </p>
          <SheetAction
            icon={<Copy className="h-5 w-5" />}
            onClick={() => {
              const body = held.body;
              setHeld(null);
              void navigator.clipboard
                ?.writeText(body)
                .then(() => toast.success(t("msg.copied")))
                .catch(() => undefined);
            }}
          >
            {t("msg.copy")}
          </SheetAction>
          {held.sender_id !== user?.id && (
            <button
              type="button"
              aria-label="Report message"
              onClick={() => {
                const m = held;
                setHeld(null);
                setReport(messageReportSubjects(m, nameOf(m.sender_id)));
              }}
              className="-mx-2 flex min-h-[52px] w-[calc(100%+16px)] items-center gap-3.5 rounded-[14px] px-2 text-left text-base font-medium text-destructive-strong active:bg-surface-elevated"
            >
              <Flag aria-hidden className="h-5 w-5" />
              {t("msg.report")}
            </button>
          )}
        </BottomSheet>
      )}

      {viewing && (
        <StoryViewer
          groups={stories.groups}
          me={user?.id}
          start={viewing}
          onClose={() => {
            setViewing(null);
            void qc.invalidateQueries({ queryKey: ["stories"] });
          }}
        />
      )}
    </div>
  );
}

function TitleLine({ name, badge, brand }: { name: string; badge: boolean; brand: boolean }) {
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-[15.5px] font-semibold tracking-[-0.01em]">
      <span className="min-w-0 truncate">{name}</span>
      {badge && (
        <VerifiedBadge className="-ml-0.5 h-[15px] w-[15px]" kind={brand ? "brand" : "creator"} />
      )}
      {brand && (
        <span className="shrink-0 rounded-[7px] px-[7px] py-px text-[11.5px] font-semibold text-muted-foreground shadow-[inset_0_0_0_1px_var(--hairline-strong)]">
          {t("row.brand")}
        </span>
      )}
    </span>
  );
}

/** The thread's arrows: up and down (Home, End) move between messages, like one list. */
function moveInThread(e: React.KeyboardEvent<HTMLDivElement>) {
  const keys = ["ArrowUp", "ArrowDown", "Home", "End"];
  if (!keys.includes(e.key)) return;
  const all = Array.from(
    e.currentTarget.parentElement?.querySelectorAll<HTMLElement>("[data-msg]") ?? [],
  );
  const at = all.indexOf(e.currentTarget);
  const to =
    e.key === "Home" ? 0 : e.key === "End" ? all.length - 1 : at + (e.key === "ArrowUp" ? -1 : 1);
  const next = all[Math.max(0, Math.min(all.length - 1, to))];
  if (!next || next === e.currentTarget) return;
  e.preventDefault();
  next.focus();
}

/**
 * A bubble: theirs on surface, yours orange with dark words; the last of a run gets its tail. Its
 * spoken name says who sent it and when ("You: …, 16:02"), which only the side and colour show. A
 * long press (or the context-menu key) opens Copy text and Report; on a touch screen the words
 * aren't selectable (the press is the menu), with a mouse they are.
 */
function Bubble({
  message,
  mine,
  who,
  last,
  held,
  tabbable,
  onFocus,
  onHold,
}: {
  message: ChatMessage;
  mine: boolean;
  who: string;
  last: boolean;
  held: boolean;
  tabbable: boolean;
  onFocus: () => void;
  onHold: () => void;
}) {
  const press = useLongPress(onHold);
  return (
    <div
      {...press}
      data-msg=""
      tabIndex={tabbable ? 0 : -1}
      onFocus={onFocus}
      onKeyDown={moveInThread}
      className={`max-w-[78%] whitespace-pre-wrap break-words rounded-[20px] px-3.5 py-2.5 text-[15px] leading-[1.42] [-webkit-touch-callout:none] focus:outline-none focus-visible:ring-2 focus-visible:ring-foreground [@media(pointer:coarse)]:select-none ${
        mine
          ? `self-end bg-primary text-primary-foreground ${last ? "rounded-br-[6px]" : ""}`
          : `self-start bg-surface-elevated text-foreground ${last ? "rounded-bl-[6px]" : ""}`
      } ${held ? "ring-2 ring-foreground" : ""}`}
    >
      <span className="sr-only">{who} </span>
      {message.body}
      <span className="sr-only">, {clockTime(message.created_at)}</span>
    </div>
  );
}
