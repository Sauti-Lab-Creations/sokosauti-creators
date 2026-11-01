// Draws Post options, the Delete sheet and Edit caption for whichever post a surface opened them
// for (postActions.ts). Mounted once by AppShell and by /videos, which has no AppShell. Delete and
// Edit caption close Post options (200 ms, a 120 ms fade on the low tier) and then open their own
// sheet, so each sheet has its own history entry and Back from it returns to the page.
import { useEffect, useRef } from "react";
import { useNavigate } from "@tanstack/react-router";
import { POST_MENU } from "@/components/create/flags";
import { useLowTier } from "@/components/create/shellUi";
import { track } from "@/lib/analytics/track";
import { DeletePostSheet } from "./DeletePostSheet";
import { EditCaptionSheet } from "./EditCaptionSheet";
import { PostOptionsSheet } from "./PostOptionsSheet";
import {
  closePostSheet,
  openDeleteSheet,
  openEditCaption,
  usePostSheet,
  type PostSheet,
} from "./postActions";
import { LEAVE_LOW_MS, LEAVE_MS, copyPostLink, sharePost } from "./usePostActions";

export function PostActionsHost() {
  const open = usePostSheet();
  const lowTier = useLowTier();
  const navigate = useNavigate();
  // Each sheet keeps its post while it animates out.
  const lastOptions = useRef<PostSheet | null>(null);
  const lastDelete = useRef<PostSheet | null>(null);
  const lastCaption = useRef<PostSheet | null>(null);
  // Edit caption starts afresh each time it opens.
  const captionSeq = useRef(0);
  if (open?.sheet === "options") lastOptions.current = open;
  if (open?.sheet === "delete") lastDelete.current = open;
  if (open?.sheet === "caption" && lastCaption.current !== open) {
    lastCaption.current = open;
    captionSeq.current += 1;
  }

  const surface = open?.sheet === "options" ? open.surface : null;
  const targetId = open?.target.id;
  useEffect(() => {
    if (surface) track("post_menu_open", { surface });
  }, [surface, targetId]);

  const pending = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The sheets belong to this page: when it goes (Back, a link), so do they, rather than opening
  // again over whichever page mounts the next host.
  useEffect(
    () => () => {
      clearTimeout(pending.current ?? undefined);
      closePostSheet();
    },
    [],
  );

  if (!POST_MENU) return null;
  const options = lastOptions.current;
  const del = lastDelete.current;
  return (
    <>
      {options && (
        <PostOptionsSheet
          open={open?.sheet === "options"}
          target={options.target}
          lowTier={lowTier}
          onClose={closePostSheet}
          onAction={(row, bookingId) => {
            const { target, surface: from } = options;
            if (row === "share") {
              void sharePost(target, from);
              closePostSheet();
            } else if (row === "copy") {
              void copyPostLink(target, from);
              closePostSheet();
            } else if (row === "collabs" || row === "delete" || row === "editCaption") {
              // After the sheet has left and its history entry is off, so the next page or sheet
              // pushes its own on top of the page.
              closePostSheet();
              clearTimeout(pending.current ?? undefined);
              pending.current = setTimeout(
                () =>
                  row === "delete"
                    ? openDeleteSheet(target, from)
                    : row === "editCaption"
                      ? openEditCaption(target, from)
                      : void navigate({
                          to: "/collaborations",
                          search: bookingId ? { booking: bookingId } : {},
                        }),
                lowTier ? LEAVE_LOW_MS : LEAVE_MS,
              );
            }
          }}
        />
      )}
      {lastCaption.current && (
        <EditCaptionSheet
          key={captionSeq.current}
          open={open?.sheet === "caption"}
          target={lastCaption.current.target}
          lowTier={lowTier}
          onClose={closePostSheet}
        />
      )}
      {del && (
        <DeletePostSheet
          open={open?.sheet === "delete"}
          target={del.target}
          lowTier={lowTier}
          onClose={closePostSheet}
        />
      )}
    </>
  );
}
