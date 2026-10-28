// The money fields of SokoSauti's escrow pushes as the webhook handler stores them:
// escrow.released carries the USD and KES payouts side by side with the deal's
// currency, escrow.refunded the USD amount. Fields an older sender still carries
// are kept in `raw` and change nothing else.
import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDb } from "../billing/fakes";

const state = vi.hoisted(() => ({ db: null as unknown }));

vi.mock("@/integrations/supabase/client.server", () => ({
  get supabaseAdmin() {
    return {
      ...((state.db as FakeDb).client() as unknown as Record<string, unknown>),
      auth: { admin: { getUserById: async () => ({ data: { user: null }, error: null }) } },
    };
  },
}));
vi.mock("@/lib/email/enqueue.server", () => ({ enqueueAppEmail: async () => ({ ok: true }) }));
vi.mock("@/lib/payout.server", () => ({ callPayout: async () => ({ account: null }) }));

import { handleDirectoryCollabRequest } from "../../src/lib/directory-collab.server";

const SECRET = "directory-secret";
const BOOKING = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";

let db: FakeDb;

async function deliver(body: Record<string, unknown>) {
  const raw = JSON.stringify({ booking_id: BOOKING, campaign_code: "SS-AAAAAAAA", ...body });
  const res = await handleDirectoryCollabRequest(
    new Request("https://creators.test/api/public/directory-collab", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-SokoSauti-Signature": `sha256=${createHmac("sha256", SECRET).update(raw).digest("hex")}`,
        "X-SokoSauti-Timestamp": String(Date.now()),
      },
      body: raw,
    }),
  );
  expect(res.status).toBe(200);
  await expect(res.json()).resolves.toMatchObject({ ok: true, stored: true });
}

const row = () => db.rows("collab_escrow_state").find((r) => r["booking_id"] === BOOKING)!;

const funded = {
  event: "escrow.funded",
  escrow_status: "funded",
  escrow_funded: true,
  can_upload_deliverables: true,
  creator_state: "deliver_now",
  funding_method: "paystack",
  payout_rail: "paystack",
  creator_payout_kes: 12255,
  creator_payout_usd: 95,
  funded_at: "2026-10-20T09:00:00.000Z",
};
const released = {
  event: "escrow.released",
  escrow_status: "released",
  escrow_funded: true,
  can_upload_deliverables: false,
  creator_state: "paid",
  creator_payout_usd: 95,
  creator_payout_kes: 12255,
  platform_fee_usd: 5,
  currency: "KES",
  funding_method: "paystack",
  auto: false,
};

beforeEach(() => {
  db = new FakeDb();
  state.db = db;
  vi.stubEnv("DIRECTORY_WEBHOOK_SECRET", SECRET);
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("directory-collab: escrow money", () => {
  it("escrow.funded stores the USD payout with USD", async () => {
    await deliver(funded);
    expect(row()).toMatchObject({
      escrow_status: "funded",
      rail: "paystack",
      currency: "USD",
      payout_amount: 95,
    });
  });

  it("escrow.released stores the payout in the deal's currency", async () => {
    await deliver(funded);
    await deliver(released);
    expect(row()).toMatchObject({
      escrow_status: "released",
      rail: "paystack",
      currency: "KES",
      payout_amount: 12255,
    });
    await deliver({ ...released, currency: "USD" });
    expect(row()).toMatchObject({ currency: "USD", payout_amount: 95 });
  });

  it("never pairs a payout with a currency it is not in", async () => {
    await deliver(funded);
    await deliver({ ...released, currency: "NGN" });
    expect(row()).toMatchObject({ currency: "NGN", payout_amount: null });
    await deliver({ event: "payout.updated", payout_status: "awaiting_payout_account" });
    expect(row()).toMatchObject({ currency: "NGN", payout_amount: null });
    await deliver({
      event: "payout.updated",
      payout_status: "paid",
      reference: "ss-payout-ss-aaaaaaaa",
      currency: "KES",
      amount_minor: 1225500,
    });
    expect(row()).toMatchObject({ currency: "KES", payout_amount: 12255 });
  });

  it("escrow.refunded keeps the USD amount only for a USD deal", async () => {
    const refunded = {
      event: "escrow.refunded",
      escrow_status: "refunded",
      escrow_funded: false,
      can_upload_deliverables: false,
      creator_state: "campaign_ended",
      reason: "cancelled_by_brand",
      amount_usd: 100,
      funding_method: "paystack",
    };
    await deliver({ ...refunded, currency: "KES" });
    expect(row()).toMatchObject({ escrow_status: "refunded", currency: "KES", amount: null });
    await deliver({ ...refunded, currency: "USD" });
    expect(row()).toMatchObject({ currency: "USD", amount: 100 });
  });

  it("an older delivery's extra fields are kept in raw and change nothing else", async () => {
    const stray = { legacy_amount: 11.5, legacy_payout: 10.9, network: "legacy", token: "legacy" };
    await deliver(funded);
    await deliver({
      event: "escrow.released",
      escrow_status: "released",
      escrow_funded: true,
      can_upload_deliverables: false,
      creator_state: "paid",
      auto: false,
      ...stray,
    });
    const r = row();
    expect(r).toMatchObject({
      escrow_status: "released",
      rail: "paystack",
      currency: "USD",
      payout_amount: 95,
    });
    expect("token" in r).toBe(false);
    expect(r["raw"]).toMatchObject(stray);
  });
});
