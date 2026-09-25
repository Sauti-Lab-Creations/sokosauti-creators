import { useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";

import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Grid3X3, Loader2, Settings, Trash2, Copy } from "lucide-react";
import { VerifiedBadge } from "@/components/VerifiedBadge";
import { KiteShareIcon } from "@/components/KiteShareIcon";
import { toast } from "sonner";
import { AppShell } from "@/components/AppShell";
import { useSession } from "@/hooks/use-session";

import { myProfile, myPosts, deletePost, getPostById, type FeedPost } from "@/lib/posts.functions";
import { PostDetailSheet } from "@/components/PostDetailSheet";

import { myEngagement } from "@/lib/account.functions";
import { formatCount } from "@/lib/creator-data";


export const Route = createFileRoute("/account")({
  head: () => ({
    meta: [
      { title: "Profile · SokoSauti Creators Hub" },
      { name: "description", content: "Your creator profile — metrics, created work and subscription." },
      { property: "og:title", content: "Profile · SokoSauti Creators Hub" },
      { property: "og:description", content: "Your creator profile — metrics, created work and subscription." },
      { property: "og:url", content: "https://creators.sokosauti.com/account" },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex, follow" },
    ],
    links: [
      { rel: "canonical", href: "https://creators.sokosauti.com/account" },
    ],
  }),
  component: AccountPage,
});

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 flex-1 text-center">
      <p className="font-display text-lg font-bold leading-none">{value}</p>
      <p className="mt-1 text-[10px] uppercase tracking-wider text-muted-foreground">{label}</p>
    </div>
  );
}

function AccountPage() {
  const { user, loading } = useSession();
  const profileFn = useServerFn(myProfile);
  const postsFn = useServerFn(myPosts);
  const engFn = useServerFn(myEngagement);

  const { data: prof } = useQuery({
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

  return (
    <AppShell showHeader={false}>
      <div className="-mx-5">
        <header className="grid grid-cols-[40px_minmax(0,1fr)_40px] items-center px-5 py-4">
          <span />
          <p className="truncate text-center font-display text-sm font-bold">@{profile?.handle ?? "profile"}</p>
          <Link to="/settings" aria-label="Account settings" className="grid h-10 w-10 place-items-center rounded-full text-foreground active:bg-surface">
            <Settings className="h-5 w-5" />
          </Link>
        </header>

        <section className="flex flex-col items-center px-5 pb-7 pt-3 text-center">
          <div className="relative rounded-full border-2 border-primary p-1">
            {profile?.avatar_url ? (
              <img src={profile.avatar_url} alt={`${profile?.display_name ?? "Your"} avatar`} className="h-24 w-24 rounded-full object-cover" />
            ) : (
              <div className="grid h-24 w-24 place-items-center rounded-full bg-surface-elevated text-3xl font-bold text-primary">
                {(profile?.display_name ?? "C").slice(0, 1).toUpperCase()}
              </div>
            )}
            {profile?.verified && <VerifiedBadge className="absolute bottom-1 right-1 h-6 w-6 rounded-full ring-4 ring-background" />}
          </div>
          <h1 className="mt-4 flex items-center gap-1.5 font-display text-2xl font-bold">
            {profile?.display_name ?? "Creator"}
            {profile?.verified && <VerifiedBadge className="h-5 w-5" />}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">@{profile?.handle ?? "—"}</p>
          {profile?.bio && <p className="mt-3 max-w-sm text-sm leading-relaxed text-foreground/80">{profile.bio}</p>}

          <div className="mt-6 flex w-full max-w-sm items-center divide-x divide-border">
            <Stat label="Posts" value={String(prof?.postCount ?? 0)} />
            <Stat label="Followers" value={formatCount((prof as any)?.followerCount ?? 0)} />
            <Stat label="Views" value={formatCount(eng?.views ?? 0)} />
          </div>

          <div className="mt-6 w-full">
            <VerifyAndPremium profile={profile} />
          </div>
        </section>

        <section className="border-b border-border">
          <div className="mx-auto grid h-14 w-1/3 place-items-center border-b-2 border-primary" aria-label="Posts">
            <Grid3X3 className="h-5 w-5" />
          </div>
        </section>
        <section>
          {posts && posts.length > 0 ? (
            <div className="grid grid-cols-3 gap-0.5">
              {posts.map((p) => (
                <PortfolioTile key={p.id} post={p} />
              ))}
            </div>
          ) : (
            <div className="p-12 text-center">
              <p className="text-sm font-semibold">No posts yet</p>
            </div>
          )}
        </section>
      </div>
    </AppShell>
  );
}

function PortfolioTile({ post }: { post: { id: string; cover_url: string; title: string; collab_brand: string | null } }) {
  const qc = useQueryClient();
  const delFn = useServerFn(deletePost);
  const getFn = useServerFn(getPostById);
  const [openPost, setOpenPost] = useState<FeedPost | null>(null);
  const [opening, setOpening] = useState(false);
  const delMut = useMutation({
    mutationFn: () => delFn({ data: { post_id: post.id } }),
    onSuccess: () => {
      toast.success("Post deleted");
      qc.invalidateQueries({ queryKey: ["my-posts"] });
      qc.invalidateQueries({ queryKey: ["posts"] });
    },
    onError: (e: any) => toast.error(e?.message ?? "Couldn't delete"),
  });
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
        <img src={post.cover_url} alt={post.title} className="h-full w-full object-cover"
          onContextMenu={(e) => e.preventDefault()} draggable={false} />
        {post.collab_brand && (
          <span className="absolute left-1 top-1 rounded-full bg-primary px-1.5 py-0.5 text-[8px] font-bold uppercase text-primary-foreground">
            Collab
          </span>
        )}
        {opening && (
          <span className="absolute inset-0 grid place-items-center bg-background/60">
            <Loader2 className="h-4 w-4 animate-spin text-foreground" />
          </span>
        )}
        <span
          role="button"
          tabIndex={0}
          aria-label="Delete post"
          onClick={(e) => {
            e.stopPropagation();
            if (confirm("Delete this post? This cannot be undone.")) delMut.mutate();
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              e.stopPropagation();
              if (confirm("Delete this post? This cannot be undone.")) delMut.mutate();
            }
          }}
          className="absolute right-1 top-1 grid h-7 w-7 place-items-center rounded-full bg-background/70 text-foreground backdrop-blur-md transition active:scale-95"
        >
          {delMut.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
        </span>
      </button>
      {openPost && <PostDetailSheet post={openPost} onClose={() => setOpenPost(null)} />}
    </>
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
      <div className="grid grid-cols-[1fr_auto] gap-3">
        <button type="button" onClick={share} className="inline-flex h-12 items-center justify-center gap-2 rounded-xl bg-primary text-sm font-bold text-primary-foreground active:scale-[0.98]">
          <KiteShareIcon className="h-4 w-4" /> Share booking link
        </button>
        <button type="button" onClick={copy} aria-label="Copy booking link" className="grid h-12 w-12 place-items-center rounded-xl border border-border bg-surface text-foreground active:scale-[0.98]">
          <Copy className="h-4 w-4" />
        </button>
      </div>
    );
  }

  return (
    <Link to="/settings" className="grid h-12 w-full place-items-center rounded-xl bg-primary text-sm font-bold text-primary-foreground active:scale-[0.98]">
      Upgrade to Premium
    </Link>
  );
}

