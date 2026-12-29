import { describe, expect, it, vi } from "vitest";
import {
  AVAILABILITY_TTL_MS,
  availabilityMemo,
  freeHandles,
  normalizeHandle,
  suggestHandles,
} from "../../src/lib/auth/handle";

// creators-social SPEC §4.3 and §4.7 #4: a taken username offers up to two free names, each
// checked with checkHandleAvailable first; the field normalises exactly as before.
describe("normalizeHandle (unchanged rules)", () => {
  it("strips leading @, lower-cases, keeps a-z 0-9 _ and cuts at 24", () => {
    expect(normalizeHandle("@@Ian.Kamau_01!")).toBe("iankamau_01");
    expect(normalizeHandle("a".repeat(30))).toBe("a".repeat(24));
  });
});

describe("suggestHandles", () => {
  it("offers <base>1 and <base>_ke", () => {
    expect(suggestHandles("iam_ian")).toEqual(["iam_ian1", "iam_ian_ke"]);
  });

  it("keeps every suggestion at 24 characters or fewer", () => {
    const base = "a".repeat(24);
    for (const s of suggestHandles(base)) expect(s.length).toBeLessThanOrEqual(24);
    expect(suggestHandles(base)).toEqual(["a".repeat(23) + "1", "a".repeat(21) + "_ke"]);
  });

  it("offers nothing for a name too short to be a username", () => {
    expect(suggestHandles("ia")).toEqual([]);
  });
});

describe("freeHandles", () => {
  it("makes at most two availability calls and returns only the free names", async () => {
    const isFree = vi.fn(async (h: string) => h !== "iam_ian1");
    await expect(freeHandles("iam_ian", isFree)).resolves.toEqual(["iam_ian_ke"]);
    expect(isFree).toHaveBeenCalledTimes(2);
  });

  it("leaves out a name whose check failed", async () => {
    const isFree = vi.fn(async (h: string) => {
      if (h.endsWith("_ke")) throw new Error("offline");
      return true;
    });
    await expect(freeHandles("iam_ian", isFree)).resolves.toEqual(["iam_ian1"]);
  });

  it("returns nothing when neither is free", async () => {
    await expect(freeHandles("iam_ian", async () => false)).resolves.toEqual([]);
  });
});

describe("availabilityMemo", () => {
  it("reuses an answer for 30 s, then asks again; fresh always asks", async () => {
    let t = 0;
    const check = vi.fn(async () => true);
    const memo = availabilityMemo(check, () => t);
    await memo.isFree("iam_ian1");
    await memo.isFree("iam_ian1");
    expect(check).toHaveBeenCalledTimes(1);
    expect(memo.peek("iam_ian1")).toBe(true);
    await memo.isFree("iam_ian1", true);
    expect(check).toHaveBeenCalledTimes(2);
    t += AVAILABILITY_TTL_MS;
    expect(memo.peek("iam_ian1")).toBeUndefined();
    await memo.isFree("iam_ian1");
    expect(check).toHaveBeenCalledTimes(3);
  });
});
