// Pure rules inside the billing server functions: which checkouts skip the
// marketplace-profile gate, and what verify reports for a payment Paystack
// does not call 'success'.
import { describe, expect, it, vi } from "vitest";

vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));

import { renewsPremium, unsuccessfulReason } from "../../src/lib/billing.functions";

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
