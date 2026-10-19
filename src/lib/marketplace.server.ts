// Outbound push to the SokoSauti creator directory. Server-only.
// No-ops (with a warning) if MARKETPLACE_WEBHOOK_URL / _SECRET aren't set yet.

import type { SupabaseClient } from "@supabase/supabase-js";
import { listingGaps, listingGapsText } from "@/lib/billing/listing-readiness";

type MarketplaceEvent = "upserted" | "deleted";

async function hmacSha256Hex(secret: string, body: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(body));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

type PremiumRowLike = {
  plan: string | null;
  current_period_end: string | null;
} | null;

/**
 * What the SokoSauti creator directory is told about a creator's Premium, from the lifecycle
 * row only: Premium until the period ends, a scheduled move to Free included
 * (it still counts until then). premium_expires_at is the period end, so
 * SokoSauti's influencers_public hides the creator exactly when it passes,
 * with no push needed at expiry. Without a row the creator is not Premium:
 * the profile flags are never trusted here, and SokoSauti never shortens a
 * listing it was once told about.
 */
export function premiumMirror(
  row: PremiumRowLike,
  now: Date = new Date(),
): { is_premium: boolean; is_verified: boolean; premium_expires_at: string | null } {
  if (!row) return { is_premium: false, is_verified: false, premium_expires_at: null };
  const end = row.current_period_end;
  const endMs = end ? new Date(end).getTime() : NaN;
  const active = row.plan === "premium" && Number.isFinite(endMs) && endMs > now.getTime();
  return {
    is_premium: active,
    is_verified: active,
    premium_expires_at: end,
  };
}

async function loadCreatorPayload(creatorId: string) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data: p } = await supabaseAdmin
    .from("profiles")
    .select(
      "id,handle,display_name,bio,avatar_url,cover_url,instagram_handle,tiktok_handle,x_handle,instagram_followers,tiktok_followers,x_followers,niche,region,city,languages,availability_status",
    )
    .eq("id", creatorId)
    .maybeSingle();
  if (!p) return null;

  // premium_subscriptions is newer than some generated types; read untyped.
  const lifecycle = supabaseAdmin as unknown as SupabaseClient;
  const [{ count: followers }, { count: posts }, { data: premiumRow, error: premiumErr }] =
    await Promise.all([
      supabaseAdmin
        .from("follows")
        .select("follower_id", { count: "exact", head: true })
        .eq("following_id", creatorId),
      supabaseAdmin
        .from("posts")
        .select("id", { count: "exact", head: true })
        .eq("creator_id", creatorId),
      lifecycle
        .from("premium_subscriptions")
        .select("plan,current_period_end")
        .eq("user_id", creatorId)
        .eq("environment", "live")
        .maybeSingle(),
    ]);
  // A failed read must not delist anyone: push nothing rather than a false "not premium".
  if (premiumErr) throw new Error(`premium_subscriptions read failed: ${premiumErr.message}`);
  const premium = premiumMirror(premiumRow as PremiumRowLike);

  const platforms: Array<Record<string, unknown>> = [];
  if (p.instagram_handle) {
    platforms.push({
      platform: "instagram",
      handle: p.instagram_handle,
      followers: p.instagram_followers ?? null,
      profile_url: `https://instagram.com/${String(p.instagram_handle).replace(/^@/, "")}`,
      is_primary: false,
    });
  }
  if (p.tiktok_handle) {
    platforms.push({
      platform: "tiktok",
      handle: p.tiktok_handle,
      followers: p.tiktok_followers ?? null,
      profile_url: `https://www.tiktok.com/@${String(p.tiktok_handle).replace(/^@/, "")}`,
      is_primary: false,
    });
  }
  if (p.x_handle) {
    platforms.push({
      platform: "x",
      handle: p.x_handle,
      followers: p.x_followers ?? null,
      profile_url: `https://x.com/${String(p.x_handle).replace(/^@/, "")}`,
      is_primary: false,
    });
  }
  // Primary metric is SokoSauti followers; expose it as a synthetic platform too
  platforms.unshift({
    platform: "sokosauti",
    handle: `@${p.handle}`,
    followers: followers ?? 0,
    profile_url: `https://creators.sokosauti.com/c/${p.handle}`,
    is_primary: true,
  });

  return {
    external_id: p.id,
    display_name: p.display_name,
    bio: p.bio ?? "",
    avatar_url: p.avatar_url ?? null,
    cover_url: p.cover_url ?? null,
    banner_url: p.cover_url ?? null,
    is_verified: premium.is_verified,
    is_premium: premium.is_premium,
    premium_expires_at: premium.premium_expires_at,

    niche: p.niche ?? null,
    region: p.region ?? null,
    city: p.city ?? null,
    location_city: p.city ?? null,
    languages: (p.languages as string[] | null) ?? [],
    sokosauti_followers: followers ?? 0,
    sokosauti_posts: posts ?? 0,
    platforms,
    availability_status: (p as { availability_status?: string }).availability_status ?? "available",
  };
}

// Returns true when SokoSauti accepted the push. One initial try plus up to
// 3 retries with increasing waits; every attempt is logged.
export async function pushToMarketplace(creatorId: string, event: MarketplaceEvent): Promise<boolean> {
  const url = process.env.DIRECTORY_WEBHOOK_URL || process.env.MARKETPLACE_WEBHOOK_URL;
  const secret = process.env.DIRECTORY_WEBHOOK_SECRET || process.env.MARKETPLACE_WEBHOOK_SECRET;
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

  if (!url || !secret) {
    console.warn("[marketplace] MARKETPLACE_WEBHOOK_URL / _SECRET not set — skipping push");
    await supabaseAdmin.from("marketplace_sync_log").insert({
      creator_id: creatorId,
      event,
      status_code: 0,
      response_body: "skipped: webhook secrets not configured",
      attempt: 0,
      error: null,
    });
    return false;
  }

  let creator: Awaited<ReturnType<typeof loadCreatorPayload>>;
  try {
    creator = await loadCreatorPayload(creatorId);
  } catch (e: unknown) {
    console.error(`[marketplace] couldn't build the payload for ${creatorId} — skipping`, e);
    return false;
  }
  if (!creator && event !== "deleted") {
    console.warn(`[marketplace] creator ${creatorId} not found — skipping`);
    return false;
  }
  // SokoSauti lists only complete profiles: the listing-readiness rule the
  // Premium start gates use (the payload carries the listing fields under the
  // profile's own names). Every listing passes through here, so the rule holds
  // whatever came before: a field cleared while a checkout was open or after
  // upgrading, a Premium bought before the gate existed. Nothing is sent for
  // an incomplete profile, not even is_premium=false: SokoSauti never
  // unverifies or shortens a listing it has, so that would only copy the
  // blanks onto a live listing. The last complete listing stays as it is and
  // leaves the directory when its premium_expires_at passes; the first push
  // once the profile is complete again (any profile save) relists it with the
  // current period. No payment is ever refused over it.
  const held = event === "upserted" && creator ? listingGaps(creator) : [];
  if (held.length > 0) {
    console.warn(`[marketplace] listing for ${creatorId} held: profile incomplete — skipping`);
    await supabaseAdmin.from("marketplace_sync_log").insert({
      creator_id: creatorId,
      event,
      status_code: 0,
      response_body: `skipped: listing profile incomplete (${listingGapsText(held)})`,
      attempt: 0,
      error: null,
    });
    return false;
  }

  const body = JSON.stringify({
    event,
    timestamp: Date.now(),
    creator: creator ?? { external_id: creatorId },
  });
  const sig = await hmacSha256Hex(secret, body);

  const backoff = [1000, 3000, 9000];
  const maxAttempts = 4;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-SokoSauti-Signature": `sha256=${sig}`,
          "X-SokoSauti-Timestamp": String(Date.now()),
        },
        body,
      });
      const text = await res.text();
      await supabaseAdmin.from("marketplace_sync_log").insert({
        creator_id: creatorId,
        event,
        status_code: res.status,
        response_body: text.slice(0, 2000),
        attempt,
        error: res.ok ? null : `HTTP ${res.status}`,
      });
      if (res.ok) return true;
    } catch (e: unknown) {
      await supabaseAdmin.from("marketplace_sync_log").insert({
        creator_id: creatorId,
        event,
        status_code: null,
        response_body: null,
        attempt,
        error: e instanceof Error ? e.message : String(e),
      });
    }
    if (attempt < maxAttempts) await new Promise((r) => setTimeout(r, backoff[attempt - 1]));
  }
  console.error(`[marketplace] push ${event} for ${creatorId} failed after ${maxAttempts} attempts`);
  return false;
}
