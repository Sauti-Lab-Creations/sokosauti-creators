import { useEffect, useRef, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";

import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Grid3X3, Loader2, Plus, Settings } from "lucide-react";
import { VerifiedBadge } from "@/components/VerifiedBadge";
import { showsVerifiedBadge } from "@/lib/verifiedBadge";
import { AppShell } from "@/components/AppShell";
import { useSession } from "@/hooks/use-session";

import { myProfile, myPosts, type MyPost } from "@/lib/posts.functions";
import { BrandWorkChips } from "@/components/PaidLabel";
import { BTN_PRIMARY } from "@/components/collab/ui";
import { openCreate } from "@/components/create/createStore";
import { CREATE_V2, POST_MENU } from "@/components/create/flags";
import { useLowTier } from "@/components/create/shellUi";
import { t } from "@/components/posts/copy";
import { LegacyPortfolioTile } from "@/components/posts/LegacyTileDelete";
import { onPostDeleted, openPostOptions } from "@/components/posts/postActions";
import { targetFromTile } from "@/components/posts/postOptions";
import { PostTile } from "@/components/posts/PostTile";
import { LEAVE_LOW_MS, LEAVE_MS } from "@/components/posts/usePostActions";
import { cn } from "@/lib/utils";

import { myEngagement } from "@/lib/account.functions";
import { myDirectoryListingStatus } from "@/lib/paystack.functions";
import { formatCount } from "@/lib/creator-data";
import { VerifyAndPremium } from "@/components/account/VerifyAndPremium";
import { NormalizerRow } from "@/components/VideoNormalizerWorker";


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
  // The booking link opens the Creator Directory profile, so it waits for a live listing (the same
  // key and function Collabs and Settings' Premium card use).
  const listingFn = useServerFn(myDirectoryListingStatus);
  const ownProfile = prof?.profile;
  const bookable = !!ownProfile?.verified && !!ownProfile?.is_premium && !ownProfile?.is_brand;
  const listingQuery = useQuery({
    queryKey: ["directory-listing"],
    queryFn: () => listingFn(),
    enabled: !!user && bookable,
  });
  const listing = listingQuery.data?.status ?? (listingQuery.isError ? null : undefined);
  const [filter, setFilter] = useState<"all" | "brand">("all");
  const lowTier = useLowTier();

  // A deleted post's tile leaves (3.5 item 5), then focus moves to the next tile, or to the Posts
  // heading when none is left.
  const [leaving, setLeaving] = useState<ReadonlySet<string>>(() => new Set());
  const shownRef = useRef<MyPost[]>([]);
  const gridRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLDivElement>(null);
  const leaveMs = lowTier ? LEAVE_LOW_MS : LEAVE_MS;
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const off = onPostDeleted((id) => {
      const list = shownRef.current;
      const at = list.findIndex((p) => p.id === id);
      if (at < 0) return;
      setLeaving((s) => new Set(s).add(id));
      const next = list[at + 1] ?? list[at - 1] ?? null;
      timer = setTimeout(() => {
        requestAnimationFrame(() => {
          const tile = next
            ? gridRef.current?.querySelector<HTMLElement>(`[data-post-id="${next.id}"]`)
            : null;
          (tile ?? headingRef.current)?.focus({ preventScroll: true });
        });
      }, leaveMs + 60);
    });
    return () => {
      off();
      clearTimeout(timer);
    };
  }, [leaveMs]);

  if (loading)
    return (
      <AppShell>
        <Loader2 className="mx-auto mt-12 h-6 w-6 animate-spin text-primary" />
      </AppShell>
    );

  if (!user) {
    return (
      <AppShell>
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
  const brandWork = (posts ?? []).filter((p) => p.paid?.kind === "booked");
  const shown = filter === "brand" && brandWork.length > 0 ? brandWork : (posts ?? []);
  shownRef.current = shown;

  return (
    <AppShell showHeader={false} backgroundTask="row">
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
          </div>
          <h1 className="mt-4 flex items-center gap-1.5 font-display text-2xl font-bold">
            {profile?.display_name ?? "Creator"}
            {showsVerifiedBadge(profile) && (
              <VerifiedBadge className="h-5 w-5" kind={profile?.is_brand ? "brand" : "creator"} />
            )}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">@{profile?.handle ?? "—"}</p>
          {profile?.bio && <p className="mt-3 max-w-sm text-sm leading-relaxed text-foreground/80">{profile.bio}</p>}

          <div className="mt-6 flex w-full max-w-sm items-center divide-x divide-border">
            <Stat label="Posts" value={String(prof?.postCount ?? 0)} />
            <Stat label="Followers" value={formatCount((prof as any)?.followerCount ?? 0)} />
            <Stat label="Views" value={formatCount(eng?.views ?? 0)} />
          </div>

          <div className="mt-6 w-full">
            <VerifyAndPremium profile={profile} listing={listing} />
          </div>
        </section>

        {/* The normaliser on one of your own videos (create-v3 4): nowhere else shows it. */}
        <NormalizerRow className="mx-5 mb-4" />

        <section className="border-b border-border">
          <div
            ref={headingRef}
            tabIndex={-1}
            role="heading"
            aria-level={2}
            aria-label="Posts"
            className="mx-auto grid h-14 w-1/3 place-items-center border-b-2 border-primary focus:outline-none"
          >
            <Grid3X3 className="h-5 w-5" />
          </div>
        </section>
        <section>
          <BrandWorkChips count={brandWork.length} value={filter} onChange={setFilter} />
          {posts && posts.length > 0 ? (
            <div ref={gridRef} className="grid grid-cols-3 gap-0.5">
              {shown.map((p) => (
                <PortfolioTile
                  key={p.id}
                  post={p}
                  you={profile?.handle ?? null}
                  leaving={leaving.has(p.id)}
                  lowTier={lowTier}
                />
              ))}
            </div>
          ) : posts ? (
            <div className="flex flex-col items-center px-8 py-12 text-center">
              <p className="font-display text-[17px] font-semibold leading-[22px]">
                {t("grid.empty.title")}
              </p>
              {CREATE_V2 && (
                <button
                  type="button"
                  onClick={() => openCreate()}
                  className={`${BTN_PRIMARY} mt-4 w-auto px-6`}
                >
                  <Plus className="h-5 w-5" aria-hidden />
                  {t("grid.empty.cta")}
                </button>
              )}
            </div>
          ) : null}
        </section>
      </div>
    </AppShell>
  );
}

/**
 * The creator's own tile (create-v3 1.5, 3.5): a long press opens Post options; after a delete the
 * tile scales to 0.9 and fades (a fade only on the low tier) while its neighbours wait to reflow.
 */
function PortfolioTile({
  post,
  you,
  leaving,
  lowTier,
}: {
  post: MyPost;
  you: string | null;
  leaving: boolean;
  lowTier: boolean;
}) {
  if (!POST_MENU) return <LegacyPortfolioTile post={post} you={you} />;
  return (
    <div
      className={cn(
        "transition-[opacity,scale] ease-out motion-reduce:transition-opacity",
        leaving && (lowTier ? "opacity-0" : "scale-90 opacity-0"),
      )}
      style={{ transitionDuration: `${lowTier ? LEAVE_LOW_MS : LEAVE_MS}ms` }}
    >
      <PostTile post={post} onOptions={() => openPostOptions(targetFromTile(post, you), "grid")} />
    </div>
  );
}
