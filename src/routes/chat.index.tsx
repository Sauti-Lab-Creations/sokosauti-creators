import { useEffect, useMemo, useRef, useState } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Check, Flag, Search, User, X } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { BottomSheet, SheetAction } from "@/components/chat/BottomSheet";
import { ChatAvatar } from "@/components/chat/ChatAvatar";
import { StoryRail } from "@/components/chat/StoryRail";
import { StoryViewer } from "@/components/chat/StoryViewer";
import { t } from "@/components/chat/copy";
import { chatReportSubjects } from "@/components/chat/reportSubjects";
import { useLongPress } from "@/components/chat/useLongPress";
import { ringOf, useStories } from "@/components/chat/useStories";
import { ReportSheet } from "@/components/report/ReportSheet";
import { VerifiedBadge } from "@/components/VerifiedBadge";
import { useSession } from "@/hooks/use-session";
import { supabase } from "@/integrations/supabase/client";
import {
  listConversations,
  markConversationRead,
  type ConversationSummary,
} from "@/lib/chat.functions";
import {
  applyFilter,
  chatCounts,
  chatName,
  chatPeer,
  chipsFor,
  isBrandChat,
  lastLine,
  searchChats,
  showsBadge,
  type ChatFilter,
} from "@/lib/chat/chatFilters";
import { shortChatTime } from "@/lib/chat/chatTime";
import { openAt, type StoryPos } from "@/lib/chat/storyOrder";
import type { StoryGroup } from "@/lib/chat/types";
import { myProfile } from "@/lib/posts.functions";

export const Route = createFileRoute("/chat/")({
  head: () => ({
    meta: [
      { title: "Chat · SokoSauti Creators" },
      {
        name: "description",
        content: "Message creators you follow, share 24-hour stories and keep your collabs moving.",
      },
      { property: "og:title", content: "Chat · SokoSauti Creators" },
      {
        property: "og:description",
        content: "Message creators you follow and share 24-hour stories on SokoSauti.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: ChatInboxPage,
});

const CHIP_LABEL: Record<ChatFilter, string> = {
  all: t("chip.all"),
  unread: t("chip.unread"),
  brands: t("chip.brands"),
  direct: t("chip.direct"),
  community: t("chip.community"),
};

/**
 * Chat (creators-social SPEC §5.1–§5.3): "Chat" and your picture, a search under the title, the
 * stories tray (your story first, never twice), chips All · Unread · Brands (Direct and Community
 * once a group exists) worked out from one list, and the rows. A ringed picture opens that person's
 * stories; the row opens the chat; a long press, a right click or the context-menu key opens the
 * row's sheet (Mark as read, View profile, Report chat). The old filter menu and its Settings link
 * are gone (Settings stays in Account).
 */
function ChatInboxPage() {
  const { user, loading } = useSession();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const listFn = useServerFn(listConversations);
  const profileFn = useServerFn(myProfile);
  const readFn = useServerFn(markConversationRead);
  const [filter, setFilter] = useState<ChatFilter>("all");
  const [q, setQ] = useState("");
  const [viewing, setViewing] = useState<StoryPos | null>(null);
  const [actionsFor, setActionsFor] = useState<ConversationSummary | null>(null);
  const [reportFor, setReportFor] = useState<ConversationSummary | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const stories = useStories();

  useEffect(() => {
    if (!loading && !user) navigate({ to: "/auth" });
  }, [loading, user, navigate]);

  const { data: prof } = useQuery({
    queryKey: ["my-profile", user?.id],
    queryFn: () => profileFn(),
    enabled: !!user,
  });

  // One list; every chip is worked out from it (the server's filter enum stays as it is).
  const convs = useQuery({
    queryKey: ["conversations", user?.id, "all"],
    queryFn: () => listFn({ data: { filter: "all" } }),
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

  const all = useMemo(() => convs.data ?? [], [convs.data]);
  const chips = chipsFor(all);
  const active: ChatFilter = chips.includes(filter) ? filter : "all";
  const counts = chatCounts(all);
  const shown = useMemo(() => searchChats(applyFilter(all, active), q), [all, active, q]);
  const searching = q.trim().length > 0;

  const markRead = async (conv: ConversationSummary) => {
    setActionsFor(null);
    await readFn({ data: { conversation_id: conv.id } }).catch(() => undefined);
    void qc.invalidateQueries({ queryKey: ["conversations"] });
    void qc.invalidateQueries({ queryKey: ["chat-unread"] });
  };

  const header = (
    <header className="sticky top-0 z-30 -mx-5 flex items-center justify-between bg-background/[0.92] px-5 pb-1 pt-3.5 backdrop-blur-[16px]">
      <h1 className="font-display text-[28px] font-bold leading-[44px] tracking-[-0.025em]">
        {t("title")}
      </h1>
      <Link
        to="/account"
        aria-label={t("me")}
        className="-mr-1 grid h-11 w-11 shrink-0 place-items-center rounded-full"
      >
        {prof?.profile.avatar_url ? (
          <img
            src={prof.profile.avatar_url}
            alt=""
            className="h-9 w-9 rounded-full object-cover shadow-[0_0_0_1px_var(--hairline-strong)]"
          />
        ) : (
          <span className="grid h-9 w-9 place-items-center rounded-full bg-gradient-primary text-sm font-bold text-primary-foreground">
            {(prof?.profile.display_name ?? "S").slice(0, 1).toUpperCase()}
          </span>
        )}
      </Link>
    </header>
  );

  const searchBar = (
    <div className="pb-1 pt-1.5">
      <label className="flex h-11 items-center gap-2.5 rounded-[14px] bg-surface pl-3.5 pr-1 shadow-[inset_0_0_0_1px_rgb(255_236_220/0.08)]">
        <Search aria-hidden className="h-[18px] w-[18px] shrink-0 text-quiet-foreground" />
        <input
          ref={searchRef}
          type="text"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={t("search.ph")}
          aria-label={t("search.ph")}
          enterKeyHint="search"
          inputMode="search"
          autoComplete="off"
          className="h-11 min-w-0 flex-1 bg-transparent text-base text-foreground placeholder:text-quiet-foreground focus:outline-none"
        />
        {searching && (
          <button
            type="button"
            onClick={() => {
              setQ("");
              searchRef.current?.focus();
            }}
            aria-label={t("search.clear")}
            className="grid h-11 w-11 shrink-0 place-items-center rounded-xl text-muted-foreground"
          >
            <X className="h-[18px] w-[18px]" />
          </button>
        )}
      </label>
    </div>
  );

  let body;
  if (!user || convs.isLoading) {
    body = (
      <>
        {searchBar}
        <div aria-hidden className="-mx-5 flex gap-3.5 overflow-hidden px-5 pb-1 pt-2.5">
          {[0, 1, 2, 3, 4].map((i) => (
            <span
              key={i}
              className="chat-shimmer block h-[104px] w-[76px] shrink-0 rounded-[18px]"
            />
          ))}
        </div>
        <div aria-busy="true" aria-label={t("loading")} className="pt-1.5">
          {[0.62, 0.5, 0.7, 0.44, 0.58].map((w) => (
            <div key={w} className="flex h-[74px] items-center gap-3.5">
              <span className="chat-shimmer block h-[54px] w-[54px] shrink-0 rounded-full" />
              <span className="flex flex-1 flex-col gap-[9px]">
                <span
                  className="chat-shimmer block h-3 rounded-full"
                  style={{ width: `${w * 100}%` }}
                />
                <span
                  className="chat-shimmer block h-3 rounded-full opacity-70"
                  style={{ width: `${w * 70}%` }}
                />
              </span>
            </div>
          ))}
        </div>
      </>
    );
  } else if (convs.isError && !convs.data) {
    body = (
      <>
        <StoryRail onOpen={setViewing} />
        <div role="alert" className="px-1 pt-7">
          <h2 className="mb-1.5 font-display text-[17px] font-bold tracking-[-0.015em]">
            {t("error.title")}
          </h2>
          <p className="mb-1 text-sm leading-[1.5] text-muted-foreground">{t("error.body")}</p>
          <button
            type="button"
            onClick={() => void convs.refetch()}
            className="-ml-1 min-h-11 px-1 text-sm font-semibold underline underline-offset-4"
          >
            {t("retry")}
          </button>
        </div>
      </>
    );
  } else if (all.length === 0) {
    body = (
      <>
        <StoryRail onOpen={setViewing} />
        <EmptyChats />
      </>
    );
  } else {
    body = (
      <>
        {searchBar}
        {!searching && <StoryRail onOpen={setViewing} />}
        <div
          role="group"
          aria-label={t("chips.label")}
          className="-mx-5 flex gap-2 overflow-x-auto px-5 pb-0.5 pt-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {chips.map((key) => {
            const n = key === "all" ? null : counts[key];
            const on = active === key;
            return (
              <button
                key={key}
                type="button"
                aria-pressed={on}
                aria-label={n == null ? undefined : t("chip.a11y", { label: CHIP_LABEL[key], n })}
                onClick={() => setFilter(key)}
                className={`relative my-1 inline-flex h-9 shrink-0 items-center gap-[7px] rounded-full px-[15px] text-sm font-semibold after:absolute after:inset-x-0 after:-inset-y-1 after:content-[''] ${
                  on
                    ? "bg-foreground text-background"
                    : "bg-surface text-foreground shadow-[inset_0_0_0_1px_var(--hairline-strong)]"
                }`}
              >
                {CHIP_LABEL[key]}
                {!!n && (
                  <span
                    aria-hidden
                    className={`text-[12.5px] font-bold tabular-nums ${on ? "text-background/70" : "text-primary"}`}
                  >
                    {n}
                  </span>
                )}
              </button>
            );
          })}
        </div>
        <ul aria-label={t("list.label")} className="pt-1.5">
          {shown.map((c) => (
            <ChatRow
              key={c.id}
              conv={c}
              me={user.id}
              story={!c.is_group ? stories.byUser.get(chatPeer(c)?.id ?? "") : undefined}
              onStory={(g) => setViewing(openAt(g, user.id))}
              onActions={() => setActionsFor(c)}
            />
          ))}
          {shown.length === 0 && (
            <li role="status" className="px-1 pt-[26px]">
              {searching ? (
                <InlineEmpty
                  title={t("nomatch.title", { q: q.trim() })}
                  body={t("nomatch.body")}
                  action={t("search.clear")}
                  onAction={() => {
                    setQ("");
                    searchRef.current?.focus();
                  }}
                />
              ) : active === "unread" ? (
                <InlineEmpty
                  title={t("caught.title")}
                  body={t("caught.body")}
                  action={t("showAll")}
                  onAction={() => setFilter("all")}
                />
              ) : active === "brands" ? (
                <InlineEmpty
                  title={t("none.brands")}
                  body={t("none.brandsBody")}
                  action={t("showAll")}
                  onAction={() => setFilter("all")}
                />
              ) : (
                <InlineEmpty
                  title={active === "community" ? t("none.community") : t("none.direct")}
                  action={t("showAll")}
                  onAction={() => setFilter("all")}
                />
              )}
            </li>
          )}
        </ul>
      </>
    );
  }

  const sheetConv = actionsFor;
  const sheetPeer = sheetConv ? chatPeer(sheetConv) : null;
  const sheetName = sheetConv ? chatName(sheetConv) : "";

  return (
    <AppShell showHeader={false}>
      {header}
      {body}

      {sheetConv && (
        <BottomSheet
          label={t("act.label", { name: sheetName })}
          onClose={() => setActionsFor(null)}
        >
          <div className="mb-1.5 flex items-center gap-3 border-b border-[rgb(255_236_220/0.08)] pb-3 pt-0.5">
            <ChatAvatar
              name={sheetName}
              photo={sheetConv.is_group ? sheetConv.avatar_url : sheetPeer?.avatar_url}
              brand={!!sheetPeer?.is_brand}
              group={sheetConv.is_group}
              size={44}
            />
            <div className="min-w-0">
              <b className="block truncate text-base">{sheetName}</b>
              {sheetPeer && (
                <span className="block truncate text-[13.5px] text-muted-foreground">
                  @{sheetPeer.handle}
                </span>
              )}
            </div>
          </div>
          {sheetConv.unread > 0 && (
            <SheetAction
              icon={<Check className="h-5 w-5" />}
              onClick={() => void markRead(sheetConv)}
            >
              {t("act.read")}
            </SheetAction>
          )}
          {sheetPeer && (
            <SheetAction
              icon={<User className="h-5 w-5" />}
              onClick={() => {
                setActionsFor(null);
                void navigate({ to: "/c/$handle", params: { handle: sheetPeer.handle } });
              }}
            >
              {t("act.profile")}
            </SheetAction>
          )}
          <button
            type="button"
            aria-label="Report chat"
            onClick={() => {
              setActionsFor(null);
              setReportFor(sheetConv);
            }}
            className="-mx-2 flex min-h-[52px] w-[calc(100%+16px)] items-center gap-3.5 rounded-[14px] px-2 text-left text-base font-medium text-destructive-strong active:bg-surface-elevated"
          >
            <Flag aria-hidden className="h-5 w-5" />
            {t("act.report")}
          </button>
        </BottomSheet>
      )}
      {reportFor && (
        <ReportSheet
          subjects={chatReportSubjects({ ...reportFor, name: chatName(reportFor) })}
          onClose={() => setReportFor(null)}
        />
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
    </AppShell>
  );
}

/** A row (SPEC §5.2): picture (ringed when they have a live story), name, tags, time, last line. */
function ChatRow({
  conv,
  me,
  story,
  onStory,
  onActions,
}: {
  conv: ConversationSummary;
  me: string;
  story: StoryGroup | undefined;
  onStory: (group: StoryGroup) => void;
  onActions: () => void;
}) {
  const press = useLongPress(onActions);
  const peer = chatPeer(conv);
  const name = chatName(conv);
  const badge = showsBadge(conv);
  const brand = isBrandChat(conv);
  const unread = conv.unread > 0;
  const time = shortChatTime(conv.last_message_at);
  const line = lastLine(conv, me);
  const lastText =
    line.kind === "hello"
      ? t("row.hello")
      : `${line.you ? `${t("row.you")} ` : line.sender ? `${line.sender}: ` : ""}${line.text}`;
  const label = t("row.a11y", {
    name,
    verified: badge ? t("row.verified") : "",
    brand: brand ? t("row.isBrand") : "",
    unread: unread ? t("row.unread", { n: conv.unread }) : "",
    last: lastText,
    time,
  });
  return (
    <li className="relative">
      <Link
        to="/chat/$conversationId"
        params={{ conversationId: conv.id }}
        aria-label={label}
        {...press}
        className="relative -mx-2.5 flex min-h-[74px] select-none items-center gap-3.5 rounded-[18px] px-2.5 py-[9px] [-webkit-touch-callout:none] active:bg-surface"
      >
        <ChatAvatar
          name={name}
          photo={conv.is_group ? conv.avatar_url : peer?.avatar_url}
          brand={!!peer?.is_brand}
          group={conv.is_group}
          size={54}
          ring={ringOf(story)}
        />
        <span className="flex min-w-0 flex-1 flex-col gap-[3px]">
          <span className="flex min-w-0 items-center gap-[7px]">
            <span
              className={`min-w-0 truncate text-[15.5px] tracking-[-0.01em] ${unread ? "font-bold" : "font-semibold"}`}
            >
              {name}
            </span>
            {badge && (
              <VerifiedBadge
                className="-ml-[3px] h-[15px] w-[15px]"
                kind={brand ? "brand" : "creator"}
              />
            )}
            {/* Under 340 px (130 % text) the tag gives its room to the name; the row's spoken name
                still says brand. */}
            {brand && (
              <span className="shrink-0 rounded-[7px] px-[7px] py-px text-[11.5px] font-semibold text-muted-foreground shadow-[inset_0_0_0_1px_var(--hairline-strong)] max-[339px]:hidden">
                {t("row.brand")}
              </span>
            )}
            <span
              className={`ml-auto shrink-0 pl-1 text-[12.5px] tabular-nums ${
                unread ? "font-semibold text-primary" : "text-quiet-foreground"
              }`}
            >
              {time}
            </span>
          </span>
          <span className="flex min-w-0 items-center gap-[7px]">
            <span
              className={`min-w-0 flex-1 truncate text-sm ${
                unread ? "font-medium text-foreground" : "text-muted-foreground"
              }`}
            >
              {line.kind === "hello" ? (
                t("row.hello")
              ) : (
                <>
                  {line.you && <span className="text-quiet-foreground">{t("row.you")} </span>}
                  {line.sender && `${line.sender}: `}
                  {line.text}
                </>
              )}
            </span>
            {unread && (
              <span className="ml-auto grid h-[22px] min-w-[22px] shrink-0 place-items-center rounded-full bg-primary px-1.5 text-xs font-bold tabular-nums text-primary-foreground">
                {conv.unread > 99 ? "99+" : conv.unread}
              </span>
            )}
          </span>
        </span>
      </Link>
      {story && (
        <button
          type="button"
          onClick={() => onStory(story)}
          aria-label={t("row.story", { name })}
          className="absolute -left-1 top-1.5 z-[2] h-[62px] w-[62px] rounded-full"
        />
      )}
    </li>
  );
}

function InlineEmpty({
  title,
  body,
  action,
  onAction,
}: {
  title: string;
  body?: string;
  action: string;
  onAction: () => void;
}) {
  return (
    <>
      <h2 className="mb-1.5 font-display text-[17px] font-bold tracking-[-0.015em]">{title}</h2>
      {body && <p className="mb-1 text-sm leading-[1.5] text-muted-foreground">{body}</p>}
      <button
        type="button"
        onClick={onAction}
        className="-ml-1 min-h-11 px-1 text-sm font-semibold underline underline-offset-4"
      >
        {action}
      </button>
    </>
  );
}

/** No chats at all: the voice signature, what Chat is for, and one orange Find creators. */
function EmptyChats() {
  return (
    <div className="flex flex-col items-center px-7 pt-10 text-center">
      <svg width="96" height="80" viewBox="0 0 96 80" fill="none" aria-hidden>
        <path
          d="M14 10h44a10 10 0 0 1 10 10v20a10 10 0 0 1-10 10H32l-12 10V50h-6A10 10 0 0 1 4 40V20a10 10 0 0 1 10-10Z"
          stroke="var(--quiet-foreground)"
          strokeWidth="1.8"
          strokeLinejoin="round"
        />
        <path
          d="M38 30h44a10 10 0 0 1 10 10v18a10 10 0 0 1-10 10h-6v10L64 68H38a10 10 0 0 1-10-10V40a10 10 0 0 1 10-10Z"
          fill="var(--surface)"
          stroke="var(--foreground)"
          strokeWidth="1.8"
          strokeLinejoin="round"
        />
        <g stroke="var(--primary)" strokeWidth="2.4" strokeLinecap="round">
          <path d="M46 49v0M52 45v8M58 41v16M64 45v8M70 49v0" />
        </g>
      </svg>
      <h2 className="mb-2 mt-5 font-display text-[21px] font-bold tracking-[-0.02em]">
        {t("empty.title")}
      </h2>
      <p className="mb-[22px] max-w-[300px] text-[14.5px] leading-[1.55] text-muted-foreground [text-wrap:pretty]">
        {t("empty.body")}
      </p>
      <Link
        to="/search"
        search={{ q: "" }}
        className="inline-flex h-[52px] items-center gap-2 rounded-full bg-primary-cta px-[26px] text-base font-bold text-white shadow-[0_10px_30px_-12px_rgb(219_51_0/0.7)] active:bg-primary-cta-press"
      >
        <Search aria-hidden className="h-[18px] w-[18px]" />
        {t("empty.cta")}
      </Link>
    </div>
  );
}
