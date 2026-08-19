import { useEffect, useState } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Users, Sparkles, TrendingUp, UserPlus, UserMinus, ArrowLeft, Loader2, Crown, X, MessageCircle } from "lucide-react";
import { VerifiedBadge } from "@/components/VerifiedBadge";
import { KiteShareIcon } from "@/components/KiteShareIcon";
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
import { startDirectConversation } from "@/lib/chat.functions";
import { getPostById, type FeedPost } from "@/lib/posts.functions";
import { PostDetailSheet } from "@/components/PostDetailSheet";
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

function Stat({ icon: Icon, label, value }: { icon: typeof Users; label: string; value: string }) {
  return (
    <div className="rounded-2xl bg-surface p-3 text-center">
      <Icon className="mx-auto h-4 w-4 text-primary" />
      <p className="mt-1 font-display text-base font-bold leading-none">{value}</p>
      <p className="mt-0.5 text-[10px] uppercase tracking-wider text-muted-foreground">{label}</p>
    </div>
  );
}

function CreatorPostTile({ post }: { post: { id: string; cover_url: string; title: string; collab_brand: string | null } }) {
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
        className="group relative aspect-square w-full overflow-hidden rounded-xl bg-surface active:scale-[0.98]"
      >
        <img src={post.cover_url} alt={post.title} className="h-full w-full object-cover" onContextMenu={(e) => e.preventDefault()} draggable={false} />
        {post.collab_brand && (
          <span className="absolute left-1 top-1 rounded-full bg-[oklch(0.55_0.22_295)] px-1.5 py-0.5 text-[8px] font-bold uppercase text-white">
            Collab
          </span>
        )}
        {opening && (
          <span className="absolute inset-0 grid place-items-center bg-black/40">
            <Loader2 className="h-4 w-4 animate-spin text-white" />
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
  const [followersOpen, setFollowersOpen] = useState(false);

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

  // Full creator data only loads once viewer is allowed to see it.
  const { data: creator } = useQuery({
    queryKey: ["creator", handle, canSeeFull],
    queryFn: () => getFn({ data: { handle } }),
    enabled: !!preview && canSeeFull,
  });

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
    <AppShell title="Creator">
      <div className="space-y-5 pt-1">
        <button onClick={() => navigate({ to: "/" })} aria-label="Back to feed" className="inline-flex items-center gap-1 text-xs text-muted-foreground">
          <ArrowLeft className="h-3.5 w-3.5" /> Back
        </button>

        <section className="overflow-hidden rounded-3xl bg-surface">
          <div className="relative h-40 w-full sm:h-52">
            {preview.cover_url ? (
              <img src={preview.cover_url} alt={`${preview.display_name}'s cover`} className="h-full w-full object-cover" draggable={false} />
            ) : (
              <div className="h-full w-full bg-gradient-primary opacity-80" />
            )}
          </div>

          <div className="relative px-4">
            <div className="flex items-end justify-between -mt-12 sm:-mt-14">
              <div className="relative">
                {preview.avatar_url ? (
                  <img src={preview.avatar_url} alt={`${preview.display_name}'s avatar`} className="h-24 w-24 rounded-full object-cover ring-4 ring-surface sm:h-28 sm:w-28" />
                ) : (
                  <div className="grid h-24 w-24 place-items-center rounded-full bg-gradient-primary text-3xl font-bold text-primary-foreground ring-4 ring-surface sm:h-28 sm:w-28">
                    {preview.display_name.slice(0, 1).toUpperCase()}
                  </div>
                )}
                {preview.verified && preview.is_premium && (
                  <VerifiedBadge className="absolute bottom-1 right-1 h-7 w-7 rounded-full ring-2 ring-surface" />
                )}
              </div>

              <div className="mb-1 flex items-center gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    const url = `https://creators.sokosauti.com/c/${preview.handle}`;
                    const shareData = { title: `@${preview.handle} on SokoSauti`, text: `Check out @${preview.handle} on SokoSauti Creators`, url };
                    try {
                      if (typeof navigator !== "undefined" && (navigator as any).share) {
                        await (navigator as any).share(shareData);
                      } else {
                        await navigator.clipboard.writeText(url);
                        toast.success("Profile link copied");
                      }
                    } catch {
                      try { await navigator.clipboard.writeText(url); toast.success("Profile link copied"); } catch {}
                    }
                  }}
                  aria-label="Share profile"
                  className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-surface-elevated text-foreground"
                >
                  <KiteShareIcon className="h-4 w-4" />
                </button>
                {!isMe && user && following && (
                  <button
                    type="button"
                    onClick={() => chatMut.mutate()}
                    disabled={chatMut.isPending}
                    aria-label={`Message @${preview.handle}`}
                    className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-surface-elevated text-foreground"
                  >
                    {chatMut.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <MessageCircle className="h-4 w-4" />}
                  </button>
                )}
                {!isMe && user && (
                  <button
                    onClick={() => followMut.mutate()}
                    disabled={followMut.isPending}
                    className={`inline-flex items-center justify-center gap-1.5 rounded-full px-5 py-2 text-sm font-semibold ${
                      following ? "bg-surface-elevated text-foreground" : "bg-primary text-primary-foreground"
                    }`}
                  >
                    {following ? <><UserMinus className="h-4 w-4" />Following</> : <><UserPlus className="h-4 w-4" />Follow</>}
                  </button>
                )}
                {!user && (
                  <Link to="/auth" className="inline-flex items-center justify-center rounded-full bg-primary px-5 py-2 text-sm font-semibold text-primary-foreground">
                    Sign in
                  </Link>
                )}
              </div>
            </div>

            <div className="mt-3 pb-4">
              <h1 className="flex items-center gap-1 font-display text-xl font-bold leading-tight">
                {preview.display_name}
                {preview.verified && preview.is_premium && <VerifiedBadge className="h-5 w-5" />}
              </h1>
              <p className="text-sm text-muted-foreground">@{preview.handle}</p>
              {preview.is_premium && (
                <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-primary/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-primary">
                  <Crown className="h-3 w-3" /> Premium
                </span>
              )}
              {preview.bio && <p className="mt-3 text-sm text-foreground/90">{preview.bio}</p>}
            </div>
          </div>
        </section>

        {!canSeeFull ? (
          <section className="rounded-2xl border border-dashed border-border bg-surface p-8 text-center">
            <UserPlus className="mx-auto h-6 w-6 text-primary" />
            <p className="mt-2 text-sm font-semibold">Follow @{preview.handle} to see their profile</p>
            <p className="mt-1 text-xs text-muted-foreground">
              Followers can view this creator&#39;s full profile, follower count and posts.
            </p>
          </section>
        ) : (
          <>
            <section className={`grid gap-2 ${isMe ? "grid-cols-3" : "grid-cols-2"}`}>
              <button
                onClick={() => setFollowersOpen(true)}
                className="rounded-2xl bg-surface p-3 text-center transition-colors hover:bg-surface-elevated"
              >
                <Users className="mx-auto h-4 w-4 text-primary" />
                <p className="mt-1 font-display text-base font-bold leading-none">{formatCount(creator?.followers ?? 0)}</p>
                <p className="mt-0.5 text-[10px] uppercase tracking-wider text-muted-foreground">Followers</p>
              </button>
              {(creator?.has_videos || (creator?.subscribers ?? 0) > 0) && (
                <Stat icon={Sparkles} label="Subscribers" value={formatCount(creator?.subscribers ?? 0)} />
              )}
              {isMe && (
                <Stat icon={TrendingUp} label="Following" value={formatCount(creator?.following ?? 0)} />
              )}
            </section>

            <section>
              <div className="mb-2 flex items-end justify-between">
                <h2 className="font-display text-lg font-bold">{isMe ? "Created by you" : `Created by ${preview.handle}`}</h2>
                <span className="text-xs text-muted-foreground">{creator?.posts_list.length ?? 0} items</span>
              </div>
              {creator && creator.posts_list.length > 0 ? (
                <div className="grid grid-cols-3 gap-2">
                  {creator.posts_list.map((p) => (
                    <CreatorPostTile key={p.id} post={p} />
                  ))}
                </div>

              ) : (
                <div className="rounded-2xl bg-surface p-8 text-center">
                  <p className="text-sm font-semibold">No posts yet</p>
                </div>
              )}
            </section>

            <p className="pt-2 text-center text-[11px] text-muted-foreground">
              Brand bookings happen on the SokoSauti marketing platform — verified creators are listed in the marketplace.
            </p>
          </>
        )}
      </div>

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
