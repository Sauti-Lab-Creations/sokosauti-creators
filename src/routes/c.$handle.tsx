import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Users, Heart, Eye, TrendingUp, UserPlus, UserMinus, ArrowLeft, Loader2, Crown } from "lucide-react";
import { VerifiedBadge } from "@/components/VerifiedBadge";
import { toast } from "sonner";
import { AppShell } from "@/components/AppShell";
import { useSession } from "@/hooks/use-session";
import { formatCount } from "@/lib/creator-data";
import { getCreatorByHandle, toggleFollow, myFollowState } from "@/lib/creator-profile.functions";

export const Route = createFileRoute("/c/$handle")({
  head: ({ params }) => ({
    meta: [
      { title: `@${params.handle} · SokoSauti Creators` },
      { name: "description", content: `Discover @${params.handle}'s work on SokoSauti Creators Hub — posts, followers and portfolio.` },
      { property: "og:title", content: `@${params.handle} · SokoSauti Creators` },
      { property: "og:description", content: `Discover @${params.handle}'s work on SokoSauti Creators Hub.` },
      { property: "og:url", content: `https://creators.sokosauti.com/c/${params.handle}` },
      { property: "og:type", content: "profile" },
    ],
    links: [
      { rel: "canonical", href: `https://creators.sokosauti.com/c/${params.handle}` },
    ],
    scripts: [
      {
        type: "application/ld+json",
        children: JSON.stringify({
          "@context": "https://schema.org",
          "@type": "ProfilePage",
          mainEntity: {
            "@type": "Person",
            name: `@${params.handle}`,
            alternateName: params.handle,
            url: `https://creators.sokosauti.com/c/${params.handle}`,
            description: `SokoSauti creator profile for @${params.handle}.`,
          },
        }),
      },
    ],
  }),
  component: CreatorProfilePage,
  errorComponent: ({ error }) => (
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

function CreatorProfilePage() {
  const { handle } = Route.useParams();
  const navigate = useNavigate();
  const { user } = useSession();
  const getFn = useServerFn(getCreatorByHandle);
  const followStateFn = useServerFn(myFollowState);
  const followFn = useServerFn(toggleFollow);

  const { data: creator, isLoading } = useQuery({
    queryKey: ["creator", handle],
    queryFn: () => getFn({ data: { handle } }),
  });

  const { data: followState, refetch } = useQuery({
    queryKey: ["follow-state", creator?.id, user?.id],
    queryFn: () => followStateFn({ data: { creator_id: creator!.id } }),
    enabled: !!user && !!creator?.id && user.id !== creator.id,
  });

  const followMut = useMutation({
    mutationFn: () => followFn({ data: { creator_id: creator!.id } }),
    onSuccess: () => refetch(),
    onError: (e: any) => toast.error(e?.message ?? "Couldn't follow"),
  });

  if (isLoading) {
    return (
      <AppShell title="Creator">
        <Loader2 className="mx-auto mt-12 h-6 w-6 animate-spin text-primary" />
      </AppShell>
    );
  }

  if (!creator) {
    return (
      <AppShell title="Creator">
        <div className="pt-10 text-center">
          <p className="text-sm font-semibold">No creator with handle @{handle}</p>
          <Link to="/" className="mt-3 inline-block text-xs text-primary underline">Back to feed</Link>
        </div>
      </AppShell>
    );
  }

  const isMe = user?.id === creator.id;
  const following = !!followState?.following;

  return (
    <AppShell title="Creator">
      <div className="space-y-5 pt-1">
        <button onClick={() => navigate({ to: "/" })} aria-label="Back to feed" className="inline-flex items-center gap-1 text-xs text-muted-foreground">
          <ArrowLeft className="h-3.5 w-3.5" /> Back
        </button>

        <section className="overflow-hidden rounded-3xl bg-surface">
          {/* Cover banner */}
          <div className="relative h-40 w-full sm:h-52">
            {creator.cover_url ? (
              <img
                src={creator.cover_url}
                alt={`${creator.display_name}'s cover`}
                className="h-full w-full object-cover"
                draggable={false}
              />
            ) : (
              <div className="h-full w-full bg-gradient-primary opacity-80" />
            )}
          </div>

          {/* Avatar + action row */}
          <div className="relative px-4">
            <div className="flex items-end justify-between -mt-12 sm:-mt-14">
              <div className="relative">
                {creator.avatar_url ? (
                  <img
                    src={creator.avatar_url}
                    alt={`${creator.display_name}'s avatar`}
                    className="h-24 w-24 rounded-full object-cover ring-4 ring-surface sm:h-28 sm:w-28"
                  />
                ) : (
                  <div className="grid h-24 w-24 place-items-center rounded-full bg-gradient-primary text-3xl font-bold text-primary-foreground ring-4 ring-surface sm:h-28 sm:w-28">
                    {creator.display_name.slice(0, 1).toUpperCase()}
                  </div>
                )}
                {creator.verified && creator.is_premium && (
                  <span className="absolute bottom-1 right-1 grid h-6 w-6 place-items-center rounded-full bg-primary text-primary-foreground ring-2 ring-surface" aria-label="Verified creator">
                    <BadgeCheck className="h-3.5 w-3.5" />
                  </span>
                )}
              </div>

              <div className="mb-1">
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
                {creator.display_name}
                {creator.verified && creator.is_premium && <BadgeCheck className="h-4 w-4 text-primary" />}
              </h1>
              <p className="text-sm text-muted-foreground">@{creator.handle}</p>
              {creator.is_premium && (
                <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-primary/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-primary">
                  <Crown className="h-3 w-3" /> Premium
                </span>
              )}
              {creator.bio && <p className="mt-3 text-sm text-foreground/90">{creator.bio}</p>}
            </div>
          </div>
        </section>


        <section className="grid grid-cols-5 gap-2">
          <Stat icon={Users} label="Followers" value={formatCount(creator.followers)} />
          <Stat icon={Users} label="Following" value={formatCount(creator.following)} />
          <Stat icon={TrendingUp} label="Posts" value={String(creator.posts)} />
          <Stat icon={Heart} label="Likes" value={formatCount(creator.likes)} />
          <Stat icon={Eye} label="Views" value={formatCount(creator.views)} />
        </section>

        <section>
          <div className="mb-2 flex items-end justify-between">
            <h2 className="font-display text-lg font-bold">Portfolio</h2>
            <span className="text-xs text-muted-foreground">{creator.posts_list.length} items</span>
          </div>
          {creator.posts_list.length > 0 ? (
            <div className="grid grid-cols-3 gap-2">
              {creator.posts_list.map((p) => (
                <div key={p.id} className="group relative aspect-square overflow-hidden rounded-xl bg-surface">
                  <img
                    src={p.cover_url}
                    alt={p.title}
                    className="h-full w-full object-cover"
                    onContextMenu={(e) => e.preventDefault()}
                    draggable={false}
                  />
                  {p.collab_brand && (
                    <span className="absolute left-1 top-1 rounded-full bg-[oklch(0.55_0.22_295)] px-1.5 py-0.5 text-[8px] font-bold uppercase text-white">
                      Collab
                    </span>
                  )}
                </div>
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
      </div>
    </AppShell>
  );
}
