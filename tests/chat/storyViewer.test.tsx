import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { ChatPeer, StoryGroup, StoryItem } from "../../src/lib/chat/types";

// The story viewer as drawn (creators-social SPEC §8): a full-screen dialog on black with the story
// whole (laid out at 9:16 until its file's size is known), the lane as a progressbar, Previous /
// Next as real buttons, a Pause button for screen readers, no native video controls. Someone
// else's story keeps Report story and offers Message only where a chat may be opened; your own
// shows the time left, Seen by, Add and Delete and never Report. Rendered to static markup.

const state = vi.hoisted(() => ({ viewers: undefined as unknown }));

vi.mock("@tanstack/react-query", () => ({
  useQuery: () => ({ data: state.viewers, isLoading: false, isError: false }),
  useQueryClient: () => ({ invalidateQueries: () => {} }),
}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({
    to,
    params,
    children,
    ...rest
  }: {
    to: string;
    params?: { handle?: string };
    children?: ReactNode;
  }) =>
    createElement(
      "a",
      { href: params?.handle ? to.replace("$handle", params.handle) : to, ...rest },
      children,
    ),
  useNavigate: () => () => {},
}));
vi.mock("@/lib/chat.functions", () => ({
  markStorySeen: () => {},
  deleteStory: () => {},
  startDirectConversation: () => {},
  listStoryViewers: () => {},
}));
vi.mock("@/components/report/ReportSheet", () => ({ ReportSheet: () => null }));

const { StoryViewer } = await import("../../src/components/chat/StoryViewer");

const HOUR = 3_600_000;
const at = (hoursAgo: number) => new Date(Date.now() - hoursAgo * HOUR).toISOString();
const peer = (id: string, display_name: string, more: Partial<ChatPeer> = {}): ChatPeer => ({
  id,
  handle: id,
  display_name,
  avatar_url: `/av-${id}.jpg`,
  verified: false,
  is_premium: false,
  is_brand: false,
  ...more,
});
const item = (id: string, hoursAgo: number, more: Partial<StoryItem> = {}): StoryItem => ({
  id,
  media_url: `/s/${id}.jpg`,
  media_type: "image",
  caption: null,
  created_at: at(hoursAgo),
  expires_at: at(hoursAgo - 24),
  seen: false,
  ...more,
});

const ME = peer("me", "Ian Kamau");
const WANJIKU = peer("wanjiku", "Wanjiku Muthoni", { verified: true, is_premium: true });
const ZAWADI = peer("zawadi", "Zawadi Njeri");
const THREADS = peer("threads", "Nairobi Threads", { is_brand: true });
const GROUPS: StoryGroup[] = [
  {
    user: ME,
    seen: true,
    can_message: false,
    stories: [
      item("o1", 2.2, { seen: true, viewer_count: 24 }),
      item("o2", 0.5, { seen: true, viewer_count: 0 }),
    ],
  },
  {
    user: WANJIKU,
    seen: false,
    can_message: true,
    stories: [
      item("w1", 5, { seen: true }),
      item("w2", 3.2, { caption: "Golden hour at the Maasai Market." }),
      item("w3", 1),
    ],
  },
  {
    user: ZAWADI,
    seen: true,
    can_message: false,
    stories: [item("z1", 8, { seen: true, media_type: "video", media_url: "/s/z1.mp4" })],
  },
  {
    user: THREADS,
    seen: false,
    can_message: true,
    stories: [item("t1", 2)],
  },
];

const html = (userId: string, index: number) =>
  renderToStaticMarkup(
    createElement(StoryViewer, {
      groups: GROUPS,
      me: "me",
      start: { userId, index },
      onClose: () => {},
    }),
  );

describe("someone else's story", () => {
  const out = html("wanjiku", 1);

  it("is a full-screen dialog named for the person, on black", () => {
    expect(out).toContain('role="dialog"');
    expect(out).toContain('aria-modal="true"');
    expect(out).toContain('aria-label="Stories by Wanjiku Muthoni"');
    expect(out).toMatch(/class="story-open fixed inset-0 z-\[70\]/);
    expect(out).toContain("background-color:#000000");
  });

  it("draws the story whole at 9:16 until its size is known, never covered or cut", () => {
    expect(out).toMatch(/<img[^>]*class="[^"]*object-contain/);
    expect(out).toContain("left:0;top:50px;width:360px;height:640px");
    // Only an avatar (data-avatar) may cover; the story never does.
    expect(out).not.toMatch(/<img src="\/s\/[^"]*"[^>]*object-cover/);
    expect(out.match(/object-cover/g)?.length).toBe(out.match(/data-avatar/g)?.length);
    expect(out).toContain('alt="Golden hour at the Maasai Market."');
    expect(out).toContain('draggable="false"');
  });

  it("has the lane as a progressbar, real Previous and Next buttons and a Pause button", () => {
    expect(out).toContain('role="progressbar"');
    expect(out).toContain('aria-valuetext="Story 2 of 3"');
    expect(out).toContain('aria-valuenow="2"');
    expect(out).toContain('aria-label="Previous story"');
    expect(out).toContain('aria-label="Next story"');
    expect(out).toMatch(
      /<button[^>]*aria-label="Pause"[^>]*class="sr-only focus-visible:not-sr-only/,
    );
    expect(out).toContain('aria-label="Close stories"');
  });

  it("keeps Report story and offers Message where a chat may be opened", () => {
    expect(out).toContain('aria-label="Report story"');
    expect(out).toContain('aria-label="Message Wanjiku Muthoni"');
    expect(out).toContain("Message Wanjiku<");
    expect(out).toContain('href="/c/wanjiku"');
    expect(out).toContain('aria-label="Wanjiku Muthoni, verified, @wanjiku. View profile"');
    expect(out).not.toContain("Delete story");
    expect(out).not.toContain("Seen by");
  });

  it("names a brand by its whole name on the pill, a person by their first", () => {
    const brand = html("threads", 0);
    expect(brand).toContain("Message Nairobi Threads<");
    expect(brand).not.toContain("Message Nairobi<");
    expect(brand).toContain('aria-label="Message Nairobi Threads"');
  });

  it("places no caption, glass or scrim before the story's size is known", () => {
    // Static markup is before any load: the caption comes with the picture, so it never jumps.
    expect(out).not.toContain("Golden hour at the Maasai Market.</p>");
    expect(out).not.toContain("story-glass line-clamp-3");
    expect(out).not.toContain("bg-[linear-gradient(rgb(0_0_0/0.55)");
  });

  it("offers no Message where startDirectConversation would refuse", () => {
    const zawadi = html("zawadi", 0);
    expect(zawadi).not.toContain("Message");
    expect(zawadi).toContain('aria-label="Report story"');
  });
});

describe("a video story", () => {
  const out = html("zawadi", 0);

  it("plays without native controls, with the voice-bar sound button", () => {
    expect(out).toMatch(/<video[^>]*playsinline/i);
    expect(out).not.toMatch(/<video[^>]*controls/);
    expect(out).toContain('aria-label="Sound on. Mute"');
    expect(out).toContain('aria-pressed="true"');
  });
});

describe("your own story", () => {
  it("shows the time left, Seen by, Add and Delete, and never Report", () => {
    state.viewers = {
      count: 24,
      viewers: [WANJIKU, ZAWADI].map((p) => ({ peer: p, seen_at: at(1) })),
    };
    const out = html("me", 0);
    expect(out).toContain('aria-label="Your story"');
    expect(out).toContain("2h · 22h left");
    expect(out).toContain('href="/account"');
    expect(out).toContain('aria-label="Seen by 24. See who viewed"');
    expect(out).toContain("Seen by 24");
    expect(out).toContain('aria-label="Add another story"');
    expect(out).toContain('aria-label="Delete story"');
    expect(out).not.toContain("Report story");
    expect(out).not.toContain("Message");
    state.viewers = undefined;
  });

  it("says No views yet, not as a button, before anyone has seen it", () => {
    const out = html("me", 1);
    expect(out).toContain("No views yet");
    expect(out).not.toContain("See who viewed");
    expect(out).toContain("30m · 23h left");
  });
});
