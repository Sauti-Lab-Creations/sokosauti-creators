// The launcher and the hidden picker inputs rendered to static markup (spec S1, S1-a to S1-f and
// S2), with the data hooks faked: the dialog's accessible name and reading order, every tile's
// spoken label, the signed-out card, the error card, the recovery banner, brand work from the
// bookings query, and the inputs' set-up.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Json } from "../../src/lib/collab.shared";
import { relayBooking, relayList } from "../collab/fixtures/collab";

const bookings = vi.hoisted(() => ({ data: undefined as unknown }));

vi.mock("@tanstack/react-query", () => ({
  useQuery: () => ({ data: bookings.data }),
  useQueryClient: () => ({ prefetchQuery: async () => {} }),
}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@/lib/collab.functions", () => ({ listBookings: () => {} }));
vi.mock("@/lib/posts.functions", () => ({ myProfile: () => {} }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
vi.mock("@/hooks/use-session", () => ({ useSession: () => ({ user: null, loading: false }) }));

const { LAUNCHER } = await import("../../src/components/create/createMachine");
const { Launcher } = await import("../../src/components/create/Launcher");
const { PickerInputs } = await import("../../src/components/create/PickerInputs");
const { ME } = await import("./fixtures");

type Props = Parameters<typeof Launcher>[0];

function render(over: Partial<Props> = {}): string {
  const props: Props = {
    show: true,
    state: LAUNCHER,
    covered: false,
    handingOff: false,
    exitMs: 200,
    me: { ...ME, isPremium: false },
    lowTier: false,
    onLeave: () => {},
    onChooseAnother: () => {},
    ...over,
  };
  return renderToStaticMarkup(createElement(Launcher, props));
}

afterEach(() => {
  bookings.data = undefined;
});

describe("the launcher", () => {
  it("is a modal dialog named by its title", () => {
    const html = render();
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('aria-labelledby="create-title"');
    expect(html).toMatch(/<h2 id="create-title" tabindex="-1"[^>]*>Create<\/h2>/);
    expect(html).toContain('aria-label="Close"');
  });

  it("offers Record, Take photo and Upload, in that reading order, with their spoken labels", () => {
    const html = render();
    const record = html.indexOf('aria-label="Record a video with your camera"');
    const photo = html.indexOf('aria-label="Take a photo with your camera"');
    const upload = html.indexOf('aria-label="Upload photos or a video"');
    expect(record).toBeGreaterThan(html.indexOf("create-title"));
    expect(photo).toBeGreaterThan(record);
    expect(upload).toBeGreaterThan(photo);
    expect(html).toContain("Film a video");
    expect(html).toContain("Photos or a video from your phone");
    expect(html).not.toContain("Allow");
  });

  it("signed out: one sign-in card instead of the tiles", () => {
    const html = render({ me: null });
    expect(html).toContain("Post on SokoSauti");
    expect(html).toContain("Sign in to share photos, videos and reels, and get booked by brands.");
    expect(html).toContain(">Sign in<");
    expect(html).not.toContain("Upload photos or a video");
  });

  it("the error card after a rejected pick is an alert with Choose another", () => {
    const html = render({ state: { ...LAUNCHER, card: { reason: "heic" } } });
    expect(html).toContain('role="alert"');
    expect(html).toContain("This photo is in HEIC format");
    expect(html).toContain("Choose another");
  });

  it("the recovery banner after the camera, with a Dismiss button", () => {
    const html = render({ state: { ...LAUNCHER, banner: "camera" } });
    expect(html).toContain(
      "Android closed SokoSauti while your camera was open. If your clip saved, tap Upload to find it.",
    );
    expect(html).toContain('aria-label="Dismiss"');
    expect(html.indexOf("Android closed")).toBeLessThan(html.indexOf("Record a video"));
  });

  it("the camera hint after two quick cancels", () => {
    const html = render({ state: { ...LAUNCHER, deniedHint: "record" } });
    expect(html).toContain("Camera didn&#x27;t open?");
  });

  it("covered by the composer, it leaves the accessibility tree", () => {
    expect(render({ covered: true })).toMatch(/<section[^>]*inert=""/);
    expect(render()).not.toMatch(/<section[^>]*inert=""/);
  });

  it("brand work: a Premium creator's owed booking, above the tiles", () => {
    const b = relayBooking(
      { status: "in_progress", deliverables_breakdown: { reel: { count: 2, unit_rate: 50 } } },
      { status: "funded", amount_usd: 100 },
      { business_name: "Safaricom" },
    );
    bookings.data = relayList(b) as Json;
    const html = render({ me: ME });
    const code = `SS-${String(b.id).slice(0, 8).toUpperCase()}`;
    expect(html).toContain("BRAND WORK");
    // Key `reel` is a Home video since 1 Nov 2026.
    expect(html).toContain("Video for Safaricom");
    expect(html).toContain(`${code} · 2 of 2 left`);
    expect(html).toContain(`aria-label="Video for Safaricom, campaign ${code}, 2 of 2 left"`);
    expect(html.indexOf("BRAND WORK")).toBeLessThan(html.indexOf("Record a video"));
  });

  it("no brand work without Premium, or before the bookings arrive", () => {
    bookings.data = relayList(
      relayBooking({ status: "in_progress" }, { status: "funded", amount_usd: 100 }),
    ) as Json;
    expect(render()).not.toContain("BRAND WORK");
    bookings.data = undefined;
    expect(render({ me: ME })).not.toContain("BRAND WORK");
  });
});

describe("the hidden picker inputs", () => {
  it("mounts one input per picker, out of the tab order and the accessibility tree", () => {
    const html = renderToStaticMarkup(createElement(PickerInputs));
    const inputs = html.match(/<input[^>]*>/g) ?? [];
    expect(inputs).toHaveLength(5);
    for (const input of inputs) {
      expect(input).toContain('type="file"');
      expect(input).toContain('class="sr-only"');
      expect(input).toContain('tabindex="-1"');
      expect(input).toContain('aria-hidden="true"');
    }
    expect(inputs[0]).toContain('accept="image/*,video/*"');
    expect(inputs[0]).toContain("multiple");
    expect(inputs.filter((i) => i.includes('capture="environment"'))).toHaveLength(2);
  });
});
