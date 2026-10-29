// Outbound push to the SokoSauti creator directory. Server-only.
// No-ops (with a warning) if DIRECTORY_WEBHOOK_SECRET isn't set; see
// directory-webhook.server.ts.

import type { SupabaseClient } from "@supabase/supabase-js";
import { listingGaps, listingGapsText } from "@/lib/billing/listing-readiness";
import {
  SECRET_NOT_CONFIGURED,
  directorySecret,
  hmacSha256Hex,
} from "@/lib/directory-webhook.server";
import { sokosautiBaseUrl } from "@/lib/sokosauti-sync.server";

/**
 * upserted: list or update; deleted: the account is gone (account deletion); hidden: take the
 * listing down but keep the creator's bookings, rates and payout records (a moderator cleared the
 * profile or suspended the account; src/lib/reports.server.ts). A later "upserted" lists it again.
 */
type DirectoryEvent = "upserted" | "deleted" | "hidden";

/**
 * Why a listing is hidden, sent with "hidden": a suspended creator's bookings can't be funded on
 * SokoSauti; a creator whose profile was only cleared can still be paid.
 */
export type HiddenReason = "suspended" | "cleared";

// The listing endpoint, a route of the SokoSauti web app (its worker).
export const WORKER_LISTING_PATH = "/api/public/creators/directory-listing";

/** Where listings are pushed: the SokoSauti web app's listing route. */
export function listingUrl(): string {
  return `${sokosautiBaseUrl()}${WORKER_LISTING_PATH}`;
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
      "id,handle,display_name,bio,avatar_url,cover_url,x_handle,x_followers,niche,region,city,languages,availability_status",
    )
    .eq("id", creatorId)
    .maybeSingle();
  if (!p) return null;
  // A suspended account (src/lib/reports.server.ts) is never listed: no payload, so an "upserted"
  // push (a Premium renewal, a profile save) sends nothing. So too when that can't be checked.
  const { suspendedIdsStrict } = await import("@/lib/reports.server");
  try {
    const suspended = await suspendedIdsStrict(supabaseAdmin as unknown as SupabaseClient, [
      creatorId,
    ]);
    if (suspended.has(creatorId)) return null;
  } catch (e) {
    console.error(`[directory] suspension check failed for ${creatorId} — no payload`, e);
    return null;
  }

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
// 3 retries with increasing waits; every attempt is logged. With
// logCreatorId: false the log rows carry no creator_id: account deletion
// pushes "deleted" after the account's rows are gone, and must not write new
// rows keyed to it. `reason` goes with "hidden" only.
export async function pushToDirectory(
  creatorId: string,
  event: DirectoryEvent,
  opts: { logCreatorId?: boolean; reason?: HiddenReason } = {},
): Promise<boolean> {
  const url = listingUrl();
  const secret = directorySecret();
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const logCreatorId = opts.logCreatorId === false ? null : creatorId;

  if (!secret) {
    console.warn(`[directory] ${SECRET_NOT_CONFIGURED} — skipping push`);
    await supabaseAdmin.from("directory_sync_log").insert({
      creator_id: logCreatorId,
      event,
      status_code: 0,
      response_body: "skipped: webhook secrets not configured",
      attempt: 0,
      error: null,
    });
    return false;
  }

  // "hidden" names the creator only: nothing of the cleared or suspended profile is sent.
  let creator: Awaited<ReturnType<typeof loadCreatorPayload>> = null;
  if (event !== "hidden") {
    try {
      creator = await loadCreatorPayload(creatorId);
    } catch (e: unknown) {
      console.error(`[directory] couldn't build the payload for ${creatorId} — skipping`, e);
      return false;
    }
  }
  if (!creator && event === "upserted") {
    console.warn(`[directory] creator ${creatorId} not found — skipping`);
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
    console.warn(`[directory] listing for ${creatorId} held: profile incomplete — skipping`);
    await supabaseAdmin.from("directory_sync_log").insert({
      creator_id: logCreatorId,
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
    ...(event === "hidden" && opts.reason ? { reason: opts.reason } : {}),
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
      // An event SokoSauti doesn't know (a build that predates it) is answered 200 "ignored":
      // that is not a confirmation, and asking again won't change it.
      let ignored = false;
      try {
        ignored = res.ok && (JSON.parse(text) as { ignored?: unknown })?.ignored === true;
      } catch {
        /* not JSON: a plain 2xx */
      }
      await supabaseAdmin.from("directory_sync_log").insert({
        creator_id: logCreatorId,
        event,
        status_code: res.status,
        response_body: text.slice(0, 2000),
        attempt,
        error: ignored ? "ignored by SokoSauti" : res.ok ? null : `HTTP ${res.status}`,
      });
      if (ignored) return false;
      if (res.ok) return true;
    } catch (e: unknown) {
      await supabaseAdmin.from("directory_sync_log").insert({
        creator_id: logCreatorId,
        event,
        status_code: null,
        response_body: null,
        attempt,
        error: e instanceof Error ? e.message : String(e),
      });
    }
    if (attempt < maxAttempts) await new Promise((r) => setTimeout(r, backoff[attempt - 1]));
  }
  console.error(`[directory] push ${event} for ${creatorId} failed after ${maxAttempts} attempts`);
  return false;
}
