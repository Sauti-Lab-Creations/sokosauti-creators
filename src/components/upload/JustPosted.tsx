// JustPosted (spec S16-a): the post that just went live, at the top of home under the filter chips,
// shown as the real feed card with a primary ring that eases out over 1.2 s. It starts as a local
// copy built from the job (the phone's own media, the creator from their profile) and switches to
// the server's copy (getPostById) as soon as that loads; the local media is let go 5 s later. A
// video, which home doesn't list, gets a compact row linking to Videos instead. It leaves once it
// has scrolled above the top, 15 minutes after posting, or when the tab's session ends
// (sessionStorage). The rate nudge follows it.
import { useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { EYEBROW, FOCUS, SKELETON } from "@/components/collab/ui";
import { FEED_FRAMES } from "@/components/create/flags";
import type { PostKind } from "@/components/create/types";
import { FeedPost } from "@/components/FeedPost";
import { useSession } from "@/hooks/use-session";
import { JUST_POSTED_MAX_AGE_MS, readJustPosted } from "@/lib/create/persist";
import { getPostById, myProfile } from "@/lib/posts.functions";
import { uploadActions } from "@/lib/upload/manager";
import type { Job } from "@/lib/upload/uploadMachine";
import { cn } from "@/lib/utils";
import { t } from "./copy";
import { useEntered, useLowTier } from "./hooks";
import { Thumb } from "./parts";
import { RateNudge } from "./RateNudge";
import {
  CROSSFADE_MS,
  LOW_FADE_MS,
  RELEASE_LOCAL_MS,
  creatorOf,
  glowTransition,
  localPost,
  localRatio,
} from "./uploadUi";

export type JustPostedProps = {
  /** The post that just went live (sessionStorage `sokosauti.create.justPosted`). */
  postId: string;
  /** Its job while the local media is still held, for the instant local card; else null. */
  job: Job | null;
  /** It scrolled above the top, timed out (15 minutes), or was replaced: the slot empties. */
  onGone(): void;
};

export function JustPosted({ postId, job, onGone }: JustPostedProps) {
  const navigate = useNavigate();
  const { user } = useSession();
  const profileFn = useServerFn(myProfile);
  const postFn = useServerFn(getPostById);
  const lowTier = useLowTier();
  const entered = useEntered();
  const titleId = useId();
  const ref = useRef<HTMLElement>(null);
  const gone = useRef(onGone);
  useEffect(() => {
    gone.current = onGone;
  });

  const record = useMemo(() => {
    const saved = readJustPosted();
    return saved?.id === postId ? saved : null;
  }, [postId]);

  const { data: prof } = useQuery({
    queryKey: ["my-profile", user?.id],
    queryFn: () => profileFn(),
    enabled: !!user,
  });
  const server = useQuery({
    queryKey: ["posts", "just", postId],
    queryFn: () => postFn({ data: { id: postId } }),
    retry: 2,
  });
  const profile = prof?.profile as
    | { id?: string; handle?: string; display_name?: string; avatar_url?: string | null }
    | undefined;
  const isPremium = !!(prof?.profile as { is_premium?: boolean } | undefined)?.is_premium;
  const local = useMemo(() => {
    const creator = creatorOf(profile);
    return job && creator ? localPost(job, creator) : null;
  }, [job, profile]);
  const post = server.data ?? local;
  // The card's shape from the prepared files, so it doesn't jump when the server's copy loads.
  const ratio = localRatio(job) ?? undefined;
  // A Video's row thumbnail at the clip's shape, 9:16 to 16:9.
  const videoThumbRatio = Math.min(16 / 9, Math.max(9 / 16, ratio ?? 16 / 9));
  const kind: PostKind | null =
    job?.kind ??
    (server.data && server.data.type !== "Write" ? server.data.type : null) ??
    record?.kind ??
    null;

  // The server's copy is on screen: the phone's own media goes 5 s later (a post still waiting
  // on its brand keeps it for the posting row).
  const jobId = job?.id ?? null;
  const releasable = !!server.data && job?.status === "live";
  useEffect(() => {
    if (!releasable || !jobId) return;
    const timer = setTimeout(() => uploadActions.releaseUrls(jobId), RELEASE_LOCAL_MS);
    return () => clearTimeout(timer);
  }, [releasable, jobId]);

  // The post was deleted (or never reached the server): nothing to show.
  const missing = server.isSuccess && server.data === null;
  useEffect(() => {
    if (missing) gone.current();
  }, [missing]);

  // 15 minutes after posting it goes by itself.
  const at = record?.at ?? null;
  useEffect(() => {
    const left = at === null ? JUST_POSTED_MAX_AGE_MS : at + JUST_POSTED_MAX_AGE_MS - Date.now();
    const timer = setTimeout(() => gone.current(), Math.max(0, left));
    return () => clearTimeout(timer);
  }, [at]);

  // Once seen, it goes when it has scrolled above the top of the screen.
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    let seen = false;
    const io = new IntersectionObserver(([e]) => {
      if (e.isIntersecting) seen = true;
      else if (seen && e.boundingClientRect.bottom <= (e.rootBounds?.top ?? 0)) gone.current();
    });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const fade = lowTier ? LOW_FADE_MS : CROSSFADE_MS;
  return (
    <section
      ref={ref}
      aria-labelledby={titleId}
      className="space-y-3"
      style={{
        opacity: entered ? 1 : 0,
        transform: entered || lowTier ? "none" : "translateY(8px)",
        transition: lowTier
          ? `opacity ${fade}ms linear`
          : `opacity ${fade}ms linear, transform ${fade}ms cubic-bezier(0.2, 0, 0, 1)`,
      }}
    >
      <div className="flex h-6 items-center gap-2">
        <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-primary" />
        <h2 id={titleId} className={EYEBROW}>
          {t("just.eyebrow")}
        </h2>
      </div>
      {kind === "Video" ? (
        <div className="flex h-[72px] items-center gap-3 rounded-xl bg-surface pl-3 pr-1.5 ring-1 ring-inset ring-hairline">
          {FEED_FRAMES ? (
            <span className="h-12 shrink-0" style={{ aspectRatio: `${videoThumbRatio}` }}>
              <Thumb
                url={job?.local?.cover ?? job?.thumbUrl ?? server.data?.cover_url ?? null}
                kind="Video"
                className="h-full w-full rounded-sm"
              />
            </span>
          ) : (
            <Thumb
              url={job?.thumbUrl ?? server.data?.cover_url ?? null}
              kind="Video"
              className="h-9 w-16 rounded-sm"
            />
          )}
          <p className="min-w-0 flex-1 truncate text-[15px] font-semibold leading-5">
            {t("just.video")}
          </p>
          <button
            type="button"
            onClick={() => void navigate({ to: "/videos", search: { p: postId } })}
            className={cn(
              "inline-flex min-h-11 shrink-0 items-center rounded-full px-3 text-[15px] font-semibold text-primary",
              FOCUS,
            )}
          >
            {t("just.view")}
          </button>
        </div>
      ) : post ? (
        <div className="relative overflow-hidden rounded-3xl bg-background ring-1 ring-inset ring-hairline">
          <FeedPost post={post} initialRatio={FEED_FRAMES ? ratio : undefined} />
          <span
            aria-hidden
            className="pointer-events-none absolute inset-0 rounded-[inherit] ring-2 ring-inset ring-primary/60"
            style={{ opacity: entered ? 0 : 1, transition: glowTransition(lowTier) }}
          />
        </div>
      ) : (
        <div className={cn(SKELETON, "aspect-[4/5] w-full rounded-3xl")} />
      )}
      {kind && <RateNudge kind={kind} isPremium={isPremium} />}
    </section>
  );
}
