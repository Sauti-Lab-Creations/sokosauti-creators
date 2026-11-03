import type { SupabaseClient } from "@supabase/supabase-js";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { moderateText, sanitizeText } from "@/lib/moderation";
import { groupStories, type StoryRow } from "@/lib/chat/storyOrder";
import type { ChatPeer, StoryGroup } from "@/lib/chat/types";
import { MAX_MESSAGE_LENGTH } from "@/lib/chat/limits";
import { UserFacingError } from "@/lib/userFacingError";

export type { ChatPeer, StoryGroup, StoryItem } from "@/lib/chat/types";

export type ConversationSummary = {
  id: string;
  is_group: boolean;
  title: string | null;
  avatar_url: string | null;
  last_message_at: string;
  last_message: string | null;
  last_sender_id: string | null;
  unread: number;
  peers: ChatPeer[];
};

export type ChatMessage = {
  id: string;
  sender_id: string;
  body: string;
  created_at: string;
};

const PROFILE_COLS = "id,handle,display_name,avatar_url,verified,is_premium";

function toPeer(p: Record<string, unknown>): ChatPeer {
  return {
    id: String(p.id),
    handle: String(p.handle ?? ""),
    display_name: String(p.display_name ?? ""),
    avatar_url: (p.avatar_url as string | null) ?? null,
    verified: !!p.verified,
    is_premium: !!p.is_premium,
    is_brand: false,
  };
}

async function fetchPeers(
  supabase: { from: (t: string) => any },
  ids: string[],
): Promise<Map<string, ChatPeer>> {
  const unique = Array.from(new Set(ids.filter(Boolean)));
  if (!unique.length) return new Map();
  const { data } = await supabase.from("profiles").select(PROFILE_COLS).in("id", unique);
  return new Map(((data ?? []) as Record<string, unknown>[]).map((p) => [String(p.id), toPeer(p)]));
}

/**
 * Which of these accounts are SokoSauti brands (`brand_identities`, service role): the batched
 * `isBrandAccount`, one query for a whole list. A failed read names nobody a brand.
 */
async function brandIdsAmong(ids: string[]): Promise<Set<string>> {
  const unique = Array.from(new Set(ids.filter(Boolean)));
  if (!unique.length) return new Set();
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data } = await supabaseAdmin
      .from("brand_identities")
      .select("user_id")
      .in("user_id", unique);
    return new Set(((data ?? []) as { user_id: string }[]).map((r) => r.user_id));
  } catch (error) {
    console.error("[chat brandIdsAmong]", error);
    return new Set();
  }
}

/** Marks the brands among these people (`ChatPeer.is_brand`), in place. */
async function markBrands(peers: Iterable<ChatPeer>): Promise<void> {
  const list = Array.from(peers);
  const brands = await brandIdsAmong(list.map((p) => p.id));
  for (const p of list) p.is_brand = brands.has(p.id);
}

export const listConversations = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ filter: z.enum(["all", "unread", "direct", "community"]).default("all") }).parse(d ?? {}),
  )
  .handler(async ({ data, context }): Promise<ConversationSummary[]> => {
    const { supabase, userId } = context;

    const { data: mine, error } = await supabase
      .from("conversation_participants")
      .select("conversation_id,last_read_at")
      .eq("user_id", userId);
    if (error) {
      console.error("[chat] conversations read failed", error);
      throw new UserFacingError("Couldn't load conversations", "unavailable");
    }
    const ids = (mine ?? []).map((m) => m.conversation_id);
    if (!ids.length) return [];
    const readMap = new Map((mine ?? []).map((m) => [m.conversation_id, m.last_read_at]));

    let convQ = supabase
      .from("conversations")
      .select("id,is_group,title,avatar_url,last_message_at")
      .in("id", ids)
      .order("last_message_at", { ascending: false });
    if (data.filter === "direct") convQ = convQ.eq("is_group", false);
    if (data.filter === "community") convQ = convQ.eq("is_group", true);
    const { data: convs } = await convQ;
    const convIds = (convs ?? []).map((c) => c.id);
    if (!convIds.length) return [];

    const [{ data: parts }, { data: msgs }] = await Promise.all([
      supabase
        .from("conversation_participants")
        .select("conversation_id,user_id")
        .in("conversation_id", convIds),
      supabase
        .from("messages")
        .select("id,conversation_id,sender_id,body,created_at")
        .in("conversation_id", convIds)
        .order("created_at", { ascending: false })
        .limit(600),
    ]);

    const profileMap = await fetchPeers(supabase, ((parts ?? []) as Record<string, any>[]).map((r) => r.user_id));
    // Brand rows get a Brand tag and the Brands chip (creators-social SPEC §5.1, §11 item 5).
    profileMap.delete(userId);
    await markBrands(profileMap.values());
    const peersBy = new Map<string, ChatPeer[]>();
    for (const row of (parts ?? []) as Record<string, any>[]) {
      if (row.user_id === userId) continue;
      const peer = profileMap.get(row.user_id);
      const list = peersBy.get(row.conversation_id) ?? [];
      if (peer) list.push(peer);
      peersBy.set(row.conversation_id, list);
    }

    const lastBy = new Map<string, { body: string; sender_id: string }>();
    const unreadBy = new Map<string, number>();
    for (const m of (msgs ?? []) as Record<string, any>[]) {
      if (!lastBy.has(m.conversation_id)) lastBy.set(m.conversation_id, { body: m.body, sender_id: m.sender_id });
      const readAt = readMap.get(m.conversation_id);
      if (m.sender_id !== userId && readAt && new Date(m.created_at) > new Date(readAt)) {
        unreadBy.set(m.conversation_id, (unreadBy.get(m.conversation_id) ?? 0) + 1);
      }
    }

    const out: ConversationSummary[] = (convs ?? []).map((c) => ({
      id: c.id,
      is_group: !!c.is_group,
      title: c.title,
      avatar_url: c.avatar_url,
      last_message_at: c.last_message_at,
      last_message: lastBy.get(c.id)?.body ?? null,
      last_sender_id: lastBy.get(c.id)?.sender_id ?? null,
      unread: unreadBy.get(c.id) ?? 0,
      peers: peersBy.get(c.id) ?? [],
    }));

    return data.filter === "unread" ? out.filter((c) => c.unread > 0) : out;
  });

export const chatUnreadTotal = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ count: number }> => {
    const { supabase, userId } = context;
    const { data: mine } = await supabase
      .from("conversation_participants")
      .select("conversation_id,last_read_at")
      .eq("user_id", userId);
    if (!mine?.length) return { count: 0 };
    const { data: msgs } = await supabase
      .from("messages")
      .select("conversation_id,sender_id,created_at")
      .in(
        "conversation_id",
        mine.map((m) => m.conversation_id),
      )
      .neq("sender_id", userId)
      .order("created_at", { ascending: false })
      .limit(600);
    const readMap = new Map(mine.map((m) => [m.conversation_id, m.last_read_at]));
    const count = (msgs ?? []).filter((m) => {
      const readAt = readMap.get(m.conversation_id);
      return readAt ? new Date(m.created_at) > new Date(readAt) : true;
    }).length;
    return { count };
  });

export const getConversation = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ conversation_id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { data: conv } = await supabase
      .from("conversations")
      .select("id,is_group,title,avatar_url,last_message_at")
      .eq("id", data.conversation_id)
      .maybeSingle();
    if (!conv) throw new UserFacingError("Conversation not found", "not_found");

    const [{ data: parts }, { data: msgs }] = await Promise.all([
      supabase
        .from("conversation_participants")
        .select("user_id")
        .eq("conversation_id", data.conversation_id),
      supabase
        .from("messages")
        .select("id,sender_id,body,created_at")
        .eq("conversation_id", data.conversation_id)
        .order("created_at", { ascending: true })
        .limit(500),
    ]);

    const profileMap = await fetchPeers(supabase, ((parts ?? []) as Record<string, any>[]).map((p) => p.user_id));
    const peers = ((parts ?? []) as Record<string, any>[])
      .filter((p) => p.user_id !== userId)
      .map((p) => profileMap.get(p.user_id))
      .filter((p): p is ChatPeer => !!p);
    // A brand's thread says its messages also reach SokoSauti's inbox (SPEC §5.4).
    await markBrands(peers);

    return {
      id: conv.id,
      is_group: !!conv.is_group,
      title: conv.title as string | null,
      avatar_url: conv.avatar_url as string | null,
      peers,
      messages: (msgs ?? []) as ChatMessage[],
    };
  });

export const sendMessage = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        conversation_id: z.string().uuid(),
        body: z.string().trim().min(1).max(MAX_MESSAGE_LENGTH),
      })
      .parse(d),
  )
  .handler(async ({ data, context }): Promise<ChatMessage & { brand_sync_failed: boolean }> => {
    const { supabase, userId } = context;
    const body = sanitizeText(data.body);
    const verdict = moderateText(body);
    if (!verdict.ok) throw new UserFacingError(verdict.reason ?? "Message blocked", "invalid");

    const { data: row, error } = await supabase
      .from("messages")
      .insert({ conversation_id: data.conversation_id, sender_id: userId, body })
      .select("id,sender_id,body,created_at")
      .single();
    if (error) {
      console.error("[chat] message insert failed", error);
      throw new UserFacingError("Couldn't send message", "unavailable");
    }

    await supabase
      .from("conversations")
      .update({ last_message_at: row.created_at })
      .eq("id", data.conversation_id);

    // Brand threads are mirrored to the SokoSauti.com Inbox. The local save
    // remains authoritative and must not be lost when the remote inbox is down.
    let brandSyncFailed = false;
    try {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { data: participants } = await supabaseAdmin
        .from("conversation_participants")
        .select("user_id")
        .eq("conversation_id", data.conversation_id);
      const participantIds = (participants ?? []).map((participant) => participant.user_id);
      const { data: brands } = participantIds.length
        ? await supabaseAdmin
            .from("brand_identities")
            .select("user_id,sokosauti_brand_user_id")
            .in("user_id", participantIds)
        : { data: [] };
      const brand = brands?.[0];
      const otherId = brand ? participantIds.find((id) => id !== brand.user_id) : undefined;

      if (brand && otherId && !row.id.startsWith("ss:")) {
        const { data: otherProfile } = await supabaseAdmin
          .from("profiles")
          .select("id,display_name,handle,avatar_url")
          .eq("id", otherId)
          .maybeSingle();
        const avatar = otherProfile?.avatar_url;
        const { signedSokoSautiPost } = await import("@/lib/sokosauti-sync.server");
        const response = await signedSokoSautiPost("/api/public/creators/messages", {
          brand_user_id: brand.sokosauti_brand_user_id,
          thread_id: data.conversation_id,
          participant: {
            id: otherId,
            name: otherProfile?.display_name || otherProfile?.handle || "SokoSauti user",
            avatar_url: avatar && /^https?:\/\//.test(avatar) ? avatar : null,
            role: "user",
          },
          message: {
            id: row.id,
            body: row.body,
            sender: userId === brand.user_id ? "brand" : "participant",
            created_at: row.created_at,
            attachments: null,
          },
        }, 2);
        // 404 = brand not set up on the SokoSauti inbox; not a delivery failure.
        if (!response.ok && response.status !== 404) {
          const detail = (await response.text().catch(() => "")).slice(0, 300);
          throw new Error(`SokoSauti inbox returned ${response.status}: ${detail}`);
        }
      }
    } catch (error) {
      brandSyncFailed = true;
      console.error("[sendMessage brand sync]", error);
    }

    return { ...(row as ChatMessage), brand_sync_failed: brandSyncFailed };
  });

export const markConversationRead = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ conversation_id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    await supabase
      .from("conversation_participants")
      .update({ last_read_at: new Date().toISOString() })
      .eq("conversation_id", data.conversation_id)
      .eq("user_id", userId);
    return { ok: true };
  });

async function isBrandAccount(userId: string): Promise<boolean> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data } = await supabaseAdmin
    .from("brand_identities")
    .select("user_id")
    .eq("user_id", userId)
    .maybeSingle();
  return !!data;
}

// Public: tells the profile page whether anyone may DM this account.
export const getMessagingRule = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ peer_id: z.string().uuid() }).parse(d))
  .handler(async ({ data }): Promise<{ is_brand: boolean }> => ({
    is_brand: await isBrandAccount(data.peer_id),
  }));

// Opens (or creates) a direct conversation. Brands can be messaged by anyone;
// creators can only be messaged by their followers.
export const startDirectConversation = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ peer_id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }): Promise<{ conversation_id: string }> => {
    const { supabase, userId } = context;
    if (data.peer_id === userId) throw new UserFacingError("You can't message yourself", "refused");

    if (!(await isBrandAccount(data.peer_id))) {
      const { data: follow } = await supabase
        .from("follows")
        .select("follower_id")
        .eq("follower_id", userId)
        .eq("following_id", data.peer_id)
        .maybeSingle();
      if (!follow) throw new UserFacingError("Follow this creator to message them", "forbidden");
    }

    const { data: mine } = await supabase
      .from("conversation_participants")
      .select("conversation_id")
      .eq("user_id", userId);
    const myIds = (mine ?? []).map((m) => m.conversation_id);
    if (myIds.length) {
      const { data: shared } = await supabase
        .from("conversation_participants")
        .select("conversation_id,conversation:conversations!inner(id,is_group)")
        .eq("user_id", data.peer_id)
        .in("conversation_id", myIds);
      const existing = ((shared ?? []) as Record<string, any>[]).find((r) => r.conversation?.is_group === false);
      if (existing) return { conversation_id: existing.conversation_id };
    }

    const { data: conv, error } = await supabase
      .from("conversations")
      .insert({ is_group: false, created_by: userId })
      .select("id")
      .single();
    if (error || !conv) {
      console.error("[chat] conversation insert failed", error);
      throw new UserFacingError("Couldn't start conversation", "unavailable");
    }

    const { error: pErr } = await supabase.from("conversation_participants").insert([
      { conversation_id: conv.id, user_id: userId },
      { conversation_id: conv.id, user_id: data.peer_id },
    ]);
    if (pErr) {
      console.error("[chat] participants insert failed", pErr);
      throw new UserFacingError("Couldn't start conversation", "unavailable");
    }

    return { conversation_id: conv.id };
  });

export const listStories = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<StoryGroup[]> => {
    const { supabase, userId } = context;
    const { data } = await supabase
      .from("stories")
      .select("id,user_id,media_url,media_type,caption,created_at,expires_at")
      .gt("expires_at", new Date().toISOString())
      .order("created_at", { ascending: false })
      .limit(200);
    const rows = (data ?? []) as StoryRow[];
    if (!rows.length) return [];

    const storyIds = rows.map((r) => r.id);
    const ownIds = rows.filter((r) => r.user_id === userId).map((r) => r.id);
    const otherIds = Array.from(new Set(rows.map((r) => r.user_id).filter((id) => id !== userId)));

    // Views of your own live stories, your own view left out (RLS `story_views_select` lets a
    // story's owner read its views). One exact count per story: a select of the rows would stop at
    // PostgREST's 1,000-row cap and undercount a popular story. A failed count reads 0.
    const countViews = async (id: string) => {
      const { count } = await supabase
        .from("story_views")
        .select("story_id", { count: "exact", head: true })
        .eq("story_id", id)
        .neq("viewer_id", userId);
      return [id, count ?? 0] as const;
    };

    const [{ data: views }, profiles, { data: follows }, brands, viewerCounts] = await Promise.all([
      supabase
        .from("story_views")
        .select("story_id")
        .eq("viewer_id", userId)
        .in("story_id", storyIds),
      fetchPeers(
        supabase,
        rows.map((r) => r.user_id),
      ),
      // "Message {first}" shows only where a chat may be opened (startDirectConversation's rule):
      // a brand, or someone you follow. Two batched reads, not one per person.
      otherIds.length
        ? supabase
            .from("follows")
            .select("following_id")
            .eq("follower_id", userId)
            .in("following_id", otherIds)
        : Promise.resolve({ data: [] as { following_id: string }[] }),
      brandIdsAmong(otherIds),
      Promise.all(ownIds.map(countViews)).then((counts) => new Map(counts)),
    ]);

    for (const id of brands) {
      const p = profiles.get(id);
      if (p) p.is_brand = true;
    }
    const canMessage = new Set<string>([
      ...brands,
      ...((follows ?? []) as { following_id: string }[]).map((f) => f.following_id),
    ]);
    return groupStories(rows, {
      me: userId,
      profiles,
      seen: new Set(((views ?? []) as { story_id: string }[]).map((v) => v.story_id)),
      canMessage,
      viewerCounts,
    });
  });

export const createStory = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        media_url: z.string().min(1).max(2000),
        media_type: z.enum(["image", "video"]).default("image"),
        caption: z.string().max(300).optional(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const caption = data.caption ? sanitizeText(data.caption) : null;
    if (caption) {
      const verdict = moderateText(caption);
      if (!verdict.ok) throw new UserFacingError(verdict.reason ?? "Caption blocked", "invalid");
    }
    const { error } = await supabase.from("stories").insert({
      user_id: userId,
      media_url: data.media_url,
      media_type: data.media_type,
      caption,
    });
    if (error) {
      console.error("[chat] story insert failed", error);
      throw new UserFacingError("Couldn't publish story", "unavailable");
    }
    return { ok: true };
  });

export const markStorySeen = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ story_id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    // ON CONFLICT DO NOTHING: a repeat view needs no UPDATE policy (story_views has none), so it is
    // never refused; the first view is the one kept (creators-social SPEC §11 item 4).
    await supabase
      .from("story_views")
      .upsert(
        { story_id: data.story_id, viewer_id: userId },
        { onConflict: "story_id,viewer_id", ignoreDuplicates: true },
      );
    return { ok: true };
  });

// ---- your own story: who viewed it, and delete it (creators-social SPEC §8.4, §11 items 2-3) ----
// Both act on the caller's OWN live story only, and the server decides that, never the screen: the
// story is read with the caller's own client by its id AND `user_id = caller`, and its owner is
// checked again before anything else is read or changed. Someone else's story (which RLS
// `stories_select_connected` may well show the caller) answers exactly like a story that doesn't
// exist, and nothing of it is read or deleted. Same tables, same storage paths: no migration.

export type StoryViewerRow = { peer: ChatPeer; seen_at: string };
export type StoryViewers = { count: number; viewers: StoryViewerRow[] };

/** The most viewers listed, newest first; `count` is exact. */
export const STORY_VIEWERS_LIMIT = 200;

/** The caller's own live story, or null (gone, expired, or someone else's). Throws on a failed read. */
async function ownStory(
  supabase: SupabaseClient,
  userId: string,
  storyId: string,
): Promise<{ id: string; user_id: string; media_url: string } | null> {
  const { data, error } = await supabase
    .from("stories")
    .select("id,user_id,media_url")
    .eq("id", storyId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) {
    console.error("[chat] story read failed", error);
    throw new UserFacingError("Couldn't read the story", "unavailable");
  }
  const row = data as { id: string; user_id: string; media_url: string } | null;
  return row && row.id === storyId && row.user_id === userId ? row : null;
}

/**
 * Who viewed one of your stories (Q3: the list), your own view left out, newest first. Owner only
 * ("Story not found" otherwise, the same as no story); RLS `story_views_select` also limits the
 * rows to a story's owner.
 */
export const listStoryViewers = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ story_id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }): Promise<StoryViewers> => {
    const { supabase, userId } = context;
    const story = await ownStory(supabase, userId, data.story_id);
    if (!story) throw new UserFacingError("Story not found", "not_found");

    const [counted, listed] = await Promise.all([
      supabase
        .from("story_views")
        .select("story_id", { count: "exact", head: true })
        .eq("story_id", story.id)
        .neq("viewer_id", userId),
      supabase
        .from("story_views")
        .select("viewer_id,created_at")
        .eq("story_id", story.id)
        .neq("viewer_id", userId)
        .order("created_at", { ascending: false })
        .limit(STORY_VIEWERS_LIMIT),
    ]);
    if (counted.error || listed.error)
      throw new UserFacingError("Couldn't load who viewed your story", "unavailable");
    const rows = (listed.data ?? []) as { viewer_id: string; created_at: string }[];
    const peers = await fetchPeers(
      supabase,
      rows.map((r) => r.viewer_id),
    );
    const viewers: StoryViewerRow[] = [];
    for (const r of rows) {
      const peer = peers.get(r.viewer_id);
      if (peer && peer.id !== userId) viewers.push({ peer, seen_at: r.created_at });
    }
    return { count: Math.max(counted.count ?? 0, viewers.length), viewers };
  });

export type DeleteStoryResult =
  | { ok: true; file: "removed" | "queued" | "kept" | "failed" }
  | { ok: false; reason: "gone" | "refused" };

/** 0019's guard on a suspended account's own deletes (`reject_suspended_delete`, 42501). */
function suspendedRefusal(error: { code?: string; message?: string } | null): boolean {
  return !!error && (error.code === "42501" || /account_suspended/.test(error.message ?? ""));
}

/**
 * A path in the caller's own stories folder, as storyShare.ts names it (`<uid>/stories/<time>.<ext>`)
 * and nothing that could reach another folder.
 */
export function ownStoryPath(userId: string, path: string | null): path is string {
  if (!path || path.includes("..") || path.includes("//")) return false;
  const prefix = `${userId}/stories/`;
  return path.startsWith(prefix) && /^[\w.-]{1,200}$/.test(path.slice(prefix.length));
}

/**
 * Whether a report may still need this story's file (the post delete's rule, posts.server.ts
 * `heldPaths`): an open report about the story, or a report that isn't dismissed and lists the path
 * as evidence when it is open or for child safety. A report copies its evidence when it is made;
 * this keeps the file while that copy may still be running. Throws when it can't be read (the file
 * then stays: never the unsafe side).
 */
async function storyFileHeld(storyId: string, path: string): Promise<boolean> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const about = await supabaseAdmin
    .from("content_reports")
    .select("id")
    .eq("target_type", "story")
    .eq("target_id", storyId)
    .eq("status", "open")
    .limit(1);
  if (about.error) throw about.error;
  if ((about.data ?? []).length) return true;
  const listing = await supabaseAdmin
    .from("content_reports")
    .select("reason,status")
    .contains("evidence_paths", [path])
    .neq("status", "dismissed");
  if (listing.error) throw listing.error;
  return ((listing.data ?? []) as { reason: string; status: string }[]).some(
    (r) => r.reason === "child_safety" || r.status === "open",
  );
}

/**
 * Storage refused to remove a deleted story's file although no report holds it: the storage cleanup
 * worker removes it later (the post delete's queue, posts.server.ts `queueDeletedPostFiles`). Never
 * for a suspended account, or when that can't be checked: its files are evidence until the
 * suspension has copied them, and the worker doesn't ask. False when it wasn't queued.
 */
async function queueStoryFile(userId: string, path: string): Promise<boolean> {
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { PUBLIC_BUCKET, refuseIfSuspended } = await import("@/lib/reports.server");
    await refuseIfSuspended(supabaseAdmin as never, userId);
    const { error } = await supabaseAdmin
      .from("storage_cleanup_queue")
      .upsert([{ bucket_id: PUBLIC_BUCKET, path }], {
        onConflict: "bucket_id,path",
        ignoreDuplicates: true,
      });
    if (error) throw error;
    return true;
  } catch (e) {
    console.warn("[deleteStory] file not queued", path, e instanceof Error ? e.message : e);
    return false;
  }
}

/**
 * Deletes one of your stories (Q4: the row and its file). The row goes with the caller's own client
 * by id and owner (RLS `stories_delete_own`; its views go with it, ON DELETE CASCADE); a suspended
 * account is refused by 0019 ("refused"); someone else's story, or one already gone, answers "gone"
 * with nothing deleted. Then the file, only in the caller's own `<uid>/stories/` folder, with the
 * caller's client (`creator_media_delete_own`; 0019 refuses a suspended account), unless a report may
 * still need it ("kept"). A file storage refuses to remove goes to the storage cleanup queue
 * ("queued"); one whose holds can't be read, or that can't be queued, stays reachable by its URL like
 * an expired story's (Q5). A file never fails the delete.
 */
export const deleteStory = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ story_id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }): Promise<DeleteStoryResult> => {
    const { supabase, userId } = context;
    const story = await ownStory(supabase, userId, data.story_id);
    if (!story) return { ok: false, reason: "gone" };

    const { count, error } = await supabase
      .from("stories")
      .delete({ count: "exact" })
      .eq("id", story.id)
      .eq("user_id", userId);
    if (suspendedRefusal(error)) return { ok: false, reason: "refused" };
    if (error) {
      console.error("[chat] story delete failed", error);
      throw new UserFacingError("Couldn't delete the story", "unavailable");
    }
    if (count === 0) return { ok: false, reason: "gone" };

    const { PUBLIC_BUCKET, storagePath } = await import("@/lib/reports.server");
    const path = storagePath(story.media_url);
    if (!ownStoryPath(userId, path)) return { ok: true, file: "kept" };
    try {
      if (await storyFileHeld(story.id, path)) return { ok: true, file: "kept" };
      const removed = await supabase.storage.from(PUBLIC_BUCKET).remove([path]);
      if (removed.error) {
        console.warn("[deleteStory] remove refused", story.id, removed.error.message);
        return { ok: true, file: (await queueStoryFile(userId, path)) ? "queued" : "failed" };
      }
      return { ok: true, file: "removed" };
    } catch (e) {
      console.warn("[deleteStory] file kept", story.id, e instanceof Error ? e.message : e);
      return { ok: true, file: "failed" };
    }
  });
