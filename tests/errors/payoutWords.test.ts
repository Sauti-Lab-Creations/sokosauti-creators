// user-safe-errors C14, C15, C19, C20: what a creator reads about a payout account or a payout,
// never the payment provider's own answer, its name, or a raw status code.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const post = vi.fn();
vi.mock("@/lib/sokosauti-sync.server", () => ({
  signedSokoSautiPost: (...a: unknown[]) => post(...a),
}));

import { FRIENDLY, RECIPIENT_WORDS, callPayout } from "../../src/lib/payout.server";
import { detailView, payoutAccountStatusWord } from "../../src/lib/collab/view";
import { UserFacingError } from "../../src/lib/userFacingError";
import { MPESA, NOW, day, daysAgo, hoursAgo, push, relayBooking } from "../collab/fixtures/collab";
import { itemFor } from "../collab/fixtures/items";

const answer = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), { status });

beforeEach(() => {
  post.mockReset();
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("callPayout: SokoSauti couldn't create the transfer recipient", () => {
  const PROVIDER_WORDS = "Paystack: Account name mismatch for 0712345678 (request ref_9x)";

  it("reads SokoSauti's reason, never the provider's message", async () => {
    for (const [reason, words] of Object.entries(RECIPIENT_WORDS)) {
      post.mockResolvedValueOnce(
        answer(400, {
          ok: false,
          error: "recipient_create_failed",
          reason,
          message: PROVIDER_WORDS,
        }),
      );
      const e = await callPayout({ action: "save" }).catch((x: unknown) => x);
      expect(e).toBeInstanceOf(UserFacingError);
      expect((e as Error).message).toBe(words);
    }
  });

  it("an older SokoSauti that sends only the message gets the plain sentence", async () => {
    post.mockResolvedValueOnce(
      answer(400, { ok: false, error: "recipient_create_failed", message: PROVIDER_WORDS }),
    );
    await expect(callPayout({ action: "save" })).rejects.toThrow(FRIENDLY.recipient_create_failed);
  });

  it("no payout word names the payment provider", () => {
    for (const words of [...Object.values(FRIENDLY), ...Object.values(RECIPIENT_WORDS)]) {
      expect(words).not.toMatch(/Paystack|HTTP|\(\d{3}\)|_/);
    }
  });
});

describe("statuses in words", () => {
  beforeAll(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
  });
  afterAll(() => vi.useRealTimers());

  it("a saved account's pill never shows SokoSauti's code", () => {
    expect(payoutAccountStatusWord("pending")).toBe("Checking");
    expect(payoutAccountStatusWord("failed")).toBe("Couldn't verify");
    expect(payoutAccountStatusWord("needs_review_v2")).toBe("Not ready");
  });

  it("a payout status this build doesn't know reads In progress", () => {
    const i = itemFor(
      relayBooking({ status: "completed", end_date: day(-3) }, { status: "released" }),
      [
        push.fiatFunded(950, 122550, Date.parse(daysAgo(9))),
        push.released(950, 122550, Date.parse(hoursAgo(5))),
        push.payout("payout_on_hold_by_compliance" as never, Date.parse(hoursAgo(4)), 12255000),
      ],
    );
    const d = detailView(i, { now: NOW, acct: "present", account: MPESA });
    const payout = d.money.find((r) => r.label === "Payout")?.value ?? "";
    expect(payout.startsWith("In progress · ")).toBe(true);
    expect(payout).not.toMatch(/_|compliance/i);
  });
});
