import { z } from "zod";

export type Json = string | number | boolean | null | { [key: string]: Json } | Json[];

export const PI_WALLET_RE = /^G[A-Z2-7]{55}$/;

const WalletSchema = z
  .string()
  .trim()
  .refine((value) => !value.startsWith("S"), {
    message: "That is a secret key — paste your public key (G...)",
  })
  .refine((value) => PI_WALLET_RE.test(value), {
    message: "Enter a valid Pi/Stellar public key (G… 56 characters)",
  });

export const RateCardSchema = z.object({
  photo_rate: z.number().nonnegative().nullable().optional(),
  reel_rate: z.number().nonnegative().nullable().optional(),
  video_rate: z.number().nonnegative().nullable().optional(),
  story_rate: z.number().nonnegative().nullable().optional(),
  post_rate: z.number().nonnegative().nullable().optional(),
  currency: z.literal("USD").optional(),
  pi_wallet_address: WalletSchema.nullable().optional(),
  pi_wallet_network: z.enum(["testnet", "mainnet"]).optional(),
});


export const StatusSchema = z.object({
  booking_id: z.string().uuid(),
  status: z.enum(["accepted", "declined", "in_progress", "completed"]),
});

export const PublishSchema = z.object({
  booking_id: z.string().uuid(),
  content_type: z.enum(["video", "reel", "photo", "post", "story"]),
  media_url: z.string().url(),
  caption: z.string().max(2200).optional(),
  thumbnail_url: z.string().url().optional(),
  brand_handle: z.string().optional(),
  creator_handle: z.string().optional(),
  title: z.string().max(140).optional(),
});

export const LinksListSchema = z.object({ booking_id: z.string().uuid() });

export const LinkSubmitSchema = z
  .object({
    booking_id: z.string().uuid(),
    platform: z.enum(["instagram", "tiktok", "story"]),
    url: z.string().url(),
  })
  .refine((value) => value.url.startsWith("https://"), {
    message: "Only https links are accepted",
  })
  .refine(
    (value) => {
      let host: string;
      try {
        host = new URL(value.url).hostname.replace(/^www\./, "");
      } catch {
        return false;
      }
      return value.platform === "tiktok"
        ? host === "tiktok.com" || host.endsWith(".tiktok.com")
        : host === "instagram.com" || host.endsWith(".instagram.com");
    },
    { message: "Link host does not match the selected platform" },
  );