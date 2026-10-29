// Delivering a live post to the brand (spec 5.2 "delivering"): the booking is checked again, then
// the relay is told through publishDeliverable. The one place the delivery is built and sent, for
// the first try, the silent retries and "Send again".
import type {
  CollabContext,
  DeliverableBlock,
  DeliverableType,
  PostKind,
} from "@/components/create/types";
import { UploadError } from "./errors";
import type { JobPaths } from "./uploadMachine";

/** checkDeliverable's answer (src/lib/collab.functions.ts). */
export type DeliverableCheck =
  | { ok: true }
  | { ok: false; reason: DeliverableBlock; message: string };

/** What publishDeliverable is sent (PublishSchema in src/lib/collab.shared.ts). */
export type DeliverablePayload = {
  booking_id: string;
  content_type: DeliverableType;
  media_url: string;
  thumbnail_url: string;
  caption?: string;
  title: string;
};

/** Everything a delivery needs from the job. */
export type Delivery = {
  collab: CollabContext;
  /** The final content_type (follows the kind, spec 4.3). */
  contentType: DeliverableType | null;
  kind: PostKind;
  paths: JobPaths;
  title: string;
  caption: string;
};

/** The server calls a delivery makes. */
export type DeliverDeps = {
  checkDeliverable(bookingId: string): Promise<DeliverableCheck>;
  publishDeliverable(payload: DeliverablePayload): Promise<unknown>;
  /** The public URL of a stored path. */
  publicUrl(path: string): string;
};

/**
 * The relay payload: the video for a Reel or Video, else the first photo, with the cover as the
 * thumbnail. Only the first carousel slide reaches the brand in P1.
 */
export function deliverablePayload(
  d: Delivery,
  publicUrl: (path: string) => string,
): DeliverablePayload {
  const cover = d.paths.cover ?? d.paths.slides[0] ?? "";
  const video = d.kind === "Reel" || d.kind === "Video";
  const primary = video ? (d.paths.media ?? cover) : cover;
  if (!primary) throw new UploadError("relay", "Nothing to deliver");
  const caption = d.caption.trim();
  return {
    booking_id: d.collab.bookingId,
    content_type: d.contentType ?? d.collab.contentType,
    media_url: publicUrl(primary),
    thumbnail_url: publicUrl(cover || primary),
    ...(caption ? { caption } : {}),
    title: d.title,
  };
}

/** Checks the booking again, then sends the post to the brand. Throws when either step fails. */
export async function deliverToBrand(d: Delivery, deps: DeliverDeps): Promise<void> {
  const check = await deps.checkDeliverable(d.collab.bookingId);
  if (!check.ok) throw new UploadError("relay", check.message);
  await deps.publishDeliverable(deliverablePayload(d, deps.publicUrl));
}
