// What the posting row, pill, tray and Live card say (spec S13 to S16), the handoff flight's
// geometry (S12), and the network policy's pure rules (5.4, 5.5, S5-j).
import { describe, expect, it } from "vitest";
import { flipTransform, onScreen } from "../../src/lib/upload/flight";
import {
  announceStep,
  liveCard,
  pillState,
  rateNudgeShown,
  rateNudgeText,
  rowSubtitle,
  rowTitle,
  trayHeader,
  trayMeta,
} from "../../src/lib/upload/labels";
import {
  DATA_LINE_BYTES,
  concurrencyFor,
  mustWaitForWifi,
  showDataLine,
  wifiOnlyOffered,
} from "../../src/lib/upload/netPolicy";
import { newJob, type Job } from "../../src/lib/upload/uploadMachine";
import { collab, draft, photo, video } from "../create/fixtures";

// Sizes are shown in decimal megabytes, as Android counts them.
const MB = 1_000_000;

function job(over: Partial<Job> = {}, d = draft({ kind: "Reel", media: [video()] })): Job {
  return {
    ...newJob({
      id: "j",
      ownerId: "u1",
      draft: d,
      thumbUrl: null,
      wasFirstPost: false,
      creatorName: "A",
      now: 0,
    }),
    ...over,
  };
}

describe("the posting row (S13)", () => {
  const up = job({ status: "uploading", sentBytes: 12.4 * MB, totalBytes: 31 * MB });

  it("titles the post, or the delivery", () => {
    expect(rowTitle(up)).toBe("Posting your video");
    const c = job({ collab: collab() });
    expect(rowTitle(c)).toBe("Delivering to Safaricom");
    const four = job({}, draft({ media: [photo(), photo(), photo(), photo()] }));
    expect(rowTitle(four)).toBe("Posting your 4 photos");
    expect(rowTitle({ ...up, status: "live" })).toBe("Your video is live");
    expect(rowTitle({ ...four, status: "live" })).toBe("Your 4 photos are live");
  });

  it.each([
    [{ status: "queued" }, "Waiting to post · after your other post"],
    [{ status: "checking" }, "Checking the booking…"],
    [{ status: "preparing" }, "Preparing…"],
    [{ etaSeconds: null }, "12.4 of 31 MB"],
    [{ etaSeconds: 50 }, "Less than a minute left · 12.4 of 31 MB"],
    [{ etaSeconds: 61 }, "About 2 min left · 12.4 of 31 MB"],
    [{ etaSeconds: 4000 }, "This may take a while · 12.4 of 31 MB"],
    [{ indeterminate: true }, "Posting…"],
    [{ status: "reconnecting" }, "Reconnecting…"],
    [{ status: "waiting_network", displayPct: 38.2 }, "Waiting for a connection · 38%"],
    [{ status: "waiting_wifi", sentBytes: 0, totalBytes: 148 * MB }, "Waiting for Wi-Fi · 148 MB"],
    // The post's size, as the composer said it, not what is left to send.
    [
      { status: "waiting_wifi", sentBytes: 11 * MB, totalBytes: 36.6 * MB },
      "Waiting for Wi-Fi · 37 MB",
    ],
    [{ status: "validating" }, "Almost done…"],
    [{ status: "creating" }, "Almost done…"],
    [{ status: "paused" }, "Post paused · tap to retry"],
    [{ status: "failed" }, "Not posted · tap for details"],
  ] as Array<[Partial<Job>, string]>)("%j → %s", (over, text) => {
    expect(rowSubtitle({ ...up, ...over })).toBe(text);
  });

  it("names the photo being prepared or sent in a carousel", () => {
    const four = job(
      { status: "preparing", preparing: { index: 1, count: 5 } },
      draft({ media: [photo(), photo(), photo(), photo(), photo()] }),
    );
    expect(rowSubtitle(four)).toBe("Preparing photo 2 of 5");
    const sending = {
      ...four,
      status: "uploading" as const,
      file: { index: 1, count: 5 },
      sentBytes: 1.1 * MB,
      totalBytes: 3.4 * MB,
    };
    expect(rowSubtitle(sending)).toBe("Photo 2 of 5 · 1.1 of 3.4 MB");
  });

  it("a delivery says where it is going", () => {
    const c = job({ status: "delivering", collab: collab() });
    expect(rowSubtitle(c)).toBe("Sending to Safaricom…");
  });

  it("announces only at 25, 50, 75 and 100%", () => {
    expect(announceStep(10, 24)).toBeNull();
    expect(announceStep(24, 26)).toBe(25);
    expect(announceStep(49, 75)).toBe(75);
    expect(announceStep(99, 100)).toBe(100);
    expect(announceStep(60, 60)).toBeNull();
  });
});

describe("the pill (S14)", () => {
  it.each([
    [{ status: "preparing" }, "Preparing…", "spin"],
    [{ status: "uploading", displayPct: 42 }, "Posting · 42%", "progress"],
    [{ status: "reconnecting" }, "Reconnecting…", "warning"],
    [{ status: "waiting_network" }, "Waiting for connection", "paused"],
    [{ status: "waiting_wifi" }, "Waiting for Wi-Fi", "paused"],
    [{ status: "validating" }, "Finishing…", "progress"],
    [{ status: "paused" }, "Post paused · Tap to retry", "warning"],
    [{ status: "failed" }, "Couldn't post · Tap for details", "error"],
  ] as Array<[Partial<Job>, string, string]>)("%j → %s", (over, text, ring) => {
    expect(pillState([job(over)])).toMatchObject({ text, ring });
  });

  it("two or more jobs: 'Posting 2 · 42%', the ring for the first", () => {
    const first = job({ status: "uploading", displayPct: 42 });
    expect(pillState([first, job({ status: "queued" })])).toMatchObject({
      text: "Posting 2 · 42%",
      job: first,
    });
  });

  it("nothing pending, no pill", () => {
    expect(pillState([job({ status: "live" })])).toBeNull();
    expect(pillState([])).toBeNull();
  });
});

describe("the tray (S15)", () => {
  it("title, description and meta", () => {
    const c = job({
      collab: collab(),
      status: "uploading",
      displayPct: 42,
      sentBytes: 18.4 * MB,
      totalBytes: 43.8 * MB,
      etaSeconds: 100,
    });
    expect(trayHeader(c)).toEqual({
      title: "Posting your video",
      description: "Video for Safaricom",
    });
    expect(trayMeta(c)).toBe("42% · 18.4 of 43.8 MB · about 2 min left");
    expect(trayMeta({ ...c, etaSeconds: null })).toBe("42% · 18.4 of 43.8 MB");
    const four = job({}, draft({ media: [photo(), photo(), photo(), photo()] }));
    expect(trayHeader(four).title).toBe("Posting 4 photos");
  });
});

describe("the Live card (S16-b)", () => {
  it("each variant says the right thing and goes to the right place", () => {
    expect(liveCard(job({ status: "live" }))).toEqual({
      title: "You're live",
      sub: "Your video is on the home feed",
      view: { to: "/" },
      sendAgain: false,
    });
    const vid = job({ status: "live", kind: "Video", postId: "p1" });
    expect(liveCard(vid)).toMatchObject({
      sub: "Your reel is in Reels",
      view: { to: "/videos", postId: "p1" },
    });
    expect(liveCard(job({ status: "live", collab: collab() }))).toEqual({
      title: "Delivered to Safaricom",
      sub: "SS-5A000001 · Waiting for Safaricom to approve",
      view: { to: "/collaborations" },
      sendAgain: false,
    });
    expect(liveCard(job({ status: "live_unsent", collab: collab() }))).toEqual({
      title: "Posted, but not sent to Safaricom",
      sub: "Send it to complete the booking.",
      view: null,
      sendAgain: true,
    });
  });

  it("the rate nudge: Premium, the rate not set, not shown this week", () => {
    const base = { isPremium: true, kind: "Reel" as const, rates: { reel_rate: null }, due: true };
    expect(rateNudgeShown(base)).toBe(true);
    expect(rateNudgeShown({ ...base, isPremium: false })).toBe(false);
    expect(rateNudgeShown({ ...base, rates: { reel_rate: 1500 } })).toBe(false);
    expect(rateNudgeShown({ ...base, due: false })).toBe(false);
    expect(rateNudgeShown({ ...base, rates: null })).toBe(false);
    // Owner, 1 Nov 2026: stored Reel is a "video"; its rate field is still reel_rate.
    expect(rateNudgeText("Reel")).toBe("Brands can book you for videos. Set your video rate.");
    expect(rateNudgeText("Video")).toBe("Brands can book you for reels. Set your reel rate.");
  });
});

describe("the handoff flight's geometry (S12)", () => {
  it("moves and scales the stage thumbnail onto the target", () => {
    const from = { left: 16, top: 100, width: 358, height: 448 };
    const to = { left: 28, top: 300, width: 40, height: 50 };
    expect(flipTransform(from, to)).toBe(`translate(12px, 200px) scale(${40 / 358}, ${50 / 448})`);
  });

  it("a target counts only when it is on screen", () => {
    const vp = { width: 390, height: 844 };
    expect(onScreen({ left: 16, top: 700, width: 40, height: 50 }, vp)).toBe(true);
    expect(onScreen({ left: 16, top: -60, width: 40, height: 50 }, vp)).toBe(false);
    expect(onScreen({ left: 16, top: 100, width: 0, height: 0 }, vp)).toBe(false);
  });
});

describe("the network policy (5.4, 5.5, S5-j)", () => {
  it("Wi-Fi only is offered only when the phone says what it is on", () => {
    expect(wifiOnlyOffered(undefined)).toBe(false);
    expect(wifiOnlyOffered("cellular")).toBe(true);
    expect(mustWaitForWifi(true, "cellular")).toBe(true);
    expect(mustWaitForWifi(true, "wifi")).toBe(false);
    expect(mustWaitForWifi(false, "cellular")).toBe(false);
  });

  it("one photo at a time on mobile data, two on Wi-Fi", () => {
    expect(concurrencyFor("cellular")).toBe(1);
    expect(concurrencyFor(undefined)).toBe(1);
    expect(concurrencyFor("wifi")).toBe(2);
  });

  it("the data line shows for 50 MB or more on mobile data or Save-Data", () => {
    expect(showDataLine(DATA_LINE_BYTES, { type: "cellular" })).toBe(true);
    expect(showDataLine(DATA_LINE_BYTES, { type: "wifi", saveData: true })).toBe(true);
    expect(showDataLine(DATA_LINE_BYTES - 1, { type: "cellular" })).toBe(false);
    expect(showDataLine(148 * MB, { type: "wifi" })).toBe(false);
  });
});
