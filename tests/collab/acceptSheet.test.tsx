// The Accept sheet (AD-SPEC 2.4, phase 2): bookings.list's ad_terms parsed, the sheet only for an
// invite that carries a licence the creator hasn't agreed to (otherwise the old one-tap accept
// stays), its copy, "Accept and agree" sending the version it showed with booking.update_status, and
// SokoSauti's 409 licence_changed turned into words.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { acceptSheetView, needsAgreement, termsMissing } from "../../src/lib/collab/acceptTerms";
import { deliverablesSentence } from "../../src/lib/collab/format";
import { adTermsOf, asBookings, type Booking } from "../../src/lib/collab/model";
import { StatusSchema } from "../../src/lib/collab.shared";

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
  it("says what the creator makes, the label, the licence in plain words and that they stay free", () => {
    const b = booking();
    if (!needsAgreement(b)) throw new Error("expected terms");
    const v = acceptSheetView(b, "amina_creates");
    expect(v.title).toBe("Accept @kilimofresh's booking?");
    expect(v.bullets.map((x) => x.text)).toEqual([
      "You'll make 1 photo and 2 reels for KSh\u00a012,000.",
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
    if (!needsAgreement(b)) throw new Error("expected terms");
    const v = acceptSheetView(b, "amina_creates");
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
    if (!needsAgreement(b)) throw new Error("expected terms");
    const v = acceptSheetView(b, "amina_creates");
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
    if (!needsAgreement(b)) throw new Error("expected terms");
    expect(acceptSheetView(b, "amina_creates").bullets[2]!.text).toContain(
      "for 6 months, credited",
    );
  });

  it("joins the deliverables for a sentence", () => {
    expect(deliverablesSentence({ reel: { count: 2, unit_rate: 1 } })).toBe("2 reels");
    expect(
      deliverablesSentence({
        photo: { count: 1, unit_rate: 1 },
        reel: { count: 2, unit_rate: 1 },
        video: { count: 1, unit_rate: 1 },
      }),
    ).toBe("1 photo, 2 reels and 1 video");
    expect(deliverablesSentence(null)).toBeNull();
  });
});

describe("the sheet", () => {
  const b = booking();
  if (!needsAgreement(b)) throw new Error("expected terms");
  const view = acceptSheetView(b, "amina_creates");
  const render = (pending = false) =>
    renderToStaticMarkup(
      createElement(AcceptSheet, {
        open: true,
        onOpenChange: () => {},
        view,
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
});
