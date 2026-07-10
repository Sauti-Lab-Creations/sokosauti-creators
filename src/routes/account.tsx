import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { TrendingUp, Users, Heart, Eye, LogOut, Loader2, Sparkles, Settings, Trash2, Copy, Share2 } from "lucide-react";
import { VerifiedBadge } from "@/components/VerifiedBadge";
import { toast } from "sonner";
import { AppShell } from "@/components/AppShell";
import { useSession } from "@/hooks/use-session";
import { supabase } from "@/integrations/supabase/client";
import { myProfile, myPosts, deletePost } from "@/lib/posts.functions";
import { myEngagement } from "@/lib/account.functions";
import { formatCount } from "@/lib/creator-data";


export const Route = createFileRoute("/account")({
  head: () => ({
    meta: [
      { title: "Profile · SokoSauti Creators Hub" },
      { name: "description", content: "Your creator profile — metrics, portfolio and subscription." },
      { property: "og:title", content: "Profile · SokoSauti Creators Hub" },
      { property: "og:description", content: "Your creator profile — metrics, portfolio and subscription." },
      { property: "og:url", content: "https://creators.sokosauti.com/account" },
      { name: "robots", content: "noindex, follow" },
    ],
    links: [
      { rel: "canonical", href: "https://creators.sokosauti.com/account" },
    ],
  }),
  component: AccountPage,
});

function Stat({ icon: Icon, label, value }: { icon: typeof Users; label: string; value: string }) {
  return (
    <div className="rounded-2xl bg-surface p-3 text-center">
      <Icon className="mx-auto h-4 w-4 text-primary" />
      <p className="mt-1 font-display text-lg font-bold leading-none">{value}</p>
      <p className="mt-0.5 text-[10px] uppercase tracking-wider text-muted-foreground">{label}</p>
    </div>
  );
}

function AccountPage() {
  const { user, loading } = useSession();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const profileFn = useServerFn(myProfile);
  const postsFn = useServerFn(myPosts);
  const engFn = useServerFn(myEngagement);

  const { data: prof, isLoading: pLoading } = useQuery({
    queryKey: ["my-profile", user?.id],
    queryFn: () => profileFn(),
    enabled: !!user,
  });
  const { data: posts } = useQuery({
    queryKey: ["my-posts", user?.id],
    queryFn: () => postsFn(),
    enabled: !!user,
  });
  const { data: eng } = useQuery({
    queryKey: ["my-engagement", user?.id],
    queryFn: () => engFn(),
    enabled: !!user,
  });

  if (loading) return <AppShell title="Profile"><Loader2 className="mx-auto mt-12 h-6 w-6 animate-spin text-primary" /></AppShell>;

  if (!user) {
    return (
      <AppShell title="Profile">
        <div className="space-y-6 pt-10 text-center">
          <h1 className="font-display text-2xl font-bold">Join SokoSauti Creators</h1>
          <p className="text-sm text-muted-foreground">Sign in to publish work, track engagement and earn from brand collabs.</p>
          <Link to="/auth" aria-label="Sign in or Sign up" className="inline-block rounded-full bg-primary px-6 py-3 text-sm font-semibold text-primary-foreground">
            Sign in / Sign up
          </Link>
        </div>
      </AppShell>
    );
  }

  const profile = prof?.profile;
  const signOut = async () => {
    await supabase.auth.signOut();
    qc.clear();
    navigate({ to: "/" });
    toast("Signed out");
  };

  return (
    <AppShell title="Profile">
      <div className="space-y-5 pt-1">
        <section className="relative overflow-hidden rounded-3xl bg-surface p-5">
          <div className="absolute -right-10 -top-10 h-40 w-40 rounded-full bg-gradient-primary opacity-25 blur-2xl" />
          <div className="relative flex items-start gap-4">
            <div className="relative">
              {profile?.avatar_url ? (
                <img src={profile.avatar_url} alt={`${profile?.display_name ?? "Your"} avatar`} className="h-20 w-20 rounded-2xl object-cover" />
              ) : (
                <div className="grid h-20 w-20 place-items-center rounded-2xl bg-gradient-primary text-2xl font-bold text-primary-foreground">
                  {(profile?.display_name ?? "C").slice(0, 1).toUpperCase()}
                </div>
              )}
              {profile?.verified && (
                <VerifiedBadge className="absolute -bottom-1 -right-1 h-7 w-7 rounded-full ring-4 ring-surface" />
              )}
            </div>
            <div className="flex-1">
              <div className="flex items-start justify-between">
                <div>
                  <h1 className="font-display text-xl font-bold leading-tight">{profile?.display_name ?? "Creator"}</h1>
                  <p className="text-sm text-muted-foreground">@{profile?.handle ?? "—"}</p>
                </div>
                <div className="flex items-center gap-1">
                  <Link to="/settings" aria-label="Settings" className="flex items-center gap-1 rounded-full bg-surface-elevated px-3 py-1.5 text-xs font-semibold text-foreground">
                    <Settings className="h-4 w-4" /> Settings
                  </Link>
                  <button onClick={signOut} className="grid h-8 w-8 place-items-center rounded-full bg-surface-elevated text-muted-foreground" aria-label="Sign out">
                    <LogOut className="h-4 w-4" />
                  </button>
                </div>
              </div>
            </div>
          </div>
          {profile?.bio && <p className="mt-3 text-sm text-foreground/90">{profile.bio}</p>}
        </section>

        <VerifyAndPremium profile={profile} />

        <section>
          <div className="grid grid-cols-4 gap-2.5">
            <Stat icon={Users} label="Followers" value={formatCount((prof as any)?.followerCount ?? prof?.subscriberCount ?? 0)} />
            <Stat icon={Heart} label="Likes" value={formatCount(eng?.likes ?? 0)} />
            <Stat icon={TrendingUp} label="Posts" value={String(prof?.postCount ?? 0)} />
            <Stat icon={Eye} label="Views" value={formatCount(eng?.views ?? 0)} />
          </div>
        </section>

        <section>
          <div className="mb-2 flex items-end justify-between">
            <h2 className="font-display text-lg font-bold">Your portfolio</h2>
            <span className="text-xs text-muted-foreground">{pLoading ? "Loading…" : `${posts?.length ?? 0} items`}</span>
          </div>
          {posts && posts.length > 0 ? (
            <div className="grid grid-cols-3 gap-2">
              {posts.map((p) => (
                <PortfolioTile key={p.id} post={p} />
              ))}
            </div>
          ) : (
            <div className="rounded-2xl bg-surface p-8 text-center">
              <p className="text-sm font-semibold">No posts yet</p>
              <p className="mt-1 text-xs text-muted-foreground">Tap the + button to share your first piece.</p>
            </div>
          )}
        </section>

        <p className="pt-2 text-center text-[11px] text-muted-foreground">
          Content posted here is preview-only — downloads are disabled to protect creators.
        </p>
      </div>
    </AppShell>
  );
}

function PortfolioTile({ post }: { post: { id: string; cover_url: string; title: string; collab_brand: string | null } }) {
  const qc = useQueryClient();
  const delFn = useServerFn(deletePost);
  const delMut = useMutation({
    mutationFn: () => delFn({ data: { post_id: post.id } }),
    onSuccess: () => {
      toast.success("Post deleted");
      qc.invalidateQueries({ queryKey: ["my-posts"] });
      qc.invalidateQueries({ queryKey: ["posts"] });
    },
    onError: (e: any) => toast.error(e?.message ?? "Couldn't delete"),
  });
  return (
    <div className="group relative aspect-square overflow-hidden rounded-xl bg-surface">
      <img src={post.cover_url} alt={post.title} className="h-full w-full object-cover"
        onContextMenu={(e) => e.preventDefault()} draggable={false} />
      {post.collab_brand && (
        <span className="absolute left-1 top-1 rounded-full bg-[oklch(0.55_0.22_295)] px-1.5 py-0.5 text-[8px] font-bold uppercase text-white">
          Collab
        </span>
      )}
      <button
        type="button"
        aria-label="Delete post"
        onClick={() => {
          if (confirm("Delete this post? This cannot be undone.")) delMut.mutate();
        }}
        disabled={delMut.isPending}
        className="absolute right-1 top-1 grid h-7 w-7 place-items-center rounded-full bg-black/60 text-white backdrop-blur-md transition active:scale-95 disabled:opacity-50"
      >
        {delMut.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
      </button>
    </div>
  );
}

function VerifyAndPremium({ profile }: { profile: any }) {
  const verified = !!profile?.verified;
  const premium = !!profile?.is_premium;

  // Booking-link module: only for verified AND premium creators with a handle.
  if (verified && premium) {
    const rawHandle = String(profile?.handle ?? "").replace(/^@/, "").trim().toLowerCase();
    if (!rawHandle) {
      console.warn("[VerifyAndPremium] Missing handle — hiding booking link module");
      return null;
    }
    const bookingUrl = `https://www.sokosauti.com/dashboard/digital-creators/@${rawHandle}`;

    const copy = async () => {
      try {
        await navigator.clipboard.writeText(bookingUrl);
        toast.success("Link copied");
      } catch {
        toast.error("Couldn't copy link");
      }
    };
    const share = async () => {
      if (typeof navigator !== "undefined" && (navigator as any).share) {
        try {
          await (navigator as any).share({ title: "Book me on SokoSauti", url: bookingUrl });
          return;
        } catch {
          /* user cancelled or share failed — fall through to copy */
        }
      }
      copy();
    };

    return (
      <section className="rounded-2xl border border-primary/40 bg-primary/10 p-4">
        <div className="flex items-center gap-2">
          <VerifiedBadge className="h-5 w-5" />
          <p className="text-sm font-semibold text-foreground">Share your booking link</p>
          <span className="ml-auto rounded-full bg-primary/20 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-primary">
            Verified premium
          </span>
        </div>

        <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
          <input
            readOnly
            value={bookingUrl}
            onFocus={(e) => e.currentTarget.select()}
            className="w-full flex-1 truncate rounded-full bg-surface-elevated px-4 py-2 text-xs text-foreground/90 outline-none"
            aria-label="Your booking link"
          />
          <div className="flex gap-2">
            <button
              type="button"
              onClick={copy}
              className="inline-flex items-center gap-1.5 rounded-full bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground active:scale-95"
            >
              <Copy className="h-3.5 w-3.5" /> Copy link
            </button>
            <button
              type="button"
              onClick={share}
              className="inline-flex items-center gap-1.5 rounded-full bg-surface-elevated px-4 py-2 text-xs font-semibold text-foreground active:scale-95"
            >
              <Share2 className="h-3.5 w-3.5" /> Share
            </button>
          </div>
        </div>

        <p className="mt-2 text-[11px] leading-snug text-muted-foreground">
          Send this link to brands. Anyone who opens it will sign in on SokoSauti and land directly on your profile with a Book button.
        </p>
      </section>
    );
  }

  return (
    <section className="flex items-center gap-3 rounded-2xl border border-primary/40 bg-primary/10 p-4">
      <span className="grid h-10 w-10 place-items-center rounded-xl bg-surface-elevated">
        <Sparkles className="h-5 w-5 text-primary" />
      </span>
      <div className="flex-1">
        <p className="text-xs font-semibold uppercase tracking-wider text-primary">Free</p>
        <p className="text-sm text-foreground">Go Premium to get verified and listed for brand collabs</p>
      </div>
      <Link
        to="/settings"
        className="rounded-full bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground"
      >
        Upgrade
      </Link>
    </section>
  );
}

