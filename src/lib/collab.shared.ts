import { z } from "zod";

export type Json = string | number | boolean | null | { [key: string]: Json } | Json[];

export const RateCardSchema = z.object({
  photo_rate: z.number().nonnegative().nullable().optional(),
  reel_rate: z.number().nonnegative().nullable().optional(),
  video_rate: z.number().nonnegative().nullable().optional(),
  post_rate: z.number().nonnegative().nullable().optional(),
  currency: z.literal("USD").optional(),
});

/**
 * SokoSauti refused a one-tap accept of a booking that carries the brand ad licence (409
 * licence_required): Collabs reloads it and opens the Accept sheet.
 */
export const LICENCE_REQUIRED =
  "This booking has terms to agree to first. Check them, then accept.";

export const StatusSchema = z
  .object({
    booking_id: z.string().uuid(),
    status: z.enum(["accepted", "declined", "in_progress", "completed"]),
    // "Accept and agree": the brand ad licence version the Accept sheet showed (bookings.list
    // ad_terms). SokoSauti records the creator's agreement only for that version (409
    // licence_changed otherwise), and only with accepted.
    ad_terms: z
      .string()
      .regex(/^v\d{1,3}$/)
      .optional(),
  })
  .refine((d) => d.ad_terms === undefined || d.status === "accepted", {
    message: "ad_terms goes only with accepted",
    path: ["ad_terms"],
  });

export const PublishSchema = z.object({
  booking_id: z.string().uuid(),
  content_type: z.enum(["video", "reel", "photo", "post"]),
  media_url: z.string().url(),
  caption: z.string().max(2200).optional(),
  thumbnail_url: z.string().url().optional(),
  brand_handle: z.string().optional(),
  creator_handle: z.string().optional(),
  title: z.string().max(140).optional(),
  // The creators post this delivers (posts.id). The relay's v2 publish is idempotent on it, so a
  // retry after a lost answer never makes a second deliverable. With it, the server builds the
  // body from the caller's own post (collab.server.ts), not from the fields above.
  post_id: z.string().uuid().optional(),
});
