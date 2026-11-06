// Pure rules inside the billing server functions: which checkouts skip the
// directory-profile gate, what verify reports for a payment Paystack
// does not call 'success', and where the hosted checkout returns to.
import { describe, expect, it, vi } from "vitest";

vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));

import {
  cancelActionUrl,
  renewsPremium,
  safeCallbackUrl,
  safeCancelUrl,
  unsuccessfulReason,
} from "../../src/lib/billing.functions";
import { readCheckoutReturn } from "../../src/lib/billing/checkout-return";

const NOW = new Date("2026-10-19T12:00:00.000Z");
const free = { plan: "free", previous_plan: null, previous_plan_ended_at: null };

describe("renewsPremium (profile gate skipped)", () => {
  it("skips the gate for any Premium row: running, renewal window, grace or moving to Free", () => {
    expect(renewsPremium({ ...free, plan: "premium" }, NOW)).toBe(true);
  });

  it("skips the gate when Premium ended within the 14-day notice window", () => {
    const ended = { plan: "free", previous_plan: "premium" };
    expect(
      renewsPremium({ ...ended, previous_plan_ended_at: "2026-10-05T12:00:00.000Z" }, NOW),
    ).toBe(true);
    expect(
      renewsPremium({ ...ended, previous_plan_ended_at: "2026-10-05T11:59:59.000Z" }, NOW),
    ).toBe(false);
  });

  it("keeps the gate for a first Premium checkout", () => {
    expect(renewsPremium(null, NOW)).toBe(false);
    expect(renewsPremium(free, NOW)).toBe(false);
  });
});

describe("unsuccessfulReason (verify)", () => {
  it("is not_successful only when Paystack says the payment did not go through", () => {
    for (const s of ["abandoned", "failed", "reversed", "FAILED"]) {
      expect(unsuccessfulReason(s)).toBe("not_successful");
    }
  });

  it("is pending for every other status that is not yet success", () => {
    for (const s of [
      "ongoing",
      "pending",
      "processing",
      "queued",
      "send_otp",
      "",
      null,
      undefined,
    ]) {
      expect(unsuccessfulReason(s)).toBe("pending");
    }
  });
});

describe("hosted checkout return URLs (callback_url, metadata.cancel_action)", () => {
  it("keeps the page's own callback on the creators origin, else the production one", () => {
    expect(safeCallbackUrl("https://creators.sokosauti.com/billing?checkout=success")).toBe(
      "https://creators.sokosauti.com/billing?checkout=success",
    );
    // The staging Worker host returns to itself until P4.7 binds the custom domain.
    expect(
      safeCallbackUrl("https://sokosauti-creators.sokosauti.workers.dev/billing?checkout=success"),
    ).toBe("https://sokosauti-creators.sokosauti.workers.dev/billing?checkout=success");
    // The Lovable preview host is gone (docs/migration/02-runbook.md P2.5): it falls back too.
    for (const bad of [
      null,
      undefined,
      "",
      "not a url",
      "https://evil.example/billing",
      "https://sokosauti-creators.lovable.app/billing?checkout=success",
      // Only this app's own Worker: another workers.dev host, or plain http, falls back.
      "https://evil.sokosauti.workers.dev/billing?checkout=success",
      "http://sokosauti-creators.sokosauti.workers.dev/billing?checkout=success",
    ]) {
      expect(safeCallbackUrl(bad)).toBe("https://creators.sokosauti.com/billing?checkout=success");
    }
  });

  it("sets a cancel URL only when the page asks for one, on the same origins", () => {
    // The popup closes itself: no cancel_action.
    expect(safeCancelUrl(null)).toBeNull();
    expect(safeCancelUrl(undefined)).toBeNull();
    expect(safeCancelUrl("")).toBeNull();
    // The hosted page (phones, the Android app) comes back to the app's own /billing.
    expect(safeCancelUrl("https://creators.sokosauti.com/billing?checkout=cancelled")).toBe(
      "https://creators.sokosauti.com/billing?checkout=cancelled",
    );
    expect(
      safeCancelUrl("https://sokosauti-creators.sokosauti.workers.dev/billing?checkout=cancelled"),
    ).toBe("https://sokosauti-creators.sokosauti.workers.dev/billing?checkout=cancelled");
    for (const bad of ["not a url", "https://evil.example/billing?checkout=cancelled"]) {
      expect(safeCancelUrl(bad)).toBe("https://creators.sokosauti.com/billing?checkout=cancelled");
    }
  });

  it("puts the checkout's reference on the cancel URL, so the cancel return verifies it", () => {
    const ref = "SSC-PREMIUM-MONTHLY-20261030-ABCDEF1234";
    // The popup: still no cancel_action.
    expect(cancelActionUrl(null, ref)).toBeNull();
    expect(cancelActionUrl("", ref)).toBeNull();
    // The hosted page: the app's own /billing, with the reference under cancelled_ref.
    const own = cancelActionUrl("https://creators.sokosauti.com/billing?checkout=cancelled", ref);
    expect(own).toBe(
      `https://creators.sokosauti.com/billing?checkout=cancelled&cancelled_ref=${ref}`,
    );
    // Another origin (the old Lovable preview host included) falls back to production's /billing,
    // still with the reference.
    for (const other of [
      "https://evil.example/billing?checkout=cancelled",
      "https://sokosauti-creators.lovable.app/billing?checkout=cancelled",
    ]) {
      expect(cancelActionUrl(other, ref)).toBe(
        `https://creators.sokosauti.com/billing?checkout=cancelled&cancelled_ref=${ref}`,
      );
    }
    // What /billing reads back from it.
    const search = Object.fromEntries(new URL(own!).searchParams);
    expect(readCheckoutReturn(search)).toEqual({ kind: "cancelled", reference: ref });
  });
});
