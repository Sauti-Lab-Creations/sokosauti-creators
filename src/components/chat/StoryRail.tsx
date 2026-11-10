import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Eye, Plus, RotateCcw, Trash2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useSession } from "@/hooks/use-session";
import { createStory } from "@/lib/chat.functions";
import { agoWords } from "@/lib/chat/chatTime";
import { firstName } from "@/lib/chat/chatFilters";
import { latestStory, newCount, openAt, type StoryPos } from "@/lib/chat/storyOrder";
import type { StoryGroup } from "@/lib/chat/types";
import { validateUploadedMedia } from "@/lib/mediaValidation.functions";
import { myProfile } from "@/lib/posts.functions";
import { BottomSheet, SheetAction } from "./BottomSheet";
import { StoryComposer } from "./StoryComposer";
import { StoryViewer } from "./StoryViewer";
import { storyCount, t } from "./copy";
import {
  checkStoryFile,
  discardShare,
  onAddStoryRequest,
  retryShare,
  shareStory,
  useStoryShare,
  type ShareDeps,
  type StoryPick,
} from "./storyShare";
import { useLongPress } from "./useLongPress";
import { useStories } from "./useStories";
import { uploadType } from "@/lib/media/uploadType";

type Picked = StoryPick & { file: File; previewUrl: string };

/**
 * The stories tray (creators-social SPEC §6). Your own slot first, always, and never a second tile
 * of yours: your latest story with the + to add another, "Add story" when you have none, "Sharing…"
 * while one uploads, "Not shared" when it failed. Then one 76 × 104 tile per person showing their
 * latest story: people with anything new first (orange ring, a strip with a bar per story), then
 * people you have fully seen. A tile opens that person's stories at their first unseen one, oldest
 * first. Pass `onOpen` to open the viewer from the page (the Chat rows' rings share it); without it
 * the tray opens its own.
 */
export function StoryRail({ onOpen }: { onOpen?: (pos: StoryPos) => void }) {
  const { user } = useSession();
  const qc = useQueryClient();
  const stories = useStories();
  const share = useStoryShare(user?.id);
  const createFn = useServerFn(createStory);
  const validateFn = useServerFn(validateUploadedMedia);
  const profileFn = useServerFn(myProfile);
  // Your picture for the Add story tile (the Chat header asks the same query).
  const { data: prof } = useQuery({
    queryKey: ["my-profile", user?.id],
    queryFn: () => profileFn(),
    enabled: !!user,
  });
  const inputRef = useRef<HTMLInputElement>(null);
  const [picked, setPicked] = useState<Picked | null>(null);
  const [fileError, setFileError] = useState<"file.type" | "file.size" | null>(null);
  const [sheet, setSheet] = useState<"own" | "failed" | null>(null);
  const [viewing, setViewing] = useState<StoryPos | null>(null);
  const [said, setSaid] = useState("");

  const pick = () => {
    if (share.phase === "sharing") return;
    setFileError(null);
    inputRef.current?.click();
  };

  // Every "Add to your story" elsewhere (the viewer's Add) comes here.
  const pickRef = useRef(pick);
  pickRef.current = pick;
  useEffect(() => onAddStoryRequest(() => pickRef.current()), []);

  // Polite words for what the slot is doing (no toasts for stories).
  useEffect(() => {
    if (share.phase === "sharing") setSaid(t("own.sharingSaid"));
    if (share.phase === "added") setSaid(t("own.addedSaid"));
    if (share.phase === "failed") setSaid(t("own.failedSheet"));
  }, [share.phase]);

  const deps = (): ShareDeps | null =>
    user
      ? {
          userId: user.id,
          upload: async (path, file) => {
            const { error } = await supabase.storage
              .from("creator-media")
              .upload(path, file, { contentType: uploadType(file) });
            if (error) throw error;
          },
          publicUrl: (path) =>
            supabase.storage.from("creator-media").getPublicUrl(path).data.publicUrl,
          validate: (path) => validateFn({ data: { path } }),
          create: (input) => createFn({ data: input }),
          done: () => void qc.invalidateQueries({ queryKey: ["stories"] }),
          // Another account (or none) on this tab ends the share and forgets its file.
          watchSession: (onChange) => {
            const { data } = supabase.auth.onAuthStateChange((_event, session) =>
              onChange(session?.user.id ?? null),
            );
            return () => data.subscription.unsubscribe();
          },
        }
      : null;

  const onFile = (file: File | undefined) => {
    if (inputRef.current) inputRef.current.value = "";
    if (!file) return;
    const check = checkStoryFile(file);
    if ("error" in check) return setFileError(check.error);
    setPicked({ ...check, file, previewUrl: URL.createObjectURL(file) });
  };

  const open = (group: StoryGroup) => {
    const pos = openAt(group, user?.id);
    if (onOpen) onOpen(pos);
    else setViewing(pos);
  };

  const { own, others } = stories;
  const loading = stories.isLoading && !!user;

  return (
    <section aria-label={t("tray.label")} className="-mx-5">
      <ul
        aria-busy={loading || undefined}
        className="flex scroll-px-5 gap-3.5 overflow-x-auto px-5 pb-1 pt-2.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        <OwnSlot
          userId={user?.id}
          own={own}
          me={prof?.profile ?? null}
          onOpen={() => own && open(own)}
          onPick={pick}
          onSheet={(which) => setSheet(which)}
        />
        {loading
          ? [0, 1, 2, 3].map((i) => (
              <li key={i} aria-hidden className="shrink-0">
                <span className="chat-shimmer block h-[104px] w-[76px] rounded-[18px]" />
              </li>
            ))
          : others.map((g) => <PersonTile key={g.user.id} group={g} onOpen={() => open(g)} />)}
        {!loading && others.length === 0 && (
          <li className="w-[200px] shrink-0 self-center pb-[22px] text-[13.5px] leading-[1.45] text-muted-foreground">
            {t("tray.hint")}
          </li>
        )}
      </ul>
      {fileError && (
        <p role="alert" className="px-5 pt-1 text-[13px] text-destructive-strong">
          {fileError === "file.size" ? t("file.size") : t("file.type")}
        </p>
      )}
      <p aria-live="polite" className="sr-only">
        {said}
      </p>

      <input
        ref={inputRef}
        type="file"
        accept="image/*,video/*"
        className="hidden"
        tabIndex={-1}
        aria-hidden
        onChange={(e) => onFile(e.target.files?.[0])}
      />

      {picked && (
        <StoryComposer
          previewUrl={picked.previewUrl}
          mediaType={picked.mediaType}
          ext={picked.ext}
          live={own?.stories ?? []}
          onDiscard={() => {
            URL.revokeObjectURL(picked.previewUrl);
            setPicked(null);
          }}
          onShare={(caption) => {
            const d = deps();
            setPicked(null);
            if (d) void shareStory(picked, caption, d);
          }}
        />
      )}

      {sheet === "own" && own && (
        <BottomSheet label={t("own.label")} onClose={() => setSheet(null)}>
          <SheetAction
            icon={<Eye className="h-5 w-5" />}
            onClick={() => {
              setSheet(null);
              open(own);
            }}
          >
            {t("own.view")}
          </SheetAction>
          <SheetAction
            icon={<Plus className="h-5 w-5" />}
            onClick={() => {
              setSheet(null);
              pick();
            }}
          >
            {t("own.addFirst")}
          </SheetAction>
        </BottomSheet>
      )}
      {sheet === "failed" && share.phase === "failed" && (
        <BottomSheet label={t("own.failedSheet")} onClose={() => setSheet(null)}>
          <h2 className="mb-2 font-display text-[19px] font-bold tracking-[-0.02em]">
            {t("own.failedSheet")}
          </h2>
          <SheetAction
            icon={<RotateCcw className="h-5 w-5" />}
            onClick={() => {
              setSheet(null);
              const d = deps();
              if (d) void retryShare(d);
            }}
          >
            {t("own.retry")}
          </SheetAction>
          <SheetAction
            danger
            icon={<Trash2 className="h-5 w-5" />}
            onClick={() => {
              setSheet(null);
              discardShare();
            }}
          >
            {t("own.discard")}
          </SheetAction>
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
    </section>
  );
}

const TILE =
  "relative block h-[104px] w-[76px] overflow-hidden rounded-[18px] bg-surface transition-transform duration-100 ease-standard active:scale-[0.97] motion-reduce:transition-none";
const RING_UNSEEN = "shadow-[0_0_0_2px_var(--background),0_0_0_4.5px_var(--primary)]";
const RING_SEEN = "shadow-[0_0_0_2px_var(--background),0_0_0_3px_rgb(255_255_255/0.2)]";
const LABEL = "mt-[9px] block truncate text-center text-xs";

/** Your slot: your story, Add story, Sharing… or Not shared. */
function OwnSlot({
  userId,
  own,
  me,
  onOpen,
  onPick,
  onSheet,
}: {
  userId: string | undefined;
  own: StoryGroup | null;
  me: { avatar_url?: string | null; display_name?: string | null; handle?: string | null } | null;
  onOpen: () => void;
  onPick: () => void;
  onSheet: (which: "own" | "failed") => void;
}) {
  const share = useStoryShare(userId);
  const press = useLongPress(() => own && share.phase !== "sharing" && onSheet("own"));
  const photo = own?.user.avatar_url ?? me?.avatar_url ?? null;
  const name = own?.user.display_name || me?.display_name || me?.handle || "";

  if (share.phase === "sharing" || share.phase === "failed") {
    const sharing = share.phase === "sharing";
    const pct = Math.round(share.progress);
    return (
      <li className="relative w-[76px] shrink-0">
        <button
          type="button"
          onClick={sharing ? undefined : () => onSheet("failed")}
          aria-label={sharing ? t("own.sharingA11y", { n: pct }) : t("own.failedA11y")}
          aria-disabled={sharing || undefined}
          className={`${TILE} ${
            sharing
              ? RING_SEEN
              : "shadow-[0_0_0_2px_var(--background),0_0_0_4px_var(--destructive-strong)]"
          }`}
        >
          <span className={sharing ? "opacity-50" : "opacity-[0.55]"}>
            {share.previewUrl && (
              <TileMedia url={share.previewUrl} video={share.mediaType === "video"} />
            )}
          </span>
          <TileTop />
          <Strip bars={[...(own?.stories ?? []).map(() => true), false]} faintLast />
          <TileAvatar photo={photo} name={name} />
          {sharing && <ProgressRing pct={pct} />}
        </button>
        <span
          aria-hidden
          className={`${LABEL} font-semibold ${sharing ? "text-primary" : "text-destructive-strong"}`}
        >
          {sharing ? t("own.sharing") : t("own.failed")}
        </span>
        {!sharing && (
          <span
            aria-hidden
            className="pointer-events-none absolute -right-[13px] top-[73px] grid h-11 w-11 place-items-center"
          >
            <span className="grid h-[26px] w-[26px] place-items-center rounded-full bg-destructive-strong text-[15px] font-extrabold text-background shadow-[0_0_0_3px_var(--background)]">
              !
            </span>
          </span>
        )}
      </li>
    );
  }

  if (!own) {
    return (
      <li className="relative w-[76px] shrink-0">
        <button
          type="button"
          onClick={onPick}
          aria-label={t("own.empty")}
          className={`${TILE} bg-[radial-gradient(120%_80%_at_50%_0%,rgb(255_117_39/0.18),transparent_62%),var(--surface)] shadow-[0_0_0_2px_var(--background),0_0_0_3px_rgb(255_255_255/0.14)]`}
        >
          <span className="absolute left-1/2 top-[26px] -ml-6">
            <TileAvatar photo={photo} name={name} size={48} />
          </span>
        </button>
        <span aria-hidden className={`${LABEL} font-semibold text-foreground`}>
          {t("own.empty")}
        </span>
        <AddBadge label={t("own.addFirst")} onClick={onPick} tabIndex={-1} />
      </li>
    );
  }

  const latest = latestStory(own)!;
  return (
    <li className="relative w-[76px] shrink-0">
      <button
        type="button"
        {...press}
        onClick={onOpen}
        aria-label={t("own.a11y", {
          count: storyCount(own.stories.length),
          ago: agoWords(latest.created_at),
        })}
        className={`${TILE} ${RING_SEEN} select-none [-webkit-touch-callout:none]`}
      >
        <TileMedia url={latest.media_url} video={latest.media_type === "video"} />
        <TileTop />
        {own.stories.length > 1 && <Strip bars={own.stories.map(() => true)} />}
        <TileAvatar photo={photo} name={name} />
      </button>
      <span aria-hidden className={`${LABEL} font-semibold text-foreground`}>
        {share.phase === "added" ? t("own.added") : t("own.label")}
      </span>
      <AddBadge label={t("own.add")} onClick={onPick} />
    </li>
  );
}

/** Someone else's tile: their latest story, the strip, their avatar, the ring, a video badge. */
function PersonTile({ group, onOpen }: { group: StoryGroup; onOpen: () => void }) {
  const latest = latestStory(group)!;
  const fresh = newCount(group);
  const name = group.user.display_name || group.user.handle;
  const video = latest.media_type === "video";
  const label =
    (fresh
      ? t("tile.a11y", { name, count: storyCount(group.stories.length), k: fresh })
      : t("tile.seen", { name, count: storyCount(group.stories.length) })) +
    (video ? t("tile.video") : "");
  return (
    <li className="relative w-[76px] shrink-0">
      <button
        type="button"
        onClick={onOpen}
        aria-label={label}
        className={`${TILE} ${fresh ? RING_UNSEEN : RING_SEEN}`}
      >
        <TileMedia url={latest.media_url} video={video} />
        <TileTop />
        {group.stories.length > 1 && <Strip bars={group.stories.map((s) => !s.seen)} />}
        <TileAvatar photo={group.user.avatar_url} name={name} />
        {video && (
          <span className="absolute bottom-[5px] right-[5px] grid h-[22px] w-[22px] place-items-center rounded-full bg-black/60">
            <svg viewBox="0 0 10 10" aria-hidden className="ml-px h-2.5 w-2.5">
              <path d="M2 1.2 8.6 5 2 8.8Z" fill="#fff" />
            </svg>
          </span>
        )}
      </button>
      <span
        aria-hidden
        className={`${LABEL} ${fresh ? "font-semibold text-foreground" : "font-medium text-muted-foreground"}`}
      >
        {firstName(name)}
      </span>
    </li>
  );
}

/**
 * A tile's picture: the person's latest story (a video's first frame, never playing in the tray).
 * One of the guard's two tray covers (tests/media/noCropGuard.test.ts): the viewer shows it whole.
 */
function TileMedia({ url, video }: { url: string; video: boolean }) {
  return (
    <span aria-hidden className="absolute inset-0">
      {video ? (
        <video
          src={`${url}#t=0.1`}
          muted
          playsInline
          preload="metadata"
          className="h-full w-full object-cover"
        />
      ) : (
        <img
          src={url}
          alt=""
          loading="lazy"
          decoding="async"
          className="h-full w-full object-cover"
        />
      )}
    </span>
  );
}

function TileTop() {
  return (
    <span
      aria-hidden
      className="absolute inset-x-0 top-0 h-[46%] bg-[linear-gradient(rgb(0_0_0/0.5),rgb(0_0_0/0))]"
    />
  );
}

/** The segment strip: a bar per story, bright while new, faint once seen. */
function Strip({ bars, faintLast = false }: { bars: boolean[]; faintLast?: boolean }) {
  return (
    <span aria-hidden className="absolute inset-x-1.5 top-[5px] flex gap-0.5">
      {bars.map((bright, i) => (
        <i
          key={i}
          className={`h-[2.5px] flex-1 rounded-sm ${
            bright && !(faintLast && i === bars.length - 1) ? "bg-white/95" : "bg-white/40"
          }`}
        />
      ))}
    </span>
  );
}

function TileAvatar({
  photo,
  name,
  size = 24,
}: {
  photo: string | null | undefined;
  name: string;
  size?: 24 | 48;
}) {
  const place =
    size === 24 ? "absolute left-1.5 top-3 shadow-[0_0_0_2px_rgb(11_9_7/0.9)]" : "block";
  const box = size === 24 ? "h-6 w-6" : "h-12 w-12";
  return photo ? (
    <img
      src={photo}
      alt=""
      data-avatar=""
      className={`${place} ${box} rounded-full object-cover`}
    />
  ) : (
    <span
      aria-hidden
      className={`${place} ${box} grid place-items-center rounded-full bg-gradient-primary font-display font-bold text-primary-foreground ${
        size === 24 ? "text-[11px]" : "text-lg"
      }`}
    >
      {(name.trim()[0] ?? "?").toUpperCase()}
    </span>
  );
}

/** The + in its own 44 px button at the tile's lower right: #DB3300, white +, a 3 px page ring. */
function AddBadge({
  label,
  onClick,
  tabIndex,
}: {
  label: string;
  onClick: () => void;
  tabIndex?: number;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      tabIndex={tabIndex}
      className="absolute -right-[13px] top-[73px] z-[2] grid h-11 w-11 place-items-center"
    >
      <span className="grid h-[26px] w-[26px] place-items-center rounded-full bg-primary-cta text-white shadow-[0_0_0_3px_var(--background)]">
        <Plus className="h-[15px] w-[15px]" strokeWidth={2.8} />
      </span>
    </button>
  );
}

/** The share's progress, drawn round the tile (`pathLength` 100, dash = the percent). */
function ProgressRing({ pct }: { pct: number }) {
  return (
    <svg aria-hidden viewBox="0 0 76 104" className="absolute inset-0 h-[104px] w-[76px]">
      <rect
        x="1.5"
        y="1.5"
        width="73"
        height="101"
        rx="16.5"
        fill="none"
        stroke="rgb(255 255 255 / 0.16)"
        strokeWidth="3"
      />
      <rect
        x="1.5"
        y="1.5"
        width="73"
        height="101"
        rx="16.5"
        fill="none"
        stroke="var(--primary)"
        strokeWidth="3"
        strokeLinecap="round"
        pathLength={100}
        strokeDasharray={`${pct} 100`}
        className="transition-[stroke-dasharray] duration-300 motion-reduce:transition-none"
      />
    </svg>
  );
}
