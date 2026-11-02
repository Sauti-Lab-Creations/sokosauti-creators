import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatPeer, StoryGroup } from "../../src/lib/chat/types";

// The stories tray as drawn (creators-social SPEC §6): your story is the first tile and the only
// one of yours (the owner's screenshot 04 had "Add story" and a second "@iam_ian" tile); with none
// it is "Add story"; people follow with anything new first; one tile per person, showing their
// latest story; Sharing… and Not shared take your slot. Rendered to static markup, data faked.

const state = vi.hoisted(() => ({ groups: [] as unknown[], me: "me" }));

vi.mock("@tanstack/react-query", () => ({
  useQuery: ({ queryKey }: { queryKey: unknown[] }) =>
    queryKey[0] === "stories"
      ? { data: state.groups, isLoading: false }
      : { data: { profile: { avatar_url: "/me.jpg", display_name: "Ian", handle: "iam_ian" } } },
  useQueryClient: () => ({ invalidateQueries: () => {} }),
}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@/hooks/use-session", () => ({
  useSession: () => ({ user: { id: state.me }, loading: false }),
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
vi.mock("@/lib/chat.functions", () => ({
  listStories: () => {},
  createStory: () => {},
  markStorySeen: () => {},
}));
vi.mock("@/lib/mediaValidation.functions", () => ({ validateUploadedMedia: () => {} }));
vi.mock("@/lib/posts.functions", () => ({ myProfile: () => {} }));
vi.mock("@/components/report/ReportSheet", () => ({ ReportSheet: () => null }));

const { StoryRail } = await import("../../src/components/chat/StoryRail");
const share = await import("../../src/components/chat/storyShare");
const { groupStories } = await import("../../src/lib/chat/storyOrder");

const peer = (id: string, display_name: string): ChatPeer => ({
  id,
  handle: id,
  display_name,
  avatar_url: `/av-${id}.jpg`,
  verified: false,
  is_premium: false,
  is_brand: false,
});
const PEOPLE = new Map([
  ["me", peer("me", "Ian")],
  ["wanjiku", peer("wanjiku", "Wanjiku Muthoni")],
  ["otieno", peer("otieno", "Otieno Baraka")],
  ["leyla", peer("leyla", "Leyla Elkhishin")],
]);
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const row = (id: string, user_id: string, min: number, media_type = "image") => ({
  id,
  user_id,
  media_url: `/s/${id}.${media_type === "video" ? "webm" : "jpg"}`,
  media_type,
  caption: null,
  created_at: ago(min),
});
const ROWS = [
  row("me1", "me", 120),
  row("me2", "me", 30),
  row("w1", "wanjiku", 40),
  row("w2", "wanjiku", 25),
  row("w3", "wanjiku", 10),
  row("o1", "otieno", 90, "video"),
  row("l1", "leyla", 300),
];
const groups = (rows = ROWS): StoryGroup[] =>
  groupStories(rows, { me: "me", profiles: PEOPLE, seen: new Set(["w1", "l1"]) });

const html = () => renderToStaticMarkup(createElement(StoryRail, { onOpen: () => {} }));
/** The tiles in order: each tile button's spoken name. */
const tiles = (markup: string) =>
  [
    ...markup.matchAll(/<li class="relative w-\[76px\][^"]*"><button[^>]*aria-label="([^"]+)"/g),
  ].map((m) => m[1]!.replace(/&#x27;/g, "'"));

beforeEach(() => {
  share.resetShareForTests();
  state.groups = groups();
  state.me = "me";
});

describe("the stories tray", () => {
  it("puts your story first, once, then unseen people, then seen ones", () => {
    const names = tiles(html());
    expect(names[0]).toMatch(/^Your story, 2 stories, latest 30 minutes ago$/);
    expect(names.slice(1)).toEqual([
      "Wanjiku Muthoni, 3 stories, 2 new",
      "Otieno Baraka, 1 story, 1 new, latest is a video",
      "Leyla Elkhishin, 1 story, seen",
    ]);
    expect(names.filter((n) => /Ian|Your story/.test(n))).toHaveLength(1);
  });

  it("never draws you twice, even when the list has your group twice or out of place", () => {
    const g = groups();
    state.groups = [g[1], g[0], g[2], { ...g[0] }, g[3]];
    const names = tiles(html());
    expect(names.filter((n) => n.startsWith("Your story"))).toHaveLength(1);
    expect(names.filter((n) => n.startsWith("Ian"))).toHaveLength(0);
    expect(names).toHaveLength(4);
  });

  it("shows each person's latest story, and your + to add another", () => {
    const markup = html();
    expect(markup).toContain('src="/s/me2.jpg"');
    expect(markup).toContain('src="/s/w3.jpg"');
    expect(markup).not.toContain('src="/s/w1.jpg"');
    // A video's first frame, never playing in the tray.
    expect(markup).toMatch(/<video src="\/s\/o1\.webm#t=0\.1"[^>]*preload="metadata"/);
    expect(markup).not.toMatch(/<video[^>]*autoplay/i);
    expect(markup).toContain('aria-label="Add another story"');
    expect(markup).toContain(">Your story<");
  });

  it("with no story of yours the first tile is Add story", () => {
    state.groups = groups(ROWS.filter((r) => r.user_id !== "me"));
    const markup = html();
    const names = tiles(markup);
    expect(names[0]).toBe("Add story");
    expect(names.slice(1).map((n) => n.split(",")[0])).toEqual([
      "Wanjiku Muthoni",
      "Otieno Baraka",
      "Leyla Elkhishin",
    ]);
    expect(markup).toContain('aria-label="Add to your story"');
    expect(markup).toContain('src="/me.jpg"');
  });

  it("with nobody's stories: Add story and the hint", () => {
    state.groups = [];
    const markup = html();
    expect(tiles(markup)).toEqual(["Add story"]);
    expect(markup).toContain(
      "Stories from people you follow or who follow you show here for 24 hours.",
    );
  });

  it("Sharing… and Not shared take your slot, and the + goes", async () => {
    let finish: (v?: unknown) => void = () => {};
    const sharing = share.shareStory(
      { file: new Blob(["x"]) as File, ext: "jpg", mediaType: "image", previewUrl: "/local.jpg" },
      "",
      {
        userId: "me",
        upload: () => new Promise((r) => (finish = r)),
        publicUrl: (p) => `/pub/${p}`,
        validate: async () => {},
        create: async () => {
          throw new Error("refused");
        },
        done: () => {},
      },
    );
    let markup = html();
    expect(tiles(markup)[0]).toMatch(/^Sharing to your story, \d+ percent$/);
    expect(markup).toContain(">Sharing…<");
    expect(markup).not.toContain('aria-label="Add another story"');
    finish();
    await sharing;
    markup = html();
    expect(tiles(markup)[0]).toBe("Your story wasn't shared. Try again or discard");
    expect(markup).toContain(">Not shared<");
    expect(tiles(markup).filter((n) => /Your story/.test(n))).toHaveLength(1);
  });
});

describe("sharing a story", () => {
  it("keeps today's checks and path", () => {
    expect(share.checkStoryFile({ name: "a.HEIC", size: 10 })).toEqual({
      ext: "heic",
      mediaType: "image",
    });
    expect(share.checkStoryFile({ name: "clip.mov", size: 10 })).toEqual({
      ext: "mov",
      mediaType: "video",
    });
    expect(share.checkStoryFile({ name: "doc.pdf", size: 10 })).toEqual({ error: "file.type" });
    expect(share.checkStoryFile({ name: "big.mp4", size: 41 * 1024 * 1024 })).toEqual({
      error: "file.size",
    });
    expect(share.storyPath("u1", "jpeg", 123)).toBe("u1/stories/123.jpg");
    expect(share.storyPath("u1", "webm", 123)).toBe("u1/stories/123.webm");
  });

  it("uploads, validates, then creates the story with its caption", async () => {
    const calls: unknown[] = [];
    const ok = await share.shareStory(
      { file: new Blob(["x"]) as File, ext: "png", mediaType: "image", previewUrl: "/l.png" },
      "Sunset over Diani",
      {
        userId: "me",
        upload: async (path) => void calls.push(["upload", path.replace(/\d+/, "N")]),
        publicUrl: (p) => `https://cdn/${p}`,
        validate: async (path) => void calls.push(["validate", path.replace(/\d+/, "N")]),
        create: async (input) =>
          void calls.push(["create", { ...input, media_url: input.media_url.replace(/\d+/, "N") }]),
        done: () => void calls.push(["done"]),
      },
    );
    expect(ok).toBe(true);
    expect(calls).toEqual([
      ["upload", "me/stories/N.png"],
      ["validate", "me/stories/N.png"],
      [
        "create",
        {
          media_url: "https://cdn/me/stories/N.png",
          media_type: "image",
          caption: "Sunset over Diani",
        },
      ],
      ["done"],
    ]);
  });
});

describe("a share belongs to the account that started it", () => {
  const failing = (userId: string, calls: string[]) => ({
    userId,
    upload: async (path: string) => void calls.push(`upload ${path.replace(/\d+/, "N")}`),
    publicUrl: (p: string) => `/pub/${p}`,
    validate: async () => {},
    create: async () => {
      throw new Error("refused");
    },
    done: () => {},
  });
  const pick = () => ({
    file: new Blob(["x"]) as File,
    ext: "jpg",
    mediaType: "image" as const,
    previewUrl: "/a-private.jpg",
  });

  it("another account on the same tab never sees, retries or publishes it", async () => {
    const calls: string[] = [];
    await share.shareStory(pick(), "A's caption", failing("me", calls));
    expect(html()).toContain(">Not shared<");

    // B (no story of their own) signs in on the same tab without a reload.
    state.me = "b";
    const markup = html();
    expect(tiles(markup)[0]).toBe("Add story");
    expect(markup).not.toContain(">Not shared<");
    expect(markup).not.toContain("/a-private.jpg");
    expect(await share.retryShare(failing("b", calls))).toBe(false);
    expect(calls).toEqual(["upload me/stories/N.jpg"]);
  });

  it("ends with the session: the file is forgotten and a share still running keeps no outcome", async () => {
    const calls: string[] = [];
    await share.shareStory(pick(), "", failing("me", calls));
    share.endShareSession();
    state.groups = [];
    expect(tiles(html())).toEqual(["Add story"]);
    expect(await share.retryShare(failing("me", calls))).toBe(false);

    let finish: (v?: unknown) => void = () => {};
    const running = share.shareStory(pick(), "", {
      ...failing("me", calls),
      upload: () => new Promise((r) => (finish = r)),
    });
    share.endShareSession();
    finish();
    expect(await running).toBe(false);
    expect(html()).not.toContain(">Not shared<");
    expect(calls).toEqual(["upload me/stories/N.jpg"]);
  });

  it("another account signing in ends it (the session watcher)", async () => {
    let tell: (id: string | null) => void = () => {};
    let stopped = false;
    await share.shareStory(pick(), "", {
      ...failing("me", []),
      watchSession: (cb) => {
        tell = cb;
        return () => void (stopped = true);
      },
    });
    tell("me");
    expect(html()).toContain(">Not shared<");
    tell("b");
    expect(html()).not.toContain(">Not shared<");
    expect(stopped).toBe(true);
    state.me = "me";
    expect(html()).not.toContain(">Not shared<");
  });
});
