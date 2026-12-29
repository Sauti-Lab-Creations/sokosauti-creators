// The posting row, pill, Live card, JustPosted and rate nudge rendered to static markup (spec S13
// to S16), with the upload manager, router, queries and session faked: what each shows for a job,
// that the row and pill mark their thumbnails for the handoff flight, and that the pill steps aside
// while the row is on screen.
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Job } from "../../src/lib/upload/uploadMachine";

const state = vi.hoisted(() => ({
  jobs: [] as unknown[],
  rowVisible: false,
  query: {} as Record<string, unknown>,
  pathname: "/account",
}));

vi.mock("@/lib/android/haptics", () => ({ haptic: () => true }));
vi.mock("@/lib/upload/manager", () => ({
  useUploads: () => state.jobs,
  uploadActions: {
    onEvent: () => () => {},
    allowMobileData: () => {},
    sendAgain: () => {},
    releaseUrls: () => {},
  },
  liveQueryKeys: () => [],
}));
vi.mock("@/lib/upload/rowVisible", () => ({
  setPostingRowVisible: () => {},
  usePostingRowVisible: () => state.rowVisible,
}));
vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries: async () => {} }),
  useQuery: ({ queryKey }: { queryKey: unknown[] }) => {
    const data = state.query[String(queryKey[0]) + "/" + String(queryKey[1])];
    return { data, isSuccess: data !== undefined };
  },
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, children, className }: { to: string; children: ReactNode; className?: string }) =>
    createElement("a", { href: to, className }, children),
  useNavigate: () => () => Promise.resolve(),
  useLocation: () => ({ pathname: state.pathname }),
}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@/hooks/use-session", () => ({
  useSession: () => ({ user: { id: "u1" }, loading: false }),
}));
vi.mock("@/lib/posts.functions", () => ({ getPostById: () => null, myProfile: () => null }));
vi.mock("@/lib/collab.functions", () => ({ getRateCard: () => null }));
vi.mock("@/components/create/createStore", () => ({
  getCreateMe: () => null,
  useCreateActive: () => false,
  chooseAgain: () => {},
  editUpload: () => {},
}));
vi.mock("@/components/FeedPost", () => ({
  FeedPost: ({ post }: { post: { id: string; cover_url: string; caption: string } }) =>
    createElement("div", { "data-feed-post": post.id, "data-cover": post.cover_url }, post.caption),
}));

const { PostingRow } = await import("../../src/components/upload/PostingRow");
const { UploadPill } = await import("../../src/components/upload/UploadPill");
const { LiveCard } = await import("../../src/components/upload/LiveCard");
const { JustPosted } = await import("../../src/components/upload/JustPosted");
const { RateNudge } = await import("../../src/components/upload/RateNudge");
const { newJob } = await import("../../src/lib/upload/uploadMachine");
const { collab, draft, photo, video } = await import("../create/fixtures");

// Sizes are shown in decimal megabytes, as Android counts them.
const MB = 1_000_000;

function job(over: Partial<Job> = {}, d = draft({ kind: "Reel", media: [video()] })): Job {
  return {
    ...newJob({
      id: "j1",
      ownerId: "u1",
      draft: d,
      thumbUrl: "blob:thumb",
      wasFirstPost: false,
      creatorName: "Amina Wanjiru",
      now: 0,
    }),
    ...over,
  };
}

const html = (node: ReactNode) => renderToStaticMarkup(node as never);

beforeEach(() => {
  state.jobs = [];
  state.rowVisible = false;
  state.query = {};
  state.pathname = "/account";
});

describe("the posting row (S13)", () => {
  const up = job({
    status: "uploading",
    displayPct: 42,
    sentBytes: 12.4 * MB,
    totalBytes: 31 * MB,
  });

  it("shows the post, its megabytes and percentage, and marks its thumbnail for the flight", () => {
    const out = html(createElement(PostingRow, { job: up, onOpen: () => {} }));
    expect(out).toContain('data-upload-target="row"');
    expect(out).toContain('src="blob:thumb"');
    expect(out).toContain("Posting your video");
    expect(out).toContain("12.4 of 31 MB");
    expect(out).toContain("42%");
    expect(out).toContain('aria-label="Posting your video, 42 percent. Double-tap for details."');
    expect(out).toContain('role="status"');
    expect(out).toContain("transform:scaleX(0.42)");
  });

  it("offers Use data while it waits for Wi-Fi", () => {
    const out = html(
      createElement(PostingRow, { job: { ...up, status: "waiting_wifi" }, onOpen: () => {} }),
    );
    expect(out).toContain("Waiting for Wi-Fi · 31 MB");
    expect(out).toContain(">Use data</button>");
    expect(out).not.toContain("42%");
  });

  it("turns live: full bar, the check, the live title, no tap target", () => {
    const out = html(
      createElement(PostingRow, { job: { ...up, status: "live" }, onOpen: () => {} }),
    );
    expect(out).toContain("Your video is live");
    expect(out).toContain("transform:scaleX(1)");
    expect(out).toContain("text-success");
    expect(out).toContain("disabled");
  });

  it("a stopped post leads its subtitle with a red dot", () => {
    const out = html(
      createElement(PostingRow, { job: { ...up, status: "paused" }, onOpen: () => {} }),
    );
    expect(out).toContain("bg-destructive");
    expect(out).toContain("Post paused · tap to retry");
  });
});

describe("the pill (S14)", () => {
  it("shows the first post's ring and state, with its thumbnail marked for the flight", () => {
    state.jobs = [job({ status: "uploading", displayPct: 42 })];
    const out = html(createElement(UploadPill, { onOpen: () => {} }));
    expect(out).toContain('data-upload-target="pill"');
    expect(out).toContain("Posting · 42%");
    expect(out).toContain("var(--dock-h, 64px)");
    expect(out).toContain('stroke-dashoffset="58"');
  });

  it("steps aside while home's posting row is on screen", () => {
    state.jobs = [job({ status: "uploading", displayPct: 42 })];
    state.rowVisible = true;
    expect(html(createElement(UploadPill, { onOpen: () => {} }))).toBe("");
  });

  it("is gone when nothing is pending", () => {
    state.jobs = [job({ status: "live" })];
    expect(html(createElement(UploadPill, { onOpen: () => {} }))).toBe("");
  });

  it("says when the phone is offline", () => {
    state.jobs = [job({ status: "waiting_network", resume: "uploading" })];
    const out = html(createElement(UploadPill, { onOpen: () => {} }));
    expect(out).toContain("Waiting for connection");
    expect(out).toContain("lucide-cloud-off");
  });
});

describe("the Live card (S16-b)", () => {
  it("starts as the pill completing its ring", () => {
    const out = html(
      createElement(LiveCard, { job: job({ status: "live" }), lowTier: false, onDone: () => {} }),
    );
    expect(out).toContain("You&#x27;re live");
    expect(out).toContain('stroke-dashoffset="4"');
    expect(out).not.toContain('role="status"');
  });

  it("goes straight to the card on the low tier, with View", () => {
    const out = html(
      createElement(LiveCard, { job: job({ status: "live" }), lowTier: true, onDone: () => {} }),
    );
    expect(out).toContain('role="status"');
    expect(out).toContain("Your video is on the home feed");
    expect(out).toContain(">View</button>");
  });

  it("a delivery the brand didn't get offers Send again", () => {
    const unsent = job({
      status: "live_unsent",
      collab: collab(),
      post: { title: "t", caption: "" },
    });
    const out = html(createElement(LiveCard, { job: unsent, lowTier: false, onDone: () => {} }));
    expect(out).toContain("Posted, but not sent to Safaricom");
    expect(out).toContain(">Send again</button>");
  });

  it("stops short of the + button on home", () => {
    state.pathname = "/";
    const out = html(
      createElement(LiveCard, { job: job({ status: "live" }), lowTier: true, onDone: () => {} }),
    );
    expect(out).toContain("calc(100vw - 100px)");
  });
});

describe("JustPosted (S16-a)", () => {
  const profile = {
    profile: {
      id: "u1",
      handle: "amina",
      display_name: "Amina",
      verified: false,
      is_premium: false,
    },
  };

  it("shows the local post in the feed card until the server's copy arrives", () => {
    state.query["my-profile/u1"] = profile;
    const d = draft({ media: [photo({ previewUrl: "blob:p1" })], caption: "First one" });
    const out = html(
      createElement(JustPosted, {
        postId: d.id,
        job: job({ status: "live", postId: d.id }, d),
        onGone: () => {},
      }),
    );
    expect(out).toContain("JUST POSTED");
    expect(out).toContain(`data-feed-post="${d.id}"`);
    expect(out).toContain('data-cover="blob:p1"');
    expect(out).toContain("First one");
    expect(out).toContain("ring-primary/60");
  });

  it("switches to the server's copy", () => {
    state.query["my-profile/u1"] = profile;
    state.query["posts/just"] = {
      id: "p",
      type: "Photo",
      cover_url: "https://cdn/c.jpg",
      caption: "",
    };
    const out = html(createElement(JustPosted, { postId: "p", job: null, onGone: () => {} }));
    expect(out).toContain('data-cover="https://cdn/c.jpg"');
  });

  it("a reel (stored Video) gets the compact row to Reels", () => {
    const d = draft({ kind: "Video", media: [video()] });
    const out = html(
      createElement(JustPosted, {
        postId: d.id,
        job: job({ status: "live", kind: "Video" }, d),
        onGone: () => {},
      }),
    );
    expect(out).toContain("Your reel is live in Reels");
    expect(out).toContain(">View</button>");
    expect(out).not.toContain("data-feed-post");
  });
});

describe("the rate nudge (S16-a item 4)", () => {
  it("asks a Premium creator without a rate for the kind to set one", () => {
    state.query["collab/rates"] = { rates: { reel_rate: null, photo_rate: 40 } };
    const out = html(createElement(RateNudge, { kind: "Reel", isPremium: true }));
    expect(out).toContain("Brands can book you for videos. Set your video rate.");
    expect(out).toContain('href="/collaborations"');
    expect(out).toContain("Set rate");
  });

  it("stays away when the rate is set, or the creator isn't Premium", () => {
    state.query["collab/rates"] = { rates: { reel_rate: null, photo_rate: 40 } };
    expect(html(createElement(RateNudge, { kind: "Photo", isPremium: true }))).toBe("");
    expect(html(createElement(RateNudge, { kind: "Reel", isPremium: false }))).toBe("");
  });

  it("stays away until the rate card has loaded", () => {
    expect(html(createElement(RateNudge, { kind: "Reel", isPremium: true }))).toBe("");
  });
});
