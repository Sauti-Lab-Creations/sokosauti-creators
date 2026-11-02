import { describe, expect, it } from "vitest";
import {
  MONOGRAM_TINTS,
  applyFilter,
  chatCounts,
  chatName,
  chipsFor,
  lastLine,
  monogram,
  searchChats,
  showsBadge,
  type ChatSummary,
} from "../../src/lib/chat/chatFilters";
import type { ChatPeer } from "../../src/lib/chat/types";

// The Chat list's chips are derived in memory from one "all" list (creators-social SPEC §5.1):
// All · Unread {n} · Brands {n}, and Direct / Community only once a group exists. Rows never show a
// group member's badge (MAP 5.1 bug a) and say "You:" before your own last message (bug c).

const peer = (id: string, extra: Partial<ChatPeer> = {}): ChatPeer => ({
  id,
  handle: id,
  display_name: id[0]!.toUpperCase() + id.slice(1),
  avatar_url: null,
  verified: false,
  is_premium: false,
  is_brand: false,
  ...extra,
});
const chat = (id: string, peers: ChatPeer[], extra: Partial<ChatSummary> = {}): ChatSummary => ({
  id,
  is_group: false,
  title: null,
  avatar_url: null,
  last_message_at: "2026-11-02T10:00:00Z",
  last_message: "Hi",
  last_sender_id: peers[0]?.id ?? null,
  unread: 0,
  peers,
  ...extra,
});

const BRAND = peer("threads", {
  display_name: "Nairobi Threads",
  is_brand: true,
  verified: true,
  is_premium: true,
});
const WANJIKU = peer("wanjiku", {
  display_name: "Wanjiku Muthoni",
  verified: true,
  is_premium: true,
});
const LEYLA = peer("leyla", { display_name: "Leyla Elkhishin", verified: true, is_premium: false });
const LIST = [
  chat("c1", [BRAND], { unread: 2 }),
  chat("c2", [WANJIKU], { unread: 4, last_message: "Are you free on Saturday?" }),
  chat("c3", [peer("soko", { is_brand: true })]),
  chat("c4", [peer("kilimani", { display_name: "Kilimani Coffee", is_brand: true })], {
    last_sender_id: "me",
    last_message: "Sent the rate card.",
  }),
  chat("c5", [LEYLA], { last_message: null, last_sender_id: null }),
];
const GROUP = chat("g1", [WANJIKU, LEYLA], {
  is_group: true,
  title: "Nairobi Creators Night Market",
  last_sender_id: "leyla",
  last_message: "see you all at 7",
});

describe("chips from one list", () => {
  it("counts unread chats and brand chats", () => {
    expect(chatCounts(LIST)).toMatchObject({ all: 5, unread: 2, brands: 3 });
  });

  it("filters in memory", () => {
    expect(applyFilter(LIST, "unread").map((c) => c.id)).toEqual(["c1", "c2"]);
    expect(applyFilter(LIST, "brands").map((c) => c.id)).toEqual(["c1", "c3", "c4"]);
    expect(applyFilter(LIST, "all")).toBe(LIST);
  });

  it("shows Direct and Community only once a group exists", () => {
    expect(chipsFor(LIST)).toEqual(["all", "unread", "brands"]);
    expect(chipsFor([...LIST, GROUP])).toEqual(["all", "unread", "brands", "direct", "community"]);
    const withGroup = [...LIST, GROUP];
    expect(applyFilter(withGroup, "community").map((c) => c.id)).toEqual(["g1"]);
    expect(applyFilter(withGroup, "direct")).toHaveLength(5);
    expect(chatCounts(withGroup)).toMatchObject({ direct: 5, community: 1 });
  });

  it("a group with a brand member is not a brand chat", () => {
    const g = chat("g2", [BRAND, WANJIKU], { is_group: true, title: "Shoot" });
    expect(applyFilter([g], "brands")).toEqual([]);
  });
});

describe("rows", () => {
  it("a group never shows a member's badge; a direct chat shows its person's when verified and Premium", () => {
    expect(showsBadge(GROUP)).toBe(false);
    expect(showsBadge(LIST[1]!)).toBe(true);
    expect(showsBadge(LIST[4]!)).toBe(false); // verified, not Premium
  });

  it("names: the group's title, the person's name, else their @handle", () => {
    expect(chatName(GROUP)).toBe("Nairobi Creators Night Market");
    expect(chatName(LIST[1]!)).toBe("Wanjiku Muthoni");
    expect(chatName(chat("x", [peer("solo", { display_name: "" })]))).toBe("@solo");
    expect(chatName(chat("y", [], { is_group: true, title: null }))).toBe("Community");
  });

  it('"You:" from last_sender_id, a first name in groups, "Say hello" with nothing yet', () => {
    expect(lastLine(LIST[3]!, "me")).toEqual({
      kind: "message",
      text: "Sent the rate card.",
      you: true,
      sender: null,
    });
    expect(lastLine(LIST[1]!, "me")).toMatchObject({ you: false, sender: null });
    expect(lastLine(GROUP, "me")).toMatchObject({ you: false, sender: "Leyla" });
    expect(lastLine(LIST[4]!, "me")).toEqual({ kind: "hello" });
  });

  it("search looks at names, usernames, titles and the last message", () => {
    expect(searchChats(LIST, "wanjiku").map((c) => c.id)).toEqual(["c2"]);
    expect(searchChats(LIST, "@kilimani").map((c) => c.id)).toEqual(["c4"]);
    expect(searchChats(LIST, "saturday").map((c) => c.id)).toEqual(["c2"]);
    expect(searchChats([GROUP], "night market").map((c) => c.id)).toEqual(["g1"]);
    expect(searchChats(LIST, "zebra")).toEqual([]);
    expect(searchChats(LIST, "  ")).toBe(LIST);
  });
});

describe("brand monograms", () => {
  it("two letters, the same tint for the same name", () => {
    expect(monogram("Nairobi Threads").letters).toBe("NT");
    expect(monogram("Kilimani Coffee").letters).toBe("KC");
    expect(monogram("kilimanicoffee").letters).toBe("KI");
    expect(monogram("Nairobi Threads")).toEqual(monogram("Nairobi Threads"));
  });

  it("every tint carries its letters at 7:1 or more", () => {
    const lum = (hex: string) => {
      const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
      const l = c.map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
      return 0.2126 * l[0]! + 0.7152 * l[1]! + 0.0722 * l[2]!;
    };
    for (const [bg, fg] of MONOGRAM_TINTS) {
      const ratio = (lum(fg) + 0.05) / (lum(bg) + 0.05);
      expect(ratio, `${fg} on ${bg}`).toBeGreaterThanOrEqual(7);
    }
  });
});
