// Phase 1b's delete on the profile grid: the tile's 28 px trash button and its "Delete this post?"
// dialog (AD-SPEC 2.4), with sonner toasts. Kept only as the rollback for POST_MENU (create-v3 0.6):
// with the flag on, Post options and the Delete sheet replace it on every surface. Removed one
// release after v3a.
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Loader2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import * as AlertDialog from "@radix-ui/react-alert-dialog";
import { BTN_DANGER, BTN_SECONDARY } from "@/components/collab/ui";
import { PostTile } from "@/components/posts/PostTile";
import { brandWord, deleteDialogCopy, deleteErrorText, deletedToast } from "@/lib/bookedPostCopy";
import { deletePost, myPostBooking, type MyPost } from "@/lib/posts.functions";

/**
 * The creator's own tile with phase 1b's delete button on it (POST_MENU off).
 */
export function LegacyPortfolioTile({ post, you }: { post: MyPost; you: string | null }) {
  const qc = useQueryClient();
  const delFn = useServerFn(deletePost);
  const [confirming, setConfirming] = useState(false);
  const delMut = useMutation({
    // `adLicence`: the booking the dialog showed carries a licence the creator agreed to.
    mutationFn: (_shown: { adLicence: boolean }) => delFn({ data: { post_id: post.id } }),
    onSuccess: (outcome, shown) => {
      toast.success(deletedToast(outcome, new Date(), "Post", undefined, shown));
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
            {delMut.isPending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Trash2 className="h-3.5 w-3.5" />
            )}
          </button>
        }
      />
      <DeletePostDialog
        open={confirming}
        post={post}
        you={you}
        onCancel={() => setConfirming(false)}
        onConfirm={(shown) => {
          setConfirming(false);
          delMut.mutate(shown);
        }}
      />
    </>
  );
}

/**
 * "Delete this post?" (AD-SPEC 2.4). Never refused: for a booked post it says what the delete does
 * to the booking (withdrawn before approval; after it, the brand can still save and run the version
 * it approved, licence v2). A sent-back post can stay up: the changes go up as a new post.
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
  onConfirm: (shown: { adLicence: boolean }) => void;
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
  const shown = check.data ? check.data.booking : post.booking;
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
            <AlertDialog.Action
              className={BTN_DANGER}
              disabled={checking}
              onClick={() => onConfirm({ adLicence: !!shown?.adLicence })}
            >
              {copy.confirm}
            </AlertDialog.Action>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
