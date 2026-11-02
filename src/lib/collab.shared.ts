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

/**
 * The brand sent the booking under a licence version that is no longer the newest in force
 * (bookings.list `ad_terms.current === false`, or SokoSauti's 409 licence_outdated): it can't be
 * agreed to, and the brand has to send it again. The server, which doesn't know the brand's name,
 * throws TERMS_OUTDATED(); Collabs shows it with the brand's name.
 */
export function TERMS_OUTDATED(brand?: string | null): string {
  return `${brand?.trim() || "The brand"} sent this booking with terms that have since changed. Ask them to send it again.`;
}

/** A licence version this build has no Accept sheet for (one SokoSauti added after this build). */
export const TERMS_UNSUPPORTED =
  "Close SokoSauti Creators and open it again to see this booking's terms.";

/**
 * "Accept and agree" from a sheet that showed another version's bullets than the booking's licence
 * (a tab with older JavaScript): refused here, so nothing reaches SokoSauti.
 */
export const SHEET_CHANGED =
  "The terms of this booking changed. Close the app and open it again to see them.";

const VERSION = /^v\d{1,3}$/;

export const StatusSchema = z
  .object({
    booking_id: z.string().uuid(),
    status: z.enum(["accepted", "declined", "in_progress", "completed"]),
    // "Accept and agree": the brand ad licence version the Accept sheet showed (bookings.list
    // ad_terms). SokoSauti records the creator's agreement only for that version (409
    // licence_changed otherwise), and only with accepted.
    ad_terms: z.string().regex(VERSION).optional(),
    // The version whose bullets the sheet showed (ACCEPT_BULLETS in src/lib/collab/acceptTerms.ts),
    // only with ad_terms. The server refuses an accept whose sheet wasn't the booking's version
    // (SHEET_CHANGED); a build older than licence v2 sends none, which counts as v1. Never sent on
    // to SokoSauti.
    ad_sheet: z.string().regex(VERSION).optional(),
  })
  .refine((d) => d.ad_terms === undefined || d.status === "accepted", {
    message: "ad_terms goes only with accepted",
    path: ["ad_terms"],
  })
  .refine((d) => d.ad_sheet === undefined || d.ad_terms !== undefined, {
    message: "ad_sheet goes only with ad_terms",
    path: ["ad_sheet"],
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
