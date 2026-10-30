import { useEffect, useState } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  UserPlus,
  UserMinus,
  ArrowLeft,
  Loader2,
  X,
  MessageCircle,
  Grid3X3,
  Flag,
} from "lucide-react";
import { VerifiedBadge } from "@/components/VerifiedBadge";
import { AvailabilityBadge } from "@/components/AvailabilityBadge";
import { KiteShareIcon } from "@/components/KiteShareIcon";
import { ReportSheet } from "@/components/report/ReportSheet";
import { toast } from "sonner";
import { AppShell } from "@/components/AppShell";
import { useSession } from "@/hooks/use-session";
import { formatCount } from "@/lib/creator-data";
import {
  getCreatorByHandle,
  getCreatorPreview,
  toggleFollow,
  myFollowState,
  listFollowers,
} from "@/lib/creator-profile.functions";
import { getMessagingRule, startDirectConversation } from "@/lib/chat.functions";
import { getPostById, type FeedPost } from "@/lib/posts.functions";
import { PostDetailSheet } from "@/components/PostDetailSheet";
import { BrandWorkChips, TilePaidChip } from "@/components/PaidLabel";
import { labelOf, type PaidLabel } from "@/lib/paidLabel";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/c/$handle")({
  head: ({ params }) => ({
    meta: [
      { title: `@${params.handle} · SokoSauti Creators` },
      { name: "description", content: `Discover @${params.handle}'s work on SokoSauti Creators Hub.` },
      { property: "og:title", content: `@${params.handle} · SokoSauti Creators` },
      { property: "og:description", content: `Discover @${params.handle}'s work on SokoSauti Creators Hub.` },
      { property: "og:url", content: `https://creators.sokosauti.com/c/${params.handle}` },
      { property: "og:type", content: "profile" },
      { name: "twitter:card", content: "summary" },
    ],
    links: [{ rel: "canonical", href: `https://creators.sokosauti.com/c/${params.handle}` }],
    scripts: [
      {
        type: "application/ld+json",
        children: JSON.stringify({
          "@context": "https://schema.org",
          "@type": "ProfilePage",
          url: `https://creators.sokosauti.com/c/${params.handle}`,
          mainEntity: {
            "@type": "Person",
            alternateName: `@${params.handle}`,
            identifier: params.handle,
            url: `https://creators.sokosauti.com/c/${params.handle}`,
          },
        }),
      },
    ],
  }),
  component: CreatorProfilePage,
  errorComponent: () => (
    <div className="p-6 text-sm text-muted-foreground">Couldn&#39;t load profile. Please try again.</div>
  ),
  notFoundComponent: () => <div className="p-6">Creator not found</div>,
});

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 flex-1 text-center">
      <p className="font-display text-lg font-bold leading-none">{value}</p>
      <p className="mt-1 text-[10px] uppercase tracking-wider text-muted-foreground">{label}</p>
    </div>
  );
}

type TilePost = {
  id: string;
  cover_url: string;
  title: string;
  paid?: PaidLabel;
  collab_brand: string | null;
};

function CreatorPostTile({ post }: { post: TilePost }) {
  const getFn = useServerFn(getPostById);
  const [openPost, setOpenPost] = useState<FeedPost | null>(null);
  const [opening, setOpening] = useState(false);
  const open = async () => {
    if (opening) return;
    setOpening(true);
    try {
      const p = await getFn({ data: { id: post.id } });
      if (p) setOpenPost(p);
      else toast.error("Post not found");
    } catch (e: any) {
      toast.error(e?.message ?? "Couldn't open post");
    } finally {
      setOpening(false);
    }
  };
  return (
    <>
      <button
        type="button"
        onClick={open}
        className="group relative aspect-square w-full overflow-hidden bg-surface active:scale-[0.98]"
      >
        <img src={post.cover_url} alt={post.title} className="h-full w-full object-cover" onContextMenu={(e) => e.preventDefault()} draggable={false} />
        <TilePaidChip label={labelOf(post)} />
        {opening && (
          <span className="absolute inset-0 grid place-items-center bg-background/60">
            <Loader2 className="h-4 w-4 animate-spin text-foreground" />
          </span>
        )}
      </button>
      {openPost && <PostDetailSheet post={openPost} onClose={() => setOpenPost(null)} />}
    </>
  );
}



function CreatorProfilePage() {
  const { handle } = Route.useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { user } = useSession();
  const previewFn = useServerFn(getCreatorPreview);
  const getFn = useServerFn(getCreatorByHandle);
  const followStateFn = useServerFn(myFollowState);
  const followFn = useServerFn(toggleFollow);
  const followersFn = useServerFn(listFollowers);
  const startChatFn = useServerFn(startDirectConversation);
  const ruleFn = useServerFn(getMessagingRule);
  const [followersOpen, setFollowersOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [filter, setFilter] = useState<"all" | "brand">("all");

  // Preview gives us identity (always allowed) so we can resolve the
  // creator id and decide whether to load full metrics.
  const { data: preview, isLoading: previewLoading } = useQuery({
    queryKey: ["creator-preview", handle],
    queryFn: () => previewFn({ data: { handle } }),
  });

  const isMe = !!user && !!preview && user.id === preview.id;

  const { data: followState } = useQuery({
    queryKey: ["follow-state", preview?.id, user?.id],
    queryFn: () => followStateFn({ data: { creator_id: preview!.id } }),
    enabled: !!user && !!preview?.id && !isMe,
  });

  const following = !!followState?.following;
  const canSeeFull = isMe || following;

  const { data: rule } = useQuery({
    queryKey: ["messaging-rule", preview?.id],
    queryFn: () => ruleFn({ data: { peer_id: preview!.id } }),
    enabled: !!preview?.id && !isMe,
  });
  const isBrand = !!rule?.is_brand;
  const canMessage = isBrand || following;

  // Full creator data only loads once viewer is allowed to see it.
  const { data: creator } = useQuery({
    queryKey: ["creator", handle, canSeeFull],
    queryFn: () => getFn({ data: { handle } }),
    enabled: !!preview && canSeeFull,
  });
  const brandWork = (creator?.posts_list ?? []).filter((p) => labelOf(p)?.kind === "booked");

  const followMut = useMutation({
    mutationFn: () => followFn({ data: { creator_id: preview!.id } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["follow-state", preview?.id, user?.id] });
      qc.invalidateQueries({ queryKey: ["creator", handle] });
    },
    onError: (e: any) => toast.error(e?.message ?? "Couldn't follow"),
  });

  const chatMut = useMutation({
    mutationFn: () => startChatFn({ data: { peer_id: preview!.id } }),
    onSuccess: ({ conversation_id }) =>
      navigate({ to: "/chat/$conversationId", params: { conversationId: conversation_id } }),
    onError: (e: any) => toast.error(e?.message ?? "Couldn't open chat"),
  });

  // Realtime: when follower/subscriber counts change for this creator, refresh.
  useEffect(() => {
    if (!preview?.id || !canSeeFull) return;
    const ch = supabase
      .channel(`creator-metrics:${preview.id}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "follows", filter: `following_id=eq.${preview.id}` },
        () => qc.invalidateQueries({ queryKey: ["creator", handle] }),
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "subscriptions", filter: `creator_id=eq.${preview.id}` },
        () => qc.invalidateQueries({ queryKey: ["creator", handle] }),
      )
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [preview?.id, canSeeFull, qc, handle]);

  if (previewLoading) {
    return (
      <AppShell title="Creator">
        <Loader2 className="mx-auto mt-12 h-6 w-6 animate-spin text-primary" />
      </AppShell>
    );
  }

  if (!preview) {
    return (
      <AppShell title="Creator">
        <div className="pt-10 text-center">
          <p className="text-sm font-semibold">No creator with handle @{handle}</p>
          <Link to="/" className="mt-3 inline-block text-xs text-primary underline">Back to feed</Link>
        </div>
      </AppShell>
    );
  }

  return (
    <AppShell showHeader={false}>
      <div className="-mx-5">
        <header className="sticky top-0 z-30 grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 bg-background/90 px-5 py-4 backdrop-blur-xl">
          <button onClick={() => navigate({ to: "/" })} aria-label="Back to feed" className="grid h-10 w-10 place-items-center rounded-full text-foreground active:bg-surface">
            <ArrowLeft className="h-5 w-5" />
          </button>
          <p className="truncate text-center font-display text-sm font-bold">@{preview.handle}</p>
          <div className="flex items-center">
            {!isMe && (
              <button
                type="button"
                onClick={() => setReportOpen(true)}
                aria-label="Report account"
                className="grid h-10 w-10 place-items-center rounded-full text-muted-foreground active:bg-surface"
              >
                <Flag className="h-5 w-5" />
              </button>
            )}
            <button
              type="button"
              onClick={async () => {
                const url = `https://creators.sokosauti.com/c/${preview.handle}`;
                try {
                  if (navigator.share) await navigator.share({ title: preview.display_name, url });
                  else {
                    await navigator.clipboard.writeText(url);
                    toast.success("Profile link copied");
                  }
                } catch {
                  /* sharing was cancelled */
                }
              }}
              aria-label="Share profile"
              className="grid h-10 w-10 place-items-center rounded-full text-foreground active:bg-surface"
            >
              <KiteShareIcon className="h-5 w-5" />
            </button>
          </div>
        </header>

        <section className="flex flex-col items-center px-5 pb-7 pt-3 text-center">
          <div className="relative rounded-full border-2 border-primary p-1">
            {preview.avatar_url ? (
              <img src={preview.avatar_url} alt={`${preview.display_name}'s avatar`} className="h-24 w-24 rounded-full object-cover" />
            ) : (
              <div className="grid h-24 w-24 place-items-center rounded-full bg-surface-elevated text-3xl font-bold text-primary">
                {preview.display_name.slice(0, 1).toUpperCase()}
              </div>
            )}
          </div>
          <h1 className="mt-4 flex items-center gap-1.5 font-display text-2xl font-bold">
            {preview.display_name}
            {preview.verified && preview.is_premium && <VerifiedBadge className="h-5 w-5" />}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">@{preview.handle}</p>
          {preview.is_premium && (
            <div className="mt-2"><AvailabilityBadge status={preview.availability_status} /></div>
          )}
          {preview.bio && <p className="mt-3 max-w-sm text-sm leading-relaxed text-foreground/80">{preview.bio}</p>}

          {canSeeFull && (
            <div className="mt-6 flex w-full max-w-sm items-center divide-x divide-border">
              <Stat label="Posts" value={String(creator?.posts ?? 0)} />
              <button onClick={() => setFollowersOpen(true)} className="min-w-0 flex-1 text-center">
                <p className="font-display text-lg font-bold leading-none">{formatCount(creator?.followers ?? 0)}</p>
                <p className="mt-1 text-[10px] uppercase tracking-wider text-muted-foreground">Followers</p>
              </button>
              <Stat label="Following" value={formatCount(creator?.following ?? 0)} />
            </div>
          )}

          <div className="mt-6 grid w-full grid-cols-2 gap-3 px-1">
            {!isMe && user && (
              <button onClick={() => followMut.mutate()} disabled={followMut.isPending} className={`inline-flex h-12 items-center justify-center gap-2 rounded-xl text-sm font-bold active:scale-[0.98] ${following ? "bg-surface-elevated text-foreground" : "bg-primary text-primary-foreground"}`}>
                {following ? <><UserMinus className="h-4 w-4" /> Following</> : <><UserPlus className="h-4 w-4" /> Follow</>}
              </button>
            )}
            {!isMe && user && (
              <button
                onClick={() => (canMessage ? chatMut.mutate() : toast("Follow to message this creator"))}
                disabled={chatMut.isPending}
                className={`inline-flex h-12 items-center justify-center gap-2 rounded-xl border border-border bg-surface text-sm font-bold text-foreground active:scale-[0.98] ${canMessage ? "" : "opacity-50"}`}
              >
                {chatMut.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <MessageCircle className="h-4 w-4" />} Message
              </button>
            )}
            {!user && <Link to="/auth" className="col-span-2 grid h-12 place-items-center rounded-xl bg-primary text-sm font-bold text-primary-foreground">{isBrand ? "Sign in to message" : "Sign in to follow"}</Link>}
          </div>
        </section>

        {!canSeeFull ? (
          <section className="border-y border-border px-6 py-12 text-center">
            <UserPlus className="mx-auto h-7 w-7 text-primary" />
            <p className="mt-3 text-sm font-semibold">Follow to view</p>
          </section>
        ) : (
          <>
            <section className="border-b border-border">
              <div className="mx-auto grid h-14 w-1/3 place-items-center border-b-2 border-primary" aria-label="Posts">
                <Grid3X3 className="h-5 w-5" />
              </div>
            </section>
            <section>
              <BrandWorkChips count={brandWork.length} value={filter} onChange={setFilter} />
              {creator && creator.posts_list.length > 0 ? (
                <div className="grid grid-cols-3 gap-0.5">
                  {(filter === "brand" && brandWork.length > 0
                    ? brandWork
                    : creator.posts_list
                  ).map((p) => (
                    <CreatorPostTile key={p.id} post={p} />
                  ))}
                </div>

              ) : (
                <div className="p-12 text-center">
                  <p className="text-sm font-semibold">No posts yet</p>
                </div>
              )}
            </section>
          </>
        )}
      </div>

      {reportOpen && (
        <ReportSheet
          subjects={[{ type: "profile", id: preview.id, name: `@${preview.handle}` }]}
          onClose={() => setReportOpen(false)}
        />
      )}

      {followersOpen && canSeeFull && preview && (
        <FollowersSheet
          creatorId={preview.id}
          handle={preview.handle}
          onClose={() => setFollowersOpen(false)}
          loadFn={followersFn}
        />
      )}
    </AppShell>
  );
}

function FollowersSheet({
  creatorId,
  handle,
  onClose,
  loadFn,
}: {
  creatorId: string;
  handle: string;
  onClose: () => void;
  loadFn: (args: { data: { creator_id: string } }) => Promise<any>;
}) {
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({
    queryKey: ["followers", creatorId],
    queryFn: () => loadFn({ data: { creator_id: creatorId } }),
  });

  // Live updates when someone follows/unfollows this creator.
  useEffect(() => {
    const ch = supabase
      .channel(`followers-list:${creatorId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "follows", filter: `following_id=eq.${creatorId}` },
        () => qc.invalidateQueries({ queryKey: ["followers", creatorId] }),
      )
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [creatorId, qc]);

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center" onClick={onClose}>
      <div
        className="max-h-[80vh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-background p-4 sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-center justify-between">
          <h3 className="font-display text-lg font-bold">@{handle}&#39;s followers</h3>
          <button onClick={onClose} aria-label="Close" className="rounded-full p-1 hover:bg-surface">
            <X className="h-4 w-4" />
          </button>
        </div>

        {isLoading ? (
          <Loader2 className="mx-auto my-6 h-5 w-5 animate-spin text-primary" />
        ) : !data || data.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">No followers yet.</p>
        ) : (
          <ul className="space-y-2">
            {data.map((f: any) => (
              <li key={f.id}>
                <Link
                  to="/c/$handle"
                  params={{ handle: f.handle }}
                  onClick={onClose}
                  className="flex items-center gap-3 rounded-xl p-2 hover:bg-surface"
                >
                  {f.avatar_url ? (
                    <img src={f.avatar_url} alt="" className="h-10 w-10 rounded-full object-cover" />
                  ) : (
                    <div className="grid h-10 w-10 place-items-center rounded-full bg-gradient-primary text-sm font-bold text-primary-foreground">
                      {f.display_name.slice(0, 1).toUpperCase()}
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-1 truncate text-sm font-semibold">
                      {f.display_name}
                      {f.verified && f.is_premium && <VerifiedBadge className="h-3.5 w-3.5" />}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">@{f.handle}</p>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
