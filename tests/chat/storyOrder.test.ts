import { describe, expect, it } from "vitest";
import {
  groupStories,
  latestStory,
  newCount,
  openAt,
  orderGroups,
  startIndex,
  stepPerson,
  stepStory,
  trayParts,
  type StoryRow,
} from "../../src/lib/chat/storyOrder";
import type { ChatPeer, StoryGroup } from "../../src/lib/chat/types";

// The stories tray's order and the viewer's path (creators-social SPEC §6.1, §8.3): your own story
// first and never twice (the owner's screenshot 04 showed "Add story" and a second "@iam_ian"
// tile), one tile per person, oldest-first playback from the first unseen story, unseen people
// before seen ones (newest first in each), next / previous person in tray order.

const NOW = Date.parse("2026-11-02T12:00:00Z");
const ago = (min: number) => new Date(NOW - min * 60_000).toISOString();
const peer = (id: string): ChatPeer => ({
  id,
  handle: id,
  display_name: id.toUpperCase(),
  avatar_url: null,
  verified: false,
  is_premium: false,
  is_brand: false,
});
const row = (id: string, user_id: string, min: number): StoryRow => ({
  id,
  user_id,
  media_url: `/m/${id}.jpg`,
  media_type: "image",
  caption: null,
  created_at: ago(min),
  expires_at: ago(min - 24 * 60),
});

const ME = "me";
const profiles = new Map(["me", "wanjiku", "otieno", "leyla", "kevo"].map((id) => [id, peer(id)]));
// The server's rows come newest first.
const ROWS = [
  row("w3", "wanjiku", 10),
  row("me2", "me", 30),
  row("w2", "wanjiku", 25),
  row("w1", "wanjiku", 40),
  row("o1", "otieno", 90),
  row("me1", "me", 120),
  row("l2", "leyla", 180),
  row("l1", "leyla", 200),
  row("k1", "kevo", 900),
].sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
const SEEN = new Set(["w1", "l1", "l2", "k1"]);

const grouped = () =>
  groupStories(ROWS, {
    me: ME,
    profiles,
    seen: SEEN,
    canMessage: new Set(["wanjiku"]),
    viewerCounts: new Map([["me1", 24]]),
  });

describe("groupStories", () => {
  it("makes one group per person, your own first, then unseen, then seen, newest first in each", () => {
    expect(grouped().map((g) => g.user.id)).toEqual(["me", "wanjiku", "otieno", "leyla", "kevo"]);
  });

  it("plays each person's stories oldest to newest", () => {
    const byId = Object.fromEntries(grouped().map((g) => [g.user.id, g.stories.map((s) => s.id)]));
    expect(byId.wanjiku).toEqual(["w1", "w2", "w3"]);
    expect(byId.me).toEqual(["me1", "me2"]);
    expect(byId.leyla).toEqual(["l1", "l2"]);
  });

  it("marks each story seen; your own are always seen and carry their viewer count", () => {
    const [own, wanjiku] = grouped();
    expect(own!.seen).toBe(true);
    expect(own!.stories.map((s) => [s.seen, s.viewer_count])).toEqual([
      [true, 24],
      [true, 0],
    ]);
    expect(wanjiku!.stories.map((s) => s.seen)).toEqual([true, false, false]);
    expect(wanjiku!.seen).toBe(false);
    expect(newCount(wanjiku!)).toBe(2);
    expect(latestStory(wanjiku!)!.id).toBe("w3");
  });

  it("says who may be messaged: only those the rule allows, never yourself", () => {
    const can = Object.fromEntries(grouped().map((g) => [g.user.id, g.can_message]));
    expect(can).toEqual({ me: false, wanjiku: true, otieno: false, leyla: false, kevo: false });
  });

  it("drops rows whose person isn't readable and a row listed twice", () => {
    const gs = groupStories([...ROWS, row("x1", "ghost", 5), ROWS[0]!], {
      me: ME,
      profiles,
      seen: SEEN,
    });
    expect(gs.some((g) => g.user.id === "ghost")).toBe(false);
    expect(gs.find((g) => g.user.id === "wanjiku")!.stories).toHaveLength(3);
  });
});

describe("the tray: your story first and never twice", () => {
  it("puts your group in your slot only", () => {
    const { own, others } = trayParts(grouped(), ME);
    expect(own!.user.id).toBe(ME);
    expect(others.map((g) => g.user.id)).toEqual(["wanjiku", "otieno", "leyla", "kevo"]);
    expect(others.some((g) => g.user.id === ME)).toBe(false);
  });

  it("never draws you twice, wherever the list puts you or however often", () => {
    const gs = grouped();
    const mine = gs[0]!;
    const messy: StoryGroup[] = [gs[2]!, mine, gs[1]!, { ...mine }, gs[3]!, gs[4]!];
    const { own, others } = trayParts(messy, ME);
    expect(own!.user.id).toBe(ME);
    expect(others.map((g) => g.user.id)).toEqual(["wanjiku", "otieno", "leyla", "kevo"]);
  });

  it("with no story of yours the slot is empty (Add story) and nobody else moves in", () => {
    const { own, others } = trayParts(grouped().slice(1), ME);
    expect(own).toBeNull();
    expect(others[0]!.user.id).toBe("wanjiku");
  });

  it("shows a person once even if their group came twice", () => {
    const gs = grouped();
    const { others } = trayParts([...gs, gs[1]!], ME);
    expect(others.filter((g) => g.user.id === "wanjiku")).toHaveLength(1);
  });

  it("orders unseen before seen, newest first, whatever order the list came in", () => {
    const gs = grouped();
    const shuffled = [gs[4]!, gs[3]!, gs[2]!, gs[1]!, gs[0]!];
    expect(orderGroups(shuffled, ME).map((g) => g.user.id)).toEqual([
      "me",
      "wanjiku",
      "otieno",
      "leyla",
      "kevo",
    ]);
  });
});

describe("where playback starts and how it moves", () => {
  const gs = grouped();
  const get = (id: string) => gs.find((g) => g.user.id === id)!;

  it("starts at the first unseen story; yours and fully seen people at the oldest", () => {
    expect(startIndex(get("wanjiku"), ME)).toBe(1);
    expect(startIndex(get("otieno"), ME)).toBe(0);
    expect(startIndex(get("leyla"), ME)).toBe(0);
    expect(startIndex(get("me"), ME)).toBe(0);
    expect(openAt(get("wanjiku"), ME)).toEqual({ userId: "wanjiku", index: 1 });
  });

  it("goes to the next person in tray order after a person's last story, at their first unseen", () => {
    expect(stepStory(gs, ME, { userId: "wanjiku", index: 1 }, 1)).toEqual({
      userId: "wanjiku",
      index: 2,
    });
    expect(stepStory(gs, ME, { userId: "wanjiku", index: 2 }, 1)).toEqual({
      userId: "otieno",
      index: 0,
    });
    expect(stepStory(gs, ME, { userId: "otieno", index: 0 }, 1)).toEqual({
      userId: "leyla",
      index: 0,
    });
  });

  it("closes after the last person", () => {
    expect(stepStory(gs, ME, { userId: "kevo", index: 0 }, 1)).toBeNull();
  });

  it("closes after your own last story and never steps into someone else's", () => {
    expect(stepStory(gs, ME, { userId: ME, index: 0 }, 1)).toEqual({ userId: ME, index: 1 });
    expect(stepStory(gs, ME, { userId: ME, index: 1 }, 1)).toBeNull();
    expect(stepStory(gs, ME, { userId: ME, index: 0 }, -1)).toEqual({ userId: ME, index: 0 });
    expect(stepPerson(gs, ME, ME, 1)).toBeNull();
  });

  it("goes back to the previous person's last story, and restarts the very first", () => {
    expect(stepStory(gs, ME, { userId: "otieno", index: 0 }, -1)).toEqual({
      userId: "wanjiku",
      index: 2,
    });
    expect(stepStory(gs, ME, { userId: "wanjiku", index: 0 }, -1)).toEqual({
      userId: "wanjiku",
      index: 0,
    });
  });

  it("moves a whole person at a time, null at the ends", () => {
    expect(stepPerson(gs, ME, "wanjiku", 1)).toEqual({ userId: "otieno", index: 0 });
    expect(stepPerson(gs, ME, "otieno", -1)).toEqual({ userId: "wanjiku", index: 1 });
    expect(stepPerson(gs, ME, "wanjiku", -1)).toBeNull();
    expect(stepPerson(gs, ME, "kevo", 1)).toBeNull();
  });
});
