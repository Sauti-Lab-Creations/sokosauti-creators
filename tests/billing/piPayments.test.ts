// The Pi Platform API names its networks "Pi Network" (mainnet) and
// "Pi Testnet"; only a verified mainnet transaction may grant Premium.
import { describe, expect, it } from "vitest";
import {
  piNetwork,
  piTransactionVerified,
  type PiPaymentDTO,
} from "../../src/lib/pi-payments.server";

const payment = (transaction: PiPaymentDTO["transaction"]): PiPaymentDTO => ({
  identifier: "test-payment-id",
  user_uid: "test-pi-uid",
  amount: 50,
  memo: "test",
  metadata: {},
  transaction,
  status: {
    developer_approved: true,
    transaction_verified: true,
    developer_completed: false,
    cancelled: false,
    user_cancelled: false,
  },
});

describe("piNetwork", () => {
  it("maps Pi's mainnet name and the stored value to mainnet", () => {
    expect(piNetwork("Pi Network")).toBe("mainnet");
    expect(piNetwork("pi network")).toBe("mainnet");
    expect(piNetwork("mainnet")).toBe("mainnet");
  });

  it("treats Pi Testnet and anything unknown or missing as testnet", () => {
    for (const raw of ["Pi Testnet", "testnet", "", null, undefined, "Pi Network Test"]) {
      expect(piNetwork(raw)).toBe("testnet");
    }
  });
});

describe("piTransactionVerified", () => {
  it("needs the payment's own txid, verified by Pi", () => {
    const txid = "test-txid-0001";
    expect(piTransactionVerified(payment({ txid, verified: true, _link: "" }), txid)).toBe(true);
    expect(piTransactionVerified(payment({ txid, verified: false, _link: "" }), txid)).toBe(false);
    expect(
      piTransactionVerified(payment({ txid: "test-txid-other", verified: true, _link: "" }), txid),
    ).toBe(false);
    expect(piTransactionVerified(payment(null), txid)).toBe(false);
  });
});
