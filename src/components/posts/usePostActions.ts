// What Post options and the Delete sheet do (create-v3 3.2, 3.5): share or copy the post's link, and
// everything after a delete. Every message goes through the RootSnackbar (never `sonner`).
//
// After a delete, in this order: every surface hears of it (`postDeleted`: an open post sheet
// closes, a grid tile starts leaving); the snackbar says what happened; upload jobs for the post are
// dismissed (so a "Send again" can't fail with "This post isn't yours to deliver"); the Posts count
// drops at once. When the tile has left (200 ms, or 120 ms on the low tier) the post comes out of
// every cached list and the lists, the profile and the bookings are fetched again.
import { useMemo } from "react";
import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { showSnack } from "@/components/create/snackStore";
import { useLowTier } from "@/components/create/shellUi";
import { useSession } from "@/hooks/use-session";
import { track } from "@/lib/analytics/track";
import type { DeleteOutcome } from "@/lib/booked-posts.server";
import type { CaptionEdited } from "@/lib/posts.server";
import { deletedToast, postKind, postNoun, type DeleteSheetCopy } from "@/lib/bookedPostCopy";
import { getPostManageInfo, type PostManageInfo } from "@/lib/posts.functions";
import { uploadActions } from "@/lib/upload/manager";
import { t } from "./copy";
import { postDeleted, postEdited } from "./postActions";
import { dropPost, patchPost, postLink, type PostSurface, type PostTarget } from "./postOptions";

/** How long a deleted post's tile takes to leave the grid (3.5 item 5). */
export const LEAVE_MS = 200;
export const LEAVE_LOW_MS = 120;

/** Copies `text`; where the Clipboard API is refused, through a hidden text field. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // An older WebView, or no permission: the old way.
  }
  try {
    const field = document.createElement("textarea");
    field.value = text;
    field.setAttribute("readonly", "");
    field.style.position = "fixed";
    field.style.opacity = "0";
    document.body.appendChild(field);
    field.select();
    const ok = document.execCommand("copy");
    field.remove();
    return ok;
  } catch {
    return false;
  }
}

/** Copy link: the post's link on the clipboard, and "Link copied". */
export async function copyPostLink(target: PostTarget, surface: PostSurface): Promise<void> {
  track("share", { surface });
  const ok = await copyText(postLink(window.location.origin, target));
  showSnack(ok ? t("options.copied") : t("options.copyFailed"));
}

/**
 * Share: the phone's share sheet with the post's link; where there is none, or it fails, the link
 * is copied instead. A cancelled share does nothing.
 */
export async function sharePost(target: PostTarget, surface: PostSurface): Promise<void> {
  const url = postLink(window.location.origin, target);
  if (typeof navigator.share === "function") {
    track("share", { surface });
    try {
      await navigator.share({ url });
      return;
    } catch (e) {
      if ((e as { name?: string })?.name === "AbortError") return;
    }
  }
  await copyPostLink(target, surface);
}

/** The queries a delete changes (3.5 item 1). */
function refetchAfterDelete(qc: QueryClient, target: PostTarget, outcome: DeleteOutcome): void {
  qc.setQueriesData({ queryKey: ["my-posts"] }, (d: unknown) => dropPost(d, target.id));
  qc.setQueriesData({ queryKey: ["posts"] }, (d: unknown) => dropPost(d, target.id));
  qc.removeQueries({ queryKey: ["post-manage", target.id] });
  const keys: unknown[][] = [
    ["my-posts"],
    ["posts"],
    ["my-profile"],
    ["my-profile-mini"],
    ["my-engagement"],
    ...(target.handle ? [["creator", target.handle]] : []),
    ...(outcome.booked || target.paid?.kind === "booked" ? [["collab", "bookings"]] : []),
  ];
  for (const queryKey of keys) void qc.invalidateQueries({ queryKey });
}

/**
 * The caches after Edit caption (3.7): every loaded list and the post's manage info get the new
 * caption and title at once. Home's feed is patched, not fetched again (a fresh load would re-rank
 * it under the creator); the owner's grid and profile are fetched again.
 */
function patchAfterCaption(qc: QueryClient, target: PostTarget, res: CaptionEdited): void {
  const patch = {
    caption: res.caption,
    title: res.title,
    ...(res.caption_edited_at ? { caption_edited_at: res.caption_edited_at } : {}),
  };
  postEdited(target.id, patch);
  qc.setQueriesData({ queryKey: ["posts"] }, (d: unknown) => patchPost(d, target.id, patch));
  qc.setQueriesData({ queryKey: ["my-posts"] }, (d: unknown) => patchPost(d, target.id, patch));
  qc.setQueriesData({ queryKey: ["post-manage", target.id] }, (d: unknown) =>
    d && typeof d === "object" && !("gone" in d) ? { ...d, caption: res.caption } : d,
  );
  if (target.handle) {
    qc.setQueriesData({ queryKey: ["creator", target.handle] }, (d: unknown) =>
      patchPost(d, target.id, patch),
    );
    void qc.invalidateQueries({ queryKey: ["creator", target.handle] });
  }
  void qc.invalidateQueries({ queryKey: ["my-posts"] });
}

export function usePostActions() {
  const qc = useQueryClient();
  const { user } = useSession();
  const lowTier = useLowTier();
  const uid = user?.id;
  return useMemo(
    () => ({
      /** Edit caption saved: every surface shows the new words, and "Caption updated". */
      afterCaptionEdit(target: PostTarget, res: CaptionEdited) {
        patchAfterCaption(qc, target, res);
        showSnack(t("caption.saved"));
        track("caption_edit", {});
      },
      /**
       * A delete went through (or the post was already gone). `shown` is what the sheet showed:
       * its case, and whether its booking carries a licence the creator agreed to (licence v2);
       * `startedAt` when Delete was tapped.
       */
      afterDelete(
        target: PostTarget,
        outcome: DeleteOutcome,
        shown: Pick<DeleteSheetCopy, "case" | "adLicence">,
        startedAt: number,
      ) {
        postDeleted(target.id);
        showSnack(
          !outcome.booked && outcome.gone
            ? t("delete.gone", { noun: postNoun(target) })
            : deletedToast(outcome, new Date(), postKind(target), shown.case, {
                adLicence: shown.adLicence,
              }),
        );
        for (const job of uploadActions.getJobs()) {
          if (job.postId === target.id) uploadActions.dismiss(job.id);
        }
        if (!(!outcome.booked && outcome.gone)) {
          qc.setQueryData(["my-profile", uid], (p: unknown) => {
            const prof = p as { postCount?: unknown } | undefined;
            return prof && typeof prof.postCount === "number"
              ? { ...prof, postCount: Math.max(0, prof.postCount - 1) }
              : p;
          });
        }
        setTimeout(
          () => refetchAfterDelete(qc, target, outcome),
          lowTier ? LEAVE_LOW_MS : LEAVE_MS,
        );
        track("delete_done", {
          case: shown.case,
          outcome: outcome.booked ? outcome.outcome : outcome.gone ? "gone" : "deleted",
          ms: Date.now() - startedAt,
        });
      },
    }),
    [qc, uid, lowTier],
  );
}

/** What the server knows about the post (counts, label, booking), asked for as a sheet opens. */
export function usePostManage(target: PostTarget | null, enabled: boolean) {
  const manageFn = useServerFn(getPostManageInfo);
  const id = target?.id ?? "";
  const query = useQuery({
    queryKey: ["post-manage", id],
    queryFn: () => manageFn({ data: { post_id: id } }),
    enabled: enabled && !!id,
    staleTime: 30_000,
    retry: false,
  });
  const info: PostManageInfo | null =
    query.data && !("gone" in query.data) ? (query.data as PostManageInfo) : null;
  return { info, loading: enabled && !!id && query.isPending };
}
