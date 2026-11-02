// The Accept sheet (AD-SPEC 2.4, phase 2; licence v2, LICENCE-V2.md C1, C2 and C6): bookings.list's
// ad_terms parsed, the sheet only for an invite that carries a licence the creator hasn't agreed to
// (otherwise the old one-tap accept stays), its bullets by the booking's licence version (v1's kept
// word for word), "Accept and agree" sending the version it showed with booking.update_status, and
// SokoSauti's 409 licence_changed and licence_outdated turned into words.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  ACCEPT_BULLETS,
  acceptSheetView,
  brandWordOf,
  needsAgreement,
  termsMissing,
  termsOutdated,
  termsUnsupported,
  type AcceptSheetView,
} from "../../src/lib/collab/acceptTerms";
import { deliverablesSentence } from "../../src/lib/collab/format";
import { adTermsOf, asBookings, type Booking } from "../../src/lib/collab/model";
import {
  SHEET_CHANGED,
  StatusSchema,
  TERMS_OUTDATED,
  TERMS_UNSUPPORTED,
} from "../../src/lib/collab.shared";

vi.mock("@radix-ui/react-dialog", async () => {
  const React = await import("react");
  const pass = ({ children }: { children?: React.ReactNode }) =>
    React.createElement(React.Fragment, null, children);
  const tag =
    (t: string) =>
    ({ children, ...p }: Record<string, unknown> & { children?: React.ReactNode }) =>
      React.createElement(t, p, children);
  return {
    Root: ({ open, children }: { open: boolean; children?: React.ReactNode }) =>
      open ? React.createElement(React.Fragment, null, children) : null,
    Portal: pass,
    Overlay: tag("div"),
    Content: tag("div"),
    Title: tag("h2"),
    Description: tag("p"),
    Close: tag("button"),
  };
});

const { AcceptSheet } = await import("../../src/components/collab/AcceptSheet");

// Licence v1 as SokoSauti keeps it (drizzle/ad-licence/v1.sql there), never reworded here.
const V1 =
  "When you accept a booking on SokoSauti, you agree that the brand that booked you may run each post you deliver for that booking as an ad on SokoSauti Creators (the Home feed and the Videos feed only), once the brand approves the post and you have been paid for the booking. It may do so for 12 months from the later of the approval and the payment. The ad always shows your username and the words “Paid partnership”. The brand can't change your post or its caption, download it, use it anywhere else or pass this right to anyone. This continues if you delete the post. It ends early if SokoSauti removes the content for breaking its rules, if your account is suspended or deleted, or if the brand is refunded for the booking. This licence is not exclusive: you keep ownership of your work, and you can work with any other brand.";

// Licence v2 as SokoSauti keeps it (drizzle/ad-licence/v2.sql there, AD_LICENCE_V2): four
// paragraphs, 1,495 characters.
const V2 =
  "By accepting a booking, you agree to this licence with the brand that booked you. Each post you deliver is yours, labelled “Paid partnership” with the brand's name and your username, and only you decide whether it stays up.\n\n" +
  "If the brand asks for changes, you can post a new version; the earlier one stays up unless you delete it. The brand can never approve, save or run a version it sent back, and SokoSauti keeps no copy of it for the brand.\n\n" +
  "Once the brand approves a post, it can save the photos or video in its Ad Manager (SokoSauti holds them privately). After you receive your payout, it can run them as its own ad on the SokoSauti Creators Home and Videos feeds, for 12 months from the approval or the payout, whichever is later. The ad shows your photos or video unedited, so people may recognise you, with the brand's name, “Ad”, the brand's text and a “Visit advertiser” button. SokoSauti never adds your username, caption or “Paid partnership”. The text can't name you or claim you said something you didn't. SokoSauti reviews every ad; the brand is responsible for its text.\n\n" +
  "The brand may not edit or download the photos or video, use them anywhere else or pass this right on. This licence continues if you delete your post. It ends early if SokoSauti removes the content for breaking its rules, if your account is suspended or deleted (running ads stop within 30 days), or if the brand is refunded. It isn't exclusive: you keep ownership of your work and can work with any brand.";

/** The owner's screenshot's booking (30 Oct 2026): @support books @iam_ian for 1 reel, $1,000. */
function supportBooking(terms: Record<string, unknown>, brand: Record<string, unknown> = {}) {
  return booking({
    brand: {
      user_id: "c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1",
      username: "support",
      business_name: "SokoSauti Support",
      logo_url: null,
      profile_handle: "support",
      ...brand,
    },
    brand_name: "SokoSauti Support",
    currency: "USD",
    budget: 1000,
    agreed_amount: 1000,
    deliverables_breakdown: { reel: { count: 1, unit_rate: 1000 } },
    ad_terms: { months: 12, creator_accepted_at: null, ...terms },
  });
}

function sheet(b: Booking, you = "iam_ian"): AcceptSheetView {
  if (!needsAgreement(b)) throw new Error("expected terms");
  const v = acceptSheetView(b, you);
  if (!v) throw new Error("expected a sheet");
  return v;
}

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();

function booking(over: Record<string, unknown> = {}): Booking {
  return asBookings({
    bookings: [
      {
        id: "11111111-1111-4111-8111-111111111111",
        brand_user_id: "c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1",
        brand_name: "Kilimo Fresh Ltd",
        brand: {
          user_id: "c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1",
          username: "kilimofresh",
          business_name: "Kilimo Fresh Ltd",
          logo_url: null,
        },
        brief: "Harvest week",
        budget: 12000,
        agreed_amount: 12000,
        currency: "KES",
        agreed_to_rate_card: true,
        deliverables_breakdown: {
          reel: { count: 2, unit_rate: 5000 },
          photo: { count: 1, unit_rate: 2000 },
        },
        status: "pending",
        created_at: "2026-10-30T08:00:00Z",
        ad_terms: { version: "v1", months: 12, summary: V1, creator_accepted_at: null },
        ...over,
      },
    ],
  })[0]!;
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("bookings.list's ad_terms", () => {
  it("keeps a licence SokoSauti sent, and drops anything that isn't one", () => {
    expect(
      adTermsOf({ version: "v1", months: 12, summary: V1, creator_accepted_at: null }),
    ).toEqual({
      version: "v1",
      months: 12,
      summary: V1,
      creatorAcceptedAt: null,
      current: null,
    });
    for (const bad of [
      null,
      "v1",
      [],
      { version: "1", months: 12, summary: V1 },
      { version: "v1", months: 0, summary: V1 },
      { version: "v1", months: 12.5, summary: V1 },
      { version: "v1", months: 12, summary: "too short" },
      { version: "v1", months: 12, summary: "x".repeat(1501) },
    ]) {
      expect(adTermsOf(bad as never)).toBeNull();
    }
    expect(booking({ ad_terms: null }).ad_terms).toBeNull();
    expect(booking({ ad_terms: undefined }).ad_terms).toBeNull();
  });

  it("never one-taps an invite that carries a licence whose terms didn't arrive", () => {
    // SokoSauti's licence read failed (ad_terms_unavailable), or terms that didn't parse beside the
    // booking's own licence version: neither the sheet nor the one-tap accept.
    for (const raw of [{ ad_terms_unavailable: true }, { ad_licence_version: "v1" }]) {
      const b = { ...booking({ ad_terms: null }), ...raw };
      expect(needsAgreement(b)).toBe(false);
      expect(termsMissing(b)).toBe(true);
    }
    expect(
      termsMissing({
        ...booking({ ad_terms: { version: "v1", months: 0 } }),
        ad_licence_version: "v1",
      }),
    ).toBe(true);
    // A booking without a licence, one with its terms, or one no longer pending: as before.
    expect(termsMissing(booking({ ad_terms: null }))).toBe(false);
    expect(termsMissing({ ...booking(), ad_licence_version: "v1" })).toBe(false);
    expect(
      termsMissing({
        ...booking({ ad_terms: null, status: "accepted" }),
        ad_licence_version: "v1",
      }),
    ).toBe(false);
  });

  it("opens the sheet only for an invite with a licence the creator hasn't agreed to", () => {
    expect(needsAgreement(booking())).toBe(true);
    // An older SokoSauti, or a booking sent before the licence: the old one-tap accept.
    expect(needsAgreement(booking({ ad_terms: null }))).toBe(false);
    expect(needsAgreement(booking({ status: "accepted" }))).toBe(false);
    expect(
      needsAgreement(
        booking({
          ad_terms: {
            version: "v1",
            months: 12,
            summary: V1,
            creator_accepted_at: "2026-10-30T09:00:00Z",
          },
        }),
      ),
    ).toBe(false);
  });
});

describe("the sheet's words (AD-SPEC 2.4)", () => {
  it("v1: says what the creator makes, the label, the licence in plain words and that they stay free", () => {
    // The bullets the one creator who agreed to v1 saw (the owner's test booking), kept word for word.
    const v = sheet(booking(), "amina_creates");
    expect(v.title).toBe("Accept @kilimofresh's booking?");
    expect(v.bullets.map((x) => x.text)).toEqual([
      "You'll make 1 photo and 2 videos for KSh\u00a012,000.",
      "Each post shows “Paid partnership” with @kilimofresh × @amina_creates.",
      "If @kilimofresh approves a post, SokoSauti keeps a copy for them. After you're paid they can run it as an ad on SokoSauti Creators for 12 months, credited to you, even if you delete the post. You still own your work.",
      "You can work with any other brand, including @kilimofresh's competitors.",
    ]);
    expect(v.licence).toEqual({ version: "v1", text: V1 });
  });

  it("names a brand with no username by its business name, without an @", () => {
    const b = booking({
      brand: { user_id: "x", username: null, business_name: "Java House", logo_url: null },
    });
    const v = sheet(b, "amina_creates");
    expect(v.title).toBe("Accept Java House's booking?");
    expect(v.bullets[1]!.text).toBe(
      "Each post shows “Paid partnership” with Java House × @amina_creates.",
    );
  });

  it("falls back to the brand when nobody is named, and the posts when nothing is listed", () => {
    const b = booking({
      brand: null,
      brand_name: "Brand",
      deliverables_breakdown: null,
      agreed_amount: null,
      budget: 0,
    });
    const v = sheet(b, "amina_creates");
    expect(v.title).toBe("Accept this booking?");
    expect(v.bullets[0]!.text).toBe("You'll make the posts in this booking.");
    expect(v.bullets[3]!.text).toBe(
      "You can work with any other brand, including their competitors.",
    );
  });

  it("follows the licence's months", () => {
    const b = booking({
      ad_terms: { version: "v2", months: 6, summary: V1, creator_accepted_at: null },
    });
    expect(sheet(b, "amina_creates").bullets.find((x) => x.key === "ads")!.text).toContain(
      "for 6 months from your payout or their approval, whichever is later",
    );
    expect(sheet(booking(), "amina_creates").bullets[2]!.text).toContain("for 12 months, credited");
  });

  it("joins the deliverables for a sentence", () => {
    // Key `reel` is a Home video, key `video` a Reels-tab reel (owner, 1 Nov 2026).
    expect(deliverablesSentence({ reel: { count: 2, unit_rate: 1 } })).toBe("2 videos");
    expect(
      deliverablesSentence({
        photo: { count: 1, unit_rate: 1 },
        reel: { count: 2, unit_rate: 1 },
        video: { count: 1, unit_rate: 1 },
      }),
    ).toBe("1 photo, 2 videos and 1 reel");
    expect(deliverablesSentence(null)).toBeNull();
  });
});

describe("licence v2's bullets (LICENCE-V2.md C1)", () => {
  it("the five bullets for @support × @iam_ian: 1 video (key reel), $1,000, 12 months", () => {
    const v = sheet(supportBooking({ version: "v2", summary: V2 }));
    expect(v.title).toBe("Accept @support's booking?");
    expect(v.bullets).toEqual([
      { key: "make", text: "You'll make 1 video for $1,000." },
      {
        key: "label",
        text: "Each post is yours, labelled “Paid partnership” with @support × @iam_ian. Only you decide if it stays up.",
      },
      {
        key: "changes",
        text: "Asked for changes? You can post a new version. @support can never save or run a version they sent back.",
      },
      {
        key: "ads",
        text: "If @support approves a post, they can save the photo or video and run it as their own ad on SokoSauti Creators for 12 months from your payout or their approval, whichever is later, even if you delete your post. The ad shows your photo or video, without adding your username or caption.",
      },
      { key: "free", text: "You still own your work and can work with any brand." },
    ]);
    // 576: "1 video" (key `reel`, a Home video since 1 Nov 2026) is one letter longer than "1 reel".
    expect(v.bullets.map((x) => x.text).join("").length).toBe(576);
    // The licence panel is the booking's own v2 text.
    expect(v.licence).toEqual({ version: "v2", text: V2 });
    // Nothing on the v2 sheet credits the creator on the brand's ad or says SokoSauti keeps a copy.
    const all = v.bullets.map((x) => x.text).join(" ");
    expect(all).not.toMatch(/credited|keeps a copy|after you're paid/);
  });

  it("names the pair as fans see the label: a brand without a profile here by its business name", () => {
    const v = sheet(
      supportBooking({ version: "v2", summary: V2 }, { profile_handle: null }),
      "iam_ian",
    );
    expect(v.bullets[1]!.text).toBe(
      "Each post is yours, labelled “Paid partnership” with SokoSauti Support × @iam_ian. Only you decide if it stays up.",
    );
    // The rest still names the brand by its SokoSauti username.
    expect(v.bullets[2]!.text).toContain("@support can never save");
    // No creator handle: "{brand} × you".
    expect(sheet(supportBooking({ version: "v2", summary: V2 }), "").bullets[1]!.text).toBe(
      "Each post is yours, labelled “Paid partnership” with @support × you. Only you decide if it stays up.",
    );
  });

  it("a brand nobody named: “The brand” starts the changes bullet", () => {
    const v = sheet(
      booking({
        brand: null,
        brand_name: "Brand",
        ad_terms: { version: "v2", months: 12, summary: V2, creator_accepted_at: null },
      }),
      "amina_creates",
    );
    expect(v.title).toBe("Accept this booking?");
    expect(v.bullets[1]!.text).toContain("with the brand × @amina_creates.");
    expect(v.bullets[2]!.text).toBe(
      "Asked for changes? You can post a new version. The brand can never save or run a version they sent back.",
    );
    expect(v.bullets[3]!.text).toMatch(/^If the brand approves a post, they can save/);
  });

  it("a version this build has no bullets for has no sheet and can't be accepted from here", () => {
    const b = supportBooking({ version: "v9", summary: V2 });
    if (!needsAgreement(b)) throw new Error("expected terms");
    expect(acceptSheetView(b, "iam_ian")).toBeNull();
    expect(termsUnsupported(b)).toBe(true);
    expect(termsUnsupported(supportBooking({ version: "v2", summary: V2 }))).toBe(false);
    expect(termsUnsupported(booking())).toBe(false);
    // Never a lookup through the prototype.
    expect(termsUnsupported(supportBooking({ version: "v0", summary: V2 }))).toBe(true);
    expect(Object.keys(ACCEPT_BULLETS)).toEqual(["v1", "v2"]);
  });

  it("a version SokoSauti says is no longer current can't be agreed to (the brand sends it again)", () => {
    const old = booking({
      ad_terms: {
        version: "v1",
        months: 12,
        summary: V1,
        creator_accepted_at: null,
        current: false,
      },
    });
    expect(old.ad_terms?.current).toBe(false);
    expect(termsOutdated(old)).toBe(true);
    // Current, or a SokoSauti that doesn't say: as before.
    expect(termsOutdated(supportBooking({ version: "v2", summary: V2, current: true }))).toBe(
      false,
    );
    expect(termsOutdated(booking())).toBe(false);
    // Already agreed to, or no longer an invite: nothing to agree to.
    expect(termsOutdated({ ...old, status: "accepted" })).toBe(false);
    expect(TERMS_OUTDATED(brandWordOf(old))).toBe(
      "@kilimofresh sent this booking with terms that have since changed. Ask them to send it again.",
    );
    expect(TERMS_OUTDATED()).toBe(
      "The brand sent this booking with terms that have since changed. Ask them to send it again.",
    );
    expect(TERMS_UNSUPPORTED).toBe(
      "Close SokoSauti Creators and open it again to see this booking's terms.",
    );
  });
});

describe("the sheet", () => {
  const view = sheet(booking(), "amina_creates");
  const render = (pending = false, v: AcceptSheetView = view) =>
    renderToStaticMarkup(
      createElement(AcceptSheet, {
        open: true,
        onOpenChange: () => {},
        view: v,
        logo: { logoUrl: null, initials: "KF" },
        pending,
        onAccept: () => {},
      }),
    );

  it("shows the title, the four lines, Accept and agree and Not now, and the licence on request", () => {
    const html = render();
    const t = text(html);
    expect(t).toContain("Accept @kilimofresh's booking?");
    for (const line of view.bullets) expect(t).toContain(line.text.replace(/\s+/g, " "));
    expect(t).toContain("Accept and agree");
    expect(t).toContain("Not now");
    expect(t).toContain("Read the collaboration terms");
    // The licence is in the sheet, word for word, behind its disclosure button.
    expect(t).toContain(`Brand ad licence · v1 ${V1}`);
    expect(html).toMatch(/aria-expanded="false"/);
    expect(html).toMatch(/<section[^>]*hidden=""/);
  });

  it("v2: five lines, and the licence panel keeps its four paragraphs", () => {
    const v2 = sheet(supportBooking({ version: "v2", summary: V2 }));
    const html = render(false, v2);
    const t = text(html);
    for (const line of v2.bullets) expect(t).toContain(line.text);
    expect(t).toContain("Brand ad licence · v2");
    // whitespace-pre-line shows the text's "\n\n" as paragraph breaks.
    const panel = /<p class="([^"]*)">([^<]*)<\/p>/.exec(
      html.slice(html.indexOf("Brand ad licence")),
    );
    expect(panel?.[1]).toContain("whitespace-pre-line");
    const paragraphs = panel![2]!.replace(/&#x27;/g, "'").split("\n\n");
    expect(paragraphs).toHaveLength(4);
    expect(paragraphs.join("\n\n")).toBe(V2);
    // One icon per bullet, the changes bullet's included.
    expect(html.match(/<li class="flex gap-3">/g)).toHaveLength(5);
  });

  it("while accepting, both buttons wait", () => {
    const html = render(true);
    expect(html.match(/<button type="button"[^>]*disabled=""/g)).toHaveLength(2);
    expect(text(html)).toContain("Saving…");
  });
});

describe("Accept and agree on the server", () => {
  it("lets ad_terms through only with accepted, and only a version", () => {
    const id = "11111111-1111-4111-8111-111111111111";
    expect(StatusSchema.parse({ booking_id: id, status: "accepted", ad_terms: "v1" })).toEqual({
      booking_id: id,
      status: "accepted",
      ad_terms: "v1",
    });
    expect(StatusSchema.parse({ booking_id: id, status: "accepted" })).toEqual({
      booking_id: id,
      status: "accepted",
    });
    expect(
      StatusSchema.safeParse({ booking_id: id, status: "declined", ad_terms: "v1" }).success,
    ).toBe(false);
    expect(
      StatusSchema.safeParse({ booking_id: id, status: "accepted", ad_terms: "1" }).success,
    ).toBe(false);
  });

  it("lets ad_sheet through only beside ad_terms, and only a version", () => {
    const id = "11111111-1111-4111-8111-111111111111";
    expect(
      StatusSchema.parse({ booking_id: id, status: "accepted", ad_terms: "v2", ad_sheet: "v2" }),
    ).toEqual({ booking_id: id, status: "accepted", ad_terms: "v2", ad_sheet: "v2" });
    expect(
      StatusSchema.safeParse({ booking_id: id, status: "accepted", ad_sheet: "v2" }).success,
    ).toBe(false);
    expect(
      StatusSchema.safeParse({ booking_id: id, status: "declined", ad_sheet: "v2" }).success,
    ).toBe(false);
    expect(
      StatusSchema.safeParse({
        booking_id: id,
        status: "accepted",
        ad_terms: "v2",
        ad_sheet: "two",
      }).success,
    ).toBe(false);
  });

  it("sends the version with booking.update_status, and says so when the terms changed", async () => {
    vi.stubEnv("DIRECTORY_WEBHOOK_SECRET", "relay-secret");
    vi.stubEnv("SOKOSAUTI_SYNC_URL", "https://sokosauti.test");
    const bodies: Array<Record<string, unknown>> = [];
    let reply = {
      status: 200,
      json: { ok: true, booking: { id: "x", status: "accepted" } } as Record<string, unknown>,
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        bodies.push(JSON.parse(String(init.body)) as Record<string, unknown>);
        return new Response(JSON.stringify(reply.json), { status: reply.status });
      }),
    );
    const { updateBookingForUser, LICENCE_CHANGED } = await import("../../src/lib/collab.server");
    const id = "11111111-1111-4111-8111-111111111111";
    await updateBookingForUser("creator-1", { booking_id: id, status: "accepted", ad_terms: "v1" });
    expect(bodies[0]).toEqual({
      action: "booking.update_status",
      external_id: "creator-1",
      booking_id: id,
      status: "accepted",
      ad_terms: "v1",
    });
    reply = {
      status: 409,
      json: { ok: false, error: "licence_changed", ad_licence_version: "v2" },
    };
    await expect(
      updateBookingForUser("creator-1", { booking_id: id, status: "accepted", ad_terms: "v1" }),
    ).rejects.toThrow(LICENCE_CHANGED);
    // Anything else is as before.
    reply = { status: 409, json: { ok: false, error: "booking_status_changed" } };
    await expect(
      updateBookingForUser("creator-1", { booking_id: id, status: "accepted" }),
    ).rejects.toThrow("booking_status_changed");
  });

  it("refuses an accept whose sheet showed another version's bullets, before SokoSauti hears of it", async () => {
    vi.stubEnv("DIRECTORY_WEBHOOK_SECRET", "relay-secret");
    vi.stubEnv("SOKOSAUTI_SYNC_URL", "https://sokosauti.test");
    const bodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        bodies.push(JSON.parse(String(init.body)) as Record<string, unknown>);
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }),
    );
    const { updateBookingForUser } = await import("../../src/lib/collab.server");
    const id = "11111111-1111-4111-8111-111111111111";
    // A tab with JavaScript older than licence v2 (no ad_sheet: it only knew v1's bullets) on a v2
    // booking, and a sheet of another version.
    for (const data of [
      { booking_id: id, status: "accepted", ad_terms: "v2" },
      { booking_id: id, status: "accepted", ad_terms: "v2", ad_sheet: "v1" },
      { booking_id: id, status: "accepted", ad_terms: "v1", ad_sheet: "v2" },
    ]) {
      await expect(updateBookingForUser("creator-1", data)).rejects.toThrow(SHEET_CHANGED);
    }
    expect(bodies).toEqual([]);
    // The sheet of the booking's own version goes through, and ad_sheet stays here.
    await updateBookingForUser("creator-1", {
      booking_id: id,
      status: "accepted",
      ad_terms: "v2",
      ad_sheet: "v2",
    });
    expect(bodies).toEqual([
      {
        action: "booking.update_status",
        external_id: "creator-1",
        booking_id: id,
        status: "accepted",
        ad_terms: "v2",
      },
    ]);
    // A decline carries neither.
    await updateBookingForUser("creator-1", { booking_id: id, status: "declined" });
    expect(bodies[1]).not.toHaveProperty("ad_sheet");
  });

  it("says the brand has to send it again when the booking's licence was replaced (409 licence_outdated)", async () => {
    vi.stubEnv("DIRECTORY_WEBHOOK_SECRET", "relay-secret");
    vi.stubEnv("SOKOSAUTI_SYNC_URL", "https://sokosauti.test");
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ ok: false, error: "licence_outdated" }), { status: 409 }),
      ),
    );
    const { updateBookingForUser } = await import("../../src/lib/collab.server");
    await expect(
      updateBookingForUser("creator-1", {
        booking_id: "11111111-1111-4111-8111-111111111111",
        status: "accepted",
        ad_terms: "v1",
        ad_sheet: "v1",
      }),
    ).rejects.toThrow(TERMS_OUTDATED());
  });
});

describe("the brand's SokoSauti Creators handle on bookings.list", () => {
  it("is added to each booking's brand from brandHandles; a failed lookup adds none", async () => {
    vi.resetModules();
    const handles = vi.fn(async () => new Map([["brand-support", "support"]]));
    vi.doMock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: {} }));
    vi.doMock("@/lib/booked-posts.server", async (orig) => ({
      ...(await orig<typeof import("../../src/lib/booked-posts.server")>()),
      reconcileBookedPosts: async () => {},
      brandHandles: handles,
    }));
    vi.stubEnv("DIRECTORY_WEBHOOK_SECRET", "relay-secret");
    vi.stubEnv("SOKOSAUTI_SYNC_URL", "https://sokosauti.test");
    const answer = () => ({
      ok: true,
      bookings: [
        { id: "b1", brand_user_id: "brand-support", brand: { username: "support" } },
        { id: "b2", brand_user_id: "brand-java", brand: { username: "javahouse_ke" } },
      ],
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify(answer()), { status: 200 })),
    );
    try {
      const { listBookingsForUser } = await import("../../src/lib/collab.server");
      const list = (await listBookingsForUser("creator-1")) as {
        bookings: Array<{ brand: Record<string, unknown> }>;
      };
      expect(handles).toHaveBeenCalledWith({}, ["brand-support", "brand-java"]);
      expect(list.bookings[0]!.brand).toEqual({ username: "support", profile_handle: "support" });
      expect(list.bookings[1]!.brand).toEqual({ username: "javahouse_ke" });
      // The sheet reads it back as the label's pair.
      const [b] = asBookings({
        bookings: [
          {
            ...list.bookings[0],
            status: "pending",
            created_at: "2026-10-30T08:00:00Z",
            ad_terms: { version: "v2", months: 12, summary: V2, creator_accepted_at: null },
          },
        ],
      });
      expect(sheet(b!).bullets[1]!.text).toContain("with @support × @iam_ian.");
      handles.mockRejectedValueOnce(new Error("db down"));
      vi.spyOn(console, "warn").mockImplementation(() => {});
      const failed = (await listBookingsForUser("creator-1")) as {
        bookings: Array<{ brand: Record<string, unknown> }>;
      };
      expect(failed.bookings[0]!.brand).toEqual({ username: "support" });
    } finally {
      vi.doUnmock("@/integrations/supabase/client.server");
      vi.doUnmock("@/lib/booked-posts.server");
      vi.resetModules();
    }
  });
});
