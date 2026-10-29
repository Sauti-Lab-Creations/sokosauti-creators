// Creating a post: the handler behind createPost (src/lib/posts.functions.ts). Server-only.
//
// The phone makes the post's id (crypto.randomUUID()) when the composer opens and sends it with
// every retry, so a lost response on a weak network never makes a second post. The retry's insert
// fails with a unique violation (23505) on that id; when the existing row is the same creator's,
// the call answers { id, duplicate: true } and sends no mention notifications again. An id that
// belongs to another creator's post is an error.
//
// The insert names its columns one by one, so an input that is not a column (or a column this
// build does not write yet, like location before migration 0020 is applied) never reaches it.

import type { SupabaseClient } from "@supabase/supabase-js";

import { LOCATION_ENABLED } from "@/components/create/flags";
import { containsLink, sanitizeText } from "@/lib/moderation";
import type { CreatePostInput } from "@/lib/posts.functions";
import { MAX_LOCATION_LENGTH } from "@/lib/posts.shared";

/** What createPost answers. `duplicate` is set when the id had already been posted. */
export interface CreatedPost {
  id: string;
  duplicate?: boolean;
}

/**
 * The refusal for a link in any text field. The phone maps "Links aren't allowed" to
 * `moderation`.
 */
export const LINKS_NOT_ALLOWED =
  "Links aren't allowed in captions. Please remove URLs and try again.";

/** posts.location's CHECK (migration 0020) and CreateSchema's limit (src/lib/posts.shared.ts). */
export { MAX_LOCATION_LENGTH };

/** Postgres unique_violation. */
const UNIQUE_VIOLATION = "23505";

export interface CreatePostDeps {
  /** Writes the mention notifications (service role). Loaded only when someone is mentioned. */
  admin?: SupabaseClient;
}

/**
 * Inserts the creator's post with their own client (RLS and the suspension triggers apply), then
 * notifies the creators it mentions. `data` is createPost's parsed input.
 */
export async function createPostForUser(
  supabase: SupabaseClient,
  userId: string,
  data: CreatePostInput,
  deps: CreatePostDeps = {},
): Promise<CreatedPost> {
  const location = data.location ?? null;
  // Spam gate: no links in the title, caption, brand or location. This IS surfaced.
  if (
    containsLink(data.title) ||
    containsLink(data.caption) ||
    containsLink(data.collab_brand) ||
    containsLink(location)
  ) {
    throw new Error(LINKS_NOT_ALLOWED);
  }
  // Silent sanitization for sexual and adult terms: the post still ships, with the offending
  // words scrubbed to ***.
  const row = {
    ...(data.id ? { id: data.id } : {}),
    type: data.type,
    title: sanitizeText(data.title),
    caption: sanitizeText(data.caption),
    category: data.category,
    industry: data.industry,
    is_hd: data.is_hd,
    cover_url: data.cover_url,
    media_url: data.media_url,
    trailer_url: data.trailer_url,
    slides: data.slides,
    collab_brand: sanitizeText(data.collab_brand),
    video_normalized: data.type !== "Video" && data.type !== "Reel" ? true : data.video_normalized,
    creator_id: userId,
    // A scrubbed word can come out longer than it went in, so the CHECK's limit is kept here too.
    ...(LOCATION_ENABLED
      ? { location: location ? sanitizeText(location).slice(0, MAX_LOCATION_LENGTH) : null }
      : {}),
  };
  const { data: inserted, error } = await supabase.from("posts").insert(row).select("id").single();
  if (error) {
    if (error.code === UNIQUE_VIOLATION && data.id) {
      const { data: existing } = await supabase
        .from("posts")
        .select("id,creator_id")
        .eq("id", data.id)
        .maybeSingle();
      if ((existing as { creator_id?: string } | null)?.creator_id === userId) {
        return { id: data.id, duplicate: true };
      }
    }
    throw error;
  }
  const id = (inserted as { id: string }).id;

  // Notify tagged creators (@handle mentions) in the caption or title.
  try {
    const text = `${data.caption ?? ""}\n${data.title ?? ""}`;
    const handles = Array.from(
      new Set(Array.from(text.matchAll(/@([A-Za-z0-9_.]{2,32})/g)).map((m) => m[1]!.toLowerCase())),
    );
    if (handles.length > 0) {
      const { data: mentioned } = await supabase
        .from("profiles")
        .select("id,handle")
        .in("handle", handles);
      const targets = ((mentioned ?? []) as Array<{ id: string }>).filter((p) => p.id !== userId);
      if (targets.length > 0) {
        const preview = (data.caption || data.title || "").slice(0, 140);
        const admin =
          deps.admin ?? (await import("@/integrations/supabase/client.server")).supabaseAdmin;
        await admin.from("notifications").insert(
          targets.map((p) => ({
            user_id: p.id,
            actor_id: userId,
            type: "mention",
            post_id: id,
            body: preview,
          })),
        );
      }
    }
  } catch (e) {
    console.error("mention notify failed", e);
  }

  return { id };
}
