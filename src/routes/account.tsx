import { useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";

import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Grid3X3, Loader2, Plus, Settings, Trash2 } from "lucide-react";
import { VerifiedBadge } from "@/components/VerifiedBadge";
import { toast } from "sonner";
import { AppShell } from "@/components/AppShell";
import { useSession } from "@/hooks/use-session";

import {
  myProfile,
  myPosts,
  myPostBooking,
  deletePost,
  type MyPost,
} from "@/lib/posts.functions";
import { BrandWorkChips } from "@/components/PaidLabel";
import { BTN_DANGER, BTN_SECONDARY, BTN_PRIMARY } from "@/components/collab/ui";
import { openCreate } from "@/components/create/createStore";
import { CREATE_V2 } from "@/components/create/flags";
import { t } from "@/components/posts/copy";
import { PostTile } from "@/components/posts/PostTile";
import { brandWord, deleteDialogCopy, deleteErrorText, deletedToast } from "@/lib/bookedPostCopy";
import * as AlertDialog from "@radix-ui/react-alert-dialog";

import { myEngagement } from "@/lib/account.functions";
import { formatCount } from "@/lib/creator-data";
import { VerifyAndPremium } from "@/components/account/VerifyAndPremium";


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
  const [filter, setFilter] = useState<"all" | "brand">("all");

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
  const brandWork = (posts ?? []).filter((p) => p.paid?.kind === "booked");
  const shown = filter === "brand" && brandWork.length > 0 ? brandWork : (posts ?? []);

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
          <BrandWorkChips count={brandWork.length} value={filter} onChange={setFilter} />
          {posts && posts.length > 0 ? (
            <div className="grid grid-cols-3 gap-0.5">
              {shown.map((p) => (
                <PortfolioTile key={p.id} post={p} you={profile?.handle ?? null} />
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
 * The creator's own tile: the shared PostTile, with phase 1b's delete button on it until Post
 * options replace it (v3a-2).
 */
function PortfolioTile({ post, you }: { post: MyPost; you: string | null }) {
  const qc = useQueryClient();
  const delFn = useServerFn(deletePost);
  const [confirming, setConfirming] = useState(false);
  const delMut = useMutation({
    mutationFn: () => delFn({ data: { post_id: post.id } }),
    onSuccess: (outcome) => {
      toast.success(deletedToast(outcome));
      qc.invalidateQueries({ queryKey: ["my-posts"] });
      qc.invalidateQueries({ queryKey: ["posts"] });
      if (outcome.booked) qc.invalidateQueries({ queryKey: ["collab", "bookings"] });
    },
    onError: (e: unknown) => toast.error(deleteErrorText(e)),
  });
  return (
    <>
      <PostTile
        post={post}
        action={
          <button
            type="button"
            aria-label="Delete post"
            onClick={() => setConfirming(true)}
            className="relative grid h-7 w-7 place-items-center rounded-full bg-background/70 text-foreground backdrop-blur-md transition before:absolute before:-inset-2.5 before:content-[''] active:scale-95"
          >
            {delMut.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
          </button>
        }
      />
      <DeletePostDialog
        open={confirming}
        post={post}
        you={you}
        onCancel={() => setConfirming(false)}
        onConfirm={() => {
          setConfirming(false);
          delMut.mutate();
        }}
      />
    </>
  );
}

/**
 * "Delete this post?" (AD-SPEC 2.4). Never refused: for a booked post it says what the delete does
 * to the booking (withdrawn and the slot reopens before approval; the brand keeps its copy after).
 * A live booking is checked with SokoSauti as the dialog opens (myPostBooking), since the grid's
 * review status can be older than the brand's review; when that fails the words hold either way.
 */
function DeletePostDialog({
  open,
  post,
  you,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  post: MyPost;
  you: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const live =
    !!post.booking &&
    post.booking.bookingState !== "refunded" &&
    post.booking.bookingState !== "cancelled";
  const checkFn = useServerFn(myPostBooking);
  const check = useQuery({
    queryKey: ["my-post-booking", post.id],
    queryFn: () => checkFn({ data: { post_id: post.id } }),
    enabled: open && live,
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
  const checking = live && check.isPending;
  const copy = check.data
    ? deleteDialogCopy(check.data.booking, you, new Date(), check.data.fresh)
    : deleteDialogCopy(post.booking, you, new Date(), !live);
  const body = checking ? `Checking this post with ${brandWord(post.booking!.brand)}…` : copy.body;
  return (
    <AlertDialog.Root open={open} onOpenChange={(o) => !o && onCancel()}>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="fixed inset-0 z-[110] bg-black/70 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0 motion-reduce:animate-none" />
        <AlertDialog.Content className="fixed inset-x-4 bottom-[max(1rem,env(safe-area-inset-bottom))] z-[120] mx-auto max-w-[440px] rounded-3xl bg-background p-5 shadow-2xl ring-1 ring-border focus:outline-none data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:slide-in-from-bottom-4 motion-reduce:animate-none">
          <AlertDialog.Title className="font-display text-[20px] font-bold leading-[26px] tracking-tight">
            {copy.title}
          </AlertDialog.Title>
          <AlertDialog.Description
            aria-live="polite"
            className="mt-2 flex items-start gap-2 text-[15px] leading-[22px] text-muted-foreground"
          >
            {checking && <Loader2 className="mt-[3px] h-4 w-4 shrink-0 animate-spin" />}
            <span>{body}</span>
          </AlertDialog.Description>
          <div className="mt-5 grid grid-cols-2 gap-2">
            <AlertDialog.Cancel className={BTN_SECONDARY}>{copy.cancel}</AlertDialog.Cancel>
            <AlertDialog.Action className={BTN_DANGER} disabled={checking} onClick={onConfirm}>
              {copy.confirm}
            </AlertDialog.Action>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
