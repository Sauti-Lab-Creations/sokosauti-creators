import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useSuspenseQuery, queryOptions } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { AppShell } from "@/components/AppShell";
import { FeedPost } from "@/components/FeedPost";
import { CategoryChips } from "@/components/CategoryChips";
import { PostDetailSheet } from "@/components/PostDetailSheet";
import { useWhenDeleted } from "@/components/posts/postActions";
import { SearchBar } from "@/components/SearchBar";
import { CREATE_V2 } from "@/components/create/flags";
import { showSnack } from "@/components/create/snackStore";
import { t } from "@/components/posts/copy";
import { HomeTopSlot } from "@/components/upload/HomeTopSlot";
import { getPostById, listPosts } from "@/lib/posts.functions";
import { spreadCreators } from "@/lib/feed-rank";
import { getAnonViewerKey } from "@/lib/anonViewerKey";
import { noteImpression, noteTop, rollVisit, tastePayload } from "@/lib/feed-taste";
import { usePersonalFeed } from "@/hooks/use-personal-feed";
import { useSession } from "@/hooks/use-session";
import { takeAfterSignIn } from "@/lib/afterSignIn";

type HomePost = Awaited<ReturnType<typeof listPosts>>[number];

export const postsQuery = queryOptions({
  queryKey: ["posts", "home"],
  queryFn: async (): Promise<{ posts: HomePost[]; unavailable: boolean }> => {
    try {
      // In the browser this carries the viewer's For You profile; on the
      // server it's undefined and the feed is ranked for everyone.
      const posts = await listPosts({ data: { scope: "home", taste: tastePayload(getAnonViewerKey()) } });
      return { posts, unavailable: false };
    } catch (error) {
      console.error("listPosts failed", error);
      return { posts: [], unavailable: true };
    }
  },
  retry: false,
  // Ranked afresh on every visit (see the loader) and every 5 minutes on the
  // page (keeping the visit's rotation). usePersonalFeed only reorders what
  // the viewer hasn't scrolled to yet, so this never jumps.
  staleTime: 30_000,
  refetchInterval: 300_000,
});

/** `?p={id}`: a shared post (Copy link, SokoSauti's "View post"), opened over the feed. */
const HomeSearchSchema = z.object({ p: z.string().uuid().optional().catch(undefined) });

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "SokoSauti Creators Hub — Where African Creators Publish" },
      { name: "description", content: "A social app where African creators publish photos, reels and videos. Brand collaborations come from the SokoSauti business platform at sokosauti.com." },
      { property: "og:title", content: "SokoSauti Creators Hub — Where African Creators Publish" },
      { property: "og:description", content: "A social app where African creators publish photos, reels and videos. Brand collaborations come from the SokoSauti business platform at sokosauti.com." },
      { property: "og:url", content: "https://creators.sokosauti.com/" },
      { property: "og:type", content: "website" },
      { name: "twitter:title", content: "SokoSauti Creators Hub" },
      { name: "twitter:description", content: "A social app where African creators publish photos, reels and videos. Brand collaborations come from the SokoSauti business platform." },
    ],
    links: [
      { rel: "canonical", href: "https://creators.sokosauti.com/" },
    ],
    scripts: [
      {
        type: "application/ld+json",
        children: JSON.stringify({
          "@context": "https://schema.org",
          "@type": "WebSite",
          name: "SokoSauti Creators Hub",
          url: "https://creators.sokosauti.com/",
          potentialAction: {
            "@type": "SearchAction",
            target: "https://creators.sokosauti.com/?q={search_term_string}",
            "query-input": "required name=search_term_string",
          },
        }),
      },
      {
        type: "application/ld+json",
        children: JSON.stringify({
          "@context": "https://schema.org",
          "@type": "CollectionPage",
          name: "SokoSauti Creators Hub Feed",
          url: "https://creators.sokosauti.com/",
          description: "Curated photos, reels and videos from verified African creators.",
        }),
      },
    ],
  }),
  validateSearch: (s) => HomeSearchSchema.parse(s),
  loader: {
    // Opening Home is a new feed load with its own rotation. Wait for its
    // ranking, even when returning to Home, so the feed opens on it rather
    // than on the last visit's cached one.
    staleReloadMode: "blocking",
    handler: ({ context }) => {
      rollVisit();
      return context.queryClient.fetchQuery({ ...postsQuery, staleTime: 0 });
    },
  },
  component: HomePage,
  errorComponent: () => (
    <div className="flex min-h-[60vh] flex-col items-center justify-center px-6 text-center">
      <h1 className="font-display text-xl font-bold text-foreground">Undergoing System Maintenance</h1>
      <p className="mt-2 text-sm text-muted-foreground">We will be back soon. Thank you for your patience.</p>
    </div>
  ),
  notFoundComponent: () => <div className="p-6">Not found</div>,
});

function HomePage() {
  // A Google sign-in comes back here: go on to the page that asked for it (src/lib/afterSignIn.ts).
  const { user } = useSession();
  useEffect(() => {
    if (!user) return;
    const to = takeAfterSignIn();
    if (to) window.location.assign(to);
  }, [user]);
  const [category, setCategory] = useState<string>("All");
  const [reloads, setReloads] = useState(0);
  // The post JustPosted shows at the top (spec S16-a): the ranked list leaves it out while it is
  // there, without touching the ["posts", "home"] cache.
  const [justPostedId, setJustPostedId] = useState<string | null>(null);
  // After a full page load the server's ranking is what's on screen: start
  // from it (so the feed lands on that card) and re-rank for this viewer
  // right away.
  const { data, refetch } = useSuspenseQuery({
    ...postsQuery,
    initialData: Route.useLoaderData(),
    initialDataUpdatedAt: 0,
  });
  const posts = data.posts;

  // A category view is a slice of the ranked feed; spread it again so one
  // creator doesn't stack up there either.
  const filtered = useMemo(
    () =>
      category === "All" ? posts : spreadCreators(posts.filter((p) => p.category === category)),
    [category, posts],
  );
  // One card per row in rank order, so the top of the ranking is what the
  // viewer sees first and every post gets the full screen width.
  const { items: feed, markReached } = usePersonalFeed(filtered, {
    lookahead: 1,
    resetKey: `${category}:${reloads}`,
    holdUntilInteraction: true,
    spread: true,
  });

  // Remember the card this load opened on once it has held the top for a
  // moment, so the next load leads with something else.
  const opening = category === "All" ? feed[0] : undefined;
  useEffect(() => {
    if (!opening) return;
    const timer = setTimeout(() => noteTop(opening), 1000);
    return () => clearTimeout(timer);
  }, [opening]);

  // Tapping Home while on Home starts a new feed load: back to the top,
  // a fresh rotation, and the new ranking replaces the feed.
  const reload = useCallback(async () => {
    window.scrollTo({ top: 0, behavior: "smooth" });
    rollVisit();
    await refetch();
    setReloads((n) => n + 1);
  }, [refetch]);

  const { p: sharedId } = Route.useSearch();
  const shared = sharedId ? <SharedPost id={sharedId} /> : null;

  if (data.unavailable) {
    return (
      <AppShell onHomeReselect={reload}>
        {shared}
        <div className="flex min-h-[60vh] flex-col items-center justify-center px-6 text-center">
          <h1 className="font-display text-xl font-bold text-foreground">Undergoing System Maintenance</h1>
          <p className="mt-2 text-sm text-muted-foreground">We will be back soon. Thank you for your patience.</p>
        </div>
      </AppShell>
    );
  }

  return (
    <AppShell onHomeReselect={reload}>
      {shared}
      <div className="space-y-4 pt-1">
        <h1 className="sr-only">SokoSauti Creators Hub — discover Africa&#39;s most creative voices</h1>
        <SearchBar />
        <CategoryChips active={category} onChange={setCategory} />
        {CREATE_V2 && <HomeTopSlot category={category} onShownPost={setJustPostedId} />}

        <h2 className="sr-only">Featured creator feed</h2>
        {feed.length === 0 && !justPostedId ? (
          <div className="rounded-2xl bg-surface p-8 text-center">
            <p className="text-sm font-semibold">No posts yet</p>
            <p className="mt-1 text-xs text-muted-foreground">Be the first creator to publish. Tap the + button.</p>
          </div>
        ) : (
          // Full-bleed: cancel the shell's side padding so media runs edge to edge.
          <div className="-mx-5 flex flex-col divide-y divide-border/60 pt-1">
            {feed.map((post, i) =>
              // Its rank index stays the feed's own, so the frontier is unchanged.
              post.id === justPostedId ? null : (
                <FeedSlot key={post.id} postId={post.id} index={i} onReach={markReached}>
                  <FeedPost post={post} />
                </FeedSlot>
              ),
            )}
          </div>
        )}


      </div>
    </AppShell>
  );
}

/**
 * A shared post (`/?p={id}`, create-v3 1.5): it opens in the post sheet over the feed, and closing
 * it leaves Home without the `p` (replacing the entry, so Back doesn't open it again). A post that
 * is gone says so in the snackbar.
 */
function SharedPost({ id }: { id: string }) {
  const navigate = useNavigate();
  const postFn = useServerFn(getPostById);
  const { data, isSuccess, isError } = useQuery({
    queryKey: ["posts", "shared", id],
    queryFn: () => postFn({ data: { id } }),
    retry: 1,
  });
  const close = useCallback(() => {
    void navigate({ to: "/", search: {}, replace: true });
  }, [navigate]);
  // The creator deleted it from this sheet: the delete's own snackbar stays.
  const deleted = useRef(false);
  useWhenDeleted(id, () => {
    deleted.current = true;
  });
  const gone = (isSuccess && !data) || isError;
  useEffect(() => {
    if (!gone || deleted.current) return;
    showSnack(t("home.postGone"));
    close();
  }, [gone, close]);
  return data ? <PostDetailSheet post={data} onClose={close} /> : null;
}

/**
 * Reports feed progress: `onReach` fires once the slot is within a screen of
 * the viewport (so the feed stops reordering it), and an impression is
 * recorded after it has been at least half visible for a second.
 */
function FeedSlot({
  postId,
  index,
  onReach,
  children,
}: {
  postId: string;
  index: number;
  onReach: (index: number) => void;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const indexRef = useRef(index);
  indexRef.current = index;

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const near = new IntersectionObserver(
      ([e]) => {
        if (e.isIntersecting) onReach(indexRef.current);
      },
      { rootMargin: "900px 0px" },
    );
    let timer: ReturnType<typeof setTimeout> | undefined;
    const seen = new IntersectionObserver(
      ([e]) => {
        clearTimeout(timer);
        if (e.isIntersecting && e.intersectionRatio >= 0.5) timer = setTimeout(() => noteImpression(postId), 1000);
      },
      { threshold: [0, 0.5] },
    );
    near.observe(el);
    seen.observe(el);
    return () => {
      clearTimeout(timer);
      near.disconnect();
      seen.disconnect();
    };
  }, [postId, onReach]);

  return <div ref={ref}>{children}</div>;
}
