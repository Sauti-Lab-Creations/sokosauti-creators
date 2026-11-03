// Opening a direct chat (security week 1, audit C-1 and C-2). Since migration 0027 no browser can
// create a conversation or add a member: this server code is the only way a chat starts. It runs the
// rule the app already shows (startDirectConversation, listStories' can_message): anyone may message a
// SokoSauti brand; a creator only by someone who follows them. Nobody messages themselves, a
// suspended account, or an account that is disabled or gone, and a suspended account messages nobody.
// Then it reuses the pair's direct chat or makes one with the service role: the conversation, then
// both members; a conversation whose members could not be written is deleted again. Two openings of
// one pair at once (a double tap, two tabs) each found no chat: migration 0027's
// one_direct_chat_per_pair refuses the second pair of members (23505, attack review ATK-C3), so the
// loser deletes its half-made chat and answers the winner's.
//
// There is no group creation (nothing in the app makes groups, owner Q19) and no title: a direct chat
// has no words of its own to moderate. Its messages go through sendMessage, which moderates and
// sanitises every one.
import type { SupabaseClient } from "@supabase/supabase-js";
import { UserFacingError } from "@/lib/userFacingError";

/** What the person reads when a chat isn't opened (user-safe: no supplier, setting or status). */
export const OPEN_CHAT_WORDS = {
  self: "You can't message yourself",
  follow: "Follow this creator to message them",
  unavailable: "You can't message this account",
  failed: "Couldn't start conversation",
} as const;

type Row = Record<string, unknown>;

function failed(tag: string, error: unknown): never {
  console.error(`[chat] ${tag}`, error);
  throw new UserFacingError(OPEN_CHAT_WORDS.failed, "unavailable");
}

/**
 * Whether `userId` may open a chat with `peerId`: the peer is a SokoSauti brand (`brand_identities`),
 * or `userId` follows the peer. Read with the service role; a failed read throws (never a yes).
 */
export async function mayMessage(
  admin: SupabaseClient,
  userId: string,
  peerId: string,
): Promise<boolean> {
  const brand = await admin
    .from("brand_identities")
    .select("user_id")
    .eq("user_id", peerId)
    .maybeSingle();
  if (brand.error) failed("brand check failed", brand.error);
  if (brand.data) return true;
  const follow = await admin
    .from("follows")
    .select("follower_id")
    .eq("follower_id", userId)
    .eq("following_id", peerId)
    .maybeSingle();
  if (follow.error) failed("follow check failed", follow.error);
  return !!follow.data;
}

/** The pair's existing direct chat, if any (read with the service role, the caller's id from the JWT). */
async function existingDirect(
  admin: SupabaseClient,
  userId: string,
  peerId: string,
): Promise<string | null> {
  const mine = await admin
    .from("conversation_participants")
    .select("conversation_id")
    .eq("user_id", userId);
  if (mine.error) failed("conversations read failed", mine.error);
  const ids = ((mine.data ?? []) as Row[]).map((r) => String(r.conversation_id));
  // In batches: a long id list in one GET would pass the gateway's URL limit.
  for (let i = 0; i < ids.length; i += 100) {
    const shared = await admin
      .from("conversation_participants")
      .select("conversation_id,conversation:conversations!inner(id,is_group)")
      .eq("user_id", peerId)
      .in("conversation_id", ids.slice(i, i + 100));
    if (shared.error) failed("shared conversations read failed", shared.error);
    const direct = ((shared.data ?? []) as Row[]).find(
      (r) => (r.conversation as { is_group?: boolean } | null)?.is_group === false,
    );
    if (direct) return String(direct.conversation_id);
  }
  return null;
}

/**
 * Opens (or reuses) the direct chat between the signed-in `userId` and `peerId`, after the rule.
 * `admin` is the service-role client; `userId` comes from the verified JWT, never from the request.
 */
export async function openDirectConversation(
  admin: SupabaseClient,
  userId: string,
  peerId: string,
): Promise<string> {
  if (peerId === userId) throw new UserFacingError(OPEN_CHAT_WORDS.self, "refused");

  const peer = await admin.from("profiles").select("id,disabled").eq("id", peerId).maybeSingle();
  if (peer.error) failed("peer read failed", peer.error);
  const peerRow = peer.data as { id?: string; disabled?: boolean } | null;
  if (!peerRow || peerRow.id !== peerId || peerRow.disabled) {
    throw new UserFacingError(OPEN_CHAT_WORDS.unavailable, "forbidden");
  }

  // A suspended caller is told so (refuseIfSuspended's sentence); a suspended peer reads like any
  // account that can't be messaged. A lookup that fails opens nothing.
  const { refuseIfSuspended, suspendedIdsStrict } = await import("@/lib/reports.server");
  await refuseIfSuspended(admin, userId);
  let suspended: Set<string>;
  try {
    suspended = await suspendedIdsStrict(admin, [peerId]);
  } catch (error) {
    failed("peer suspension check failed", error);
  }
  if (suspended.has(peerId)) throw new UserFacingError(OPEN_CHAT_WORDS.unavailable, "forbidden");

  if (!(await mayMessage(admin, userId, peerId))) {
    throw new UserFacingError(OPEN_CHAT_WORDS.follow, "forbidden");
  }

  const existing = await existingDirect(admin, userId, peerId);
  if (existing) return existing;

  const conv = await admin
    .from("conversations")
    .insert({ is_group: false, created_by: userId })
    .select("id")
    .single();
  const convId = (conv.data as { id?: string } | null)?.id;
  if (conv.error || !convId) failed("conversation insert failed", conv.error);

  const members = await admin.from("conversation_participants").insert([
    { conversation_id: convId, user_id: userId },
    { conversation_id: convId, user_id: peerId },
  ]);
  if (members.error) {
    // No half-made chat stays behind (its creator could still read it).
    const undo = await admin.from("conversations").delete().eq("id", convId);
    if (undo.error) console.error("[chat] half-made conversation not removed", convId, undo.error);
    // Another opening of the same pair got there first: answer its chat.
    if ((members.error as { code?: string }).code === "23505") {
      const winner = await existingDirect(admin, userId, peerId);
      if (winner) return winner;
    }
    failed("participants insert failed", members.error);
  }
  return convId;
}
