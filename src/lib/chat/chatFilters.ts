// The Chat list in memory (creators-social SPEC §5.1 and §5.2). The page asks
// `listConversations({ filter: "all" })` once and derives every chip from that one list, so the
// chips show counts with no extra request: Unread (anything unread), Brands (a direct chat with a
// SokoSauti brand), and Direct / Community, which appear only when the list holds a group (nothing
// in the app creates groups yet, owner Q19). Search looks at names, usernames, group titles and
// the last message, as before.
import type { ChatPeer } from "./types";

/** The fields of a `ConversationSummary` the list reads. */
export type ChatSummary = {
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

export type ChatFilter = "all" | "unread" | "brands" | "direct" | "community";

/** The other person in a direct chat; none in a group. */
export const chatPeer = (c: ChatSummary): ChatPeer | null =>
  c.is_group ? null : (c.peers[0] ?? null);

/** A direct chat with a SokoSauti brand. */
export const isBrandChat = (c: ChatSummary) => !!chatPeer(c)?.is_brand;

/**
 * The blue badge: a direct chat whose person is verified and Premium. A group never shows a
 * member's badge (it did: MAP 5.1 bug a).
 */
export function showsBadge(c: ChatSummary): boolean {
  const peer = chatPeer(c);
  return !!peer && peer.verified && peer.is_premium;
}

/** The row's name: the group's title, else the person's name, else their @handle. */
export function chatName(c: ChatSummary): string {
  if (c.is_group) return c.title?.trim() || "Community";
  const peer = chatPeer(c);
  return peer?.display_name?.trim() || (peer?.handle ? `@${peer.handle}` : "Creator");
}

export type ChatCounts = Record<ChatFilter, number>;

export function chatCounts(list: ChatSummary[]): ChatCounts {
  return {
    all: list.length,
    unread: list.filter((c) => c.unread > 0).length,
    brands: list.filter(isBrandChat).length,
    direct: list.filter((c) => !c.is_group).length,
    community: list.filter((c) => c.is_group).length,
  };
}

/** The chips to show: All, Unread, Brands; Direct and Community only once a group exists. */
export function chipsFor(list: ChatSummary[]): ChatFilter[] {
  const base: ChatFilter[] = ["all", "unread", "brands"];
  return list.some((c) => c.is_group) ? [...base, "direct", "community"] : base;
}

export function applyFilter(list: ChatSummary[], filter: ChatFilter): ChatSummary[] {
  switch (filter) {
    case "unread":
      return list.filter((c) => c.unread > 0);
    case "brands":
      return list.filter(isBrandChat);
    case "direct":
      return list.filter((c) => !c.is_group);
    case "community":
      return list.filter((c) => c.is_group);
    default:
      return list;
  }
}

/** Client-side search over names, usernames, group titles and the last message. */
export function searchChats(list: ChatSummary[], query: string): ChatSummary[] {
  const term = query.trim().toLowerCase();
  if (!term) return list;
  return list.filter((c) => {
    const names = c.peers.map((p) => `${p.display_name} ${p.handle} @${p.handle}`).join(" ");
    return `${c.title ?? ""} ${names} ${c.last_message ?? ""}`.toLowerCase().includes(term);
  });
}

export type LastLine =
  | { kind: "hello" }
  | { kind: "message"; text: string; you: boolean; sender: string | null };

/**
 * The row's second line: "You: " before your own last message (MAP 5.1 bug c), "{first name}: "
 * before someone else's in a group, "Say hello" when there is none.
 */
export function lastLine(c: ChatSummary, me: string | undefined): LastLine {
  if (c.last_message == null) return { kind: "hello" };
  const you = !!me && c.last_sender_id === me;
  let sender: string | null = null;
  if (!you && c.is_group && c.last_sender_id) {
    const p = c.peers.find((x) => x.id === c.last_sender_id);
    sender = p ? firstName(p.display_name || p.handle) : null;
  }
  return { kind: "message", text: c.last_message, you, sender };
}

/** The first word of a name ("Wanjiku Muthoni" → "Wanjiku"). */
export function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? name;
}

/**
 * A brand without a photo: two letters on one of six dark tints chosen from its name, the letters
 * light (every pair is at least 7:1, tests/chat/chatFilters.test.ts).
 */
export const MONOGRAM_TINTS: ReadonlyArray<readonly [bg: string, fg: string]> = [
  ["#1F3B33", "#CFE8DC"],
  ["#3A2418", "#F2D3BC"],
  ["#1E2A44", "#D3DEF5"],
  ["#3B1F33", "#F0D2E6"],
  ["#33301A", "#EDE6C2"],
  ["#2A2440", "#DCD6F2"],
];

export function monogram(name: string): { letters: string; bg: string; fg: string } {
  const words = name
    .replace(/^@/, "")
    .trim()
    .split(/[\s._-]+/)
    .filter(Boolean);
  const letters =
    words.length > 1 ? `${words[0]![0]}${words[1]![0]}` : (words[0] ?? "?").slice(0, 2);
  let hash = 0;
  for (const ch of name.toLowerCase()) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  const [bg, fg] = MONOGRAM_TINTS[hash % MONOGRAM_TINTS.length]!;
  return { letters: letters.toUpperCase(), bg, fg };
}
