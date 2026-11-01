// The composer's pure rules (spec S3 to S12): the stage is the feed render, the title and Post
// label follow the draft, the caption counter and accessory buttons, the keyboard state, what a
// Post problem points at (in S5-d's order), photo reorder, Adjust's pan and zoom, the cover slider,
// the swipe that closes the preview, the location chips and where the handoff lands.
import { describe, expect, it, vi } from "vitest";
import {
  CAPTION_MAX,
  aspectName,
  capCaption,
  captionTokens,
  counterTone,
  coverBoxRatio,
  coverKeyStep,
  cropZoom,
  draftLabel,
  draftNoun,
  editsFor,
  fitWindow,
  handoffTarget,
  imageBox,
  insertAtCaret,
  keyboardOpen,
  locationChoices,
  moveItem,
  neighbourShift,
  panCrop,
  photoCrop,
  positionOf,
  postLabel,
  problemView,
  readingPostLabel,
  readingRatio,
  readingEdits,
  readingTitle,
  slideKeyStep,
  reorderTarget,
  savedCrop,
  slideRatio,
  slideFit,
  stageFit,
  stageRatio,
  stageWidth,
  stripThumbHeight,
  swipeCloses,
  timeAt,
  titleA11y,
  titleText,
  visibleRect,
  wholeBoxStyle,
  zoomCrop,
} from "../../src/components/create/composerLogic";
import { findProblem } from "../../src/components/create/createMachine";
import { centerCrop } from "../../src/lib/create/compressImage";
import { collab, draft, photo, video } from "./fixtures";
import { draftSeed, saveDraftFields } from "../../src/lib/create/persist";

const close = (a: number, b: number) => Math.abs(a - b) < 1e-6;

describe("the stage is the feed render (S5 item 3)", () => {
  it("shows a Home video (stored Reel) whole from 9:20 to 16:9, its Home part framed (owner, 1 Nov 2026)", () => {
    // The owner's tall video: all of it, on a 9:16 stage, with the 4:5 middle Home shows framed.
    expect(
      stageRatio(draft({ kind: "Reel", media: [video({ width: 1080, height: 1920 })] })),
    ).toBeCloseTo(9 / 16);
    expect(stageRatio(draft({ kind: "Reel", media: [video({ width: 1080, height: 1080 })] }))).toBe(
      1,
    );
    expect(
      stageRatio(draft({ kind: "Reel", media: [video({ width: 1920, height: 1080 })] })),
    ).toBeCloseTo(16 / 9);
    expect(
      stageRatio(draft({ kind: "Reel", media: [video({ width: 2560, height: 1080 })] })),
    ).toBeCloseTo(16 / 9);
    expect(stageFit("Reel")).toBe("contain");
  });

  it("shows a Video whole between 9:16 and 16:9", () => {
    expect(
      stageRatio(draft({ kind: "Video", media: [video({ width: 1080, height: 1920 })] })),
    ).toBeCloseTo(9 / 16);
    expect(
      stageRatio(draft({ kind: "Video", media: [video({ width: 2560, height: 1080 })] })),
    ).toBeCloseTo(16 / 9);
    expect(stageFit("Video")).toBe("contain");
  });

  it("falls back to 4:5 (Reel) or 16:9 (Video) when the phone can't read the size", () => {
    const unknown = video({ width: 0, height: 0, previewable: false, duration: null });
    expect(stageRatio(draft({ kind: "Reel", media: [unknown] }))).toBe(0.8);
    expect(stageRatio(draft({ kind: "Video", media: [unknown] }))).toBeCloseTo(16 / 9);
  });

  it("frames every slide at the chosen aspect; at Original the stage is photo 1 whole, as it posts", () => {
    const tall = photo({ width: 3024, height: 4032 });
    const wide = photo({ width: 4032, height: 3024 });
    expect(stageRatio(draft({ media: [tall], aspect: "4:5" }))).toBe(0.8);
    expect(stageRatio(draft({ media: [tall], aspect: "1:1" }))).toBe(1);
    // A 3:4 or 9:20 photo posts whole at its own shape (owner, 1 Nov 2026): the stage is that shape,
    // with Home's 4:5 part framed on it; R, the Crop window, stays 4:5.
    expect(stageRatio(draft({ media: [tall], aspect: "original" }))).toBeCloseTo(3 / 4);
    const p920 = photo({ width: 1080, height: 2400 });
    const d920 = draft({ media: [p920], aspect: "original" });
    expect(stageRatio(d920)).toBeCloseTo(9 / 20);
    expect(slideRatio(d920, p920)).toBe(0.8);
    expect(stageRatio(draft({ media: [wide], aspect: "original" }))).toBeCloseTo(4 / 3);
  });

  it("shows a photo of another shape whole at Original, and fills R at 4:5 or with a crop", () => {
    const wide = photo({ key: "w", width: 3000, height: 2000 });
    const tall = photo({ key: "t", width: 1080, height: 1920 });
    const d = draft({ media: [wide, tall], aspect: "original" });
    expect(slideFit(d, wide, 1.5)).toBe("cover");
    expect(slideFit(d, tall, 1.5)).toBe("contain");
    const cropped = { ...d, crops: { t: { x: 0, y: 660, w: 1080, h: 720 } } };
    expect(slideFit(cropped, tall, 1.5)).toBe("cover");
    expect(slideFit({ ...d, aspect: "4:5" }, tall, 0.8)).toBe("cover");
  });

  it("places a whole photo centred in its box, in percent", () => {
    // A 9:16 photo in a 3:2 box: the full height, 37.5 % of the width, from 31.25 %.
    expect(wholeBoxStyle(1080, 1920, 1.5)).toEqual({
      left: "31.25%",
      top: "0%",
      width: "37.5%",
      height: "100%",
    });
    // A 16:9 photo in a 4:5 box: the full width, 45 % of the height, from 27.5 %.
    expect(wholeBoxStyle(1920, 1080, 0.8)).toEqual({
      left: "0%",
      top: "27.5%",
      width: "100%",
      height: "45%",
    });
  });

  it("gives a GIF its own clamped shape, since it posts uncropped", () => {
    const gif = photo({ gif: true, mime: "image/gif", width: 500, height: 250 });
    expect(stageRatio(draft({ media: [gif], aspect: "4:5" }))).toBe(1.91);
  });

  it("reads any pick on a 4:5 skeleton (S3, create-v3 1.4 item 10)", () => {
    expect(readingRatio([{ type: "video/mp4" }])).toBe(0.8);
    expect(readingRatio([{ type: "image/jpeg" }, { type: "image/png" }])).toBe(0.8);
  });

  it("frames every photo of a carousel at photo 1's shape, R (create-v3 1.4 item 3)", () => {
    const wide = photo({ key: "w", width: 3000, height: 2000 });
    const tall = photo({ key: "t", width: 1080, height: 1920 });
    const d = draft({ media: [wide, tall], aspect: "original" });
    expect(slideRatio(d, wide)).toBeCloseTo(1.5);
    expect(slideRatio(d, tall)).toBeCloseTo(1.5);
    // The tall photo's default crop is a 3:2 band across its middle.
    const c = photoCrop(tall, slideRatio(d, tall), {});
    expect(c.w / c.h).toBeCloseTo(1.5, 2);
    expect(c.y + c.h / 2).toBeCloseTo(960, -1);
  });

  it("sizes strip thumbnails at R across 64 px, 34 to 80 tall", () => {
    expect(stripThumbHeight(0.8)).toBe(80);
    expect(stripThumbHeight(1)).toBe(64);
    expect(stripThumbHeight(1.5)).toBe(43);
    expect(stripThumbHeight(1.91)).toBe(34);
    expect(stripThumbHeight(0.5)).toBe(80);
  });

  it("gives the cover box the clip's whole frame, 9:20 to 16:9", () => {
    expect(
      coverBoxRatio(draft({ kind: "Reel", media: [video({ width: 1080, height: 1920 })] })),
    ).toBeCloseTo(9 / 16);
    expect(
      coverBoxRatio(draft({ kind: "Video", media: [video({ width: 1080, height: 2400 })] })),
    ).toBeCloseTo(0.45);
    expect(
      coverBoxRatio(draft({ kind: "Reel", media: [video({ width: 2560, height: 1080 })] })),
    ).toBeCloseTo(16 / 9);
    expect(coverBoxRatio(draft({ kind: "Reel", media: [video({ width: 0, height: 0 })] }))).toBe(
      0.8,
    );
  });

  it("shows the paid label the post will have in the Videos view", () => {
    expect(draftLabel(draft({}))).toBeNull();
    expect(draftLabel(draft({ paid: { on: true, brand: " Tusker " } }))).toEqual({
      kind: "deal",
      brand: "Tusker",
    });
    expect(draftLabel(draft({ paid: { on: false, brand: "Tusker" } }))).toBeNull();
    const now = new Date("2026-11-03T09:00:00Z");
    expect(draftLabel(draft({ collab: collab({ brandUsername: "safaricom" }) }), now)).toEqual({
      kind: "booked",
      brand: { username: "safaricom", name: "Safaricom", handle: null },
      since: now.toISOString(),
    });
  });

  it("narrows once the height cap is reached", () => {
    expect(stageWidth(0.8)).toBe("min(100%, calc(min(56dvh, 520px) * 0.8))");
    expect(stageWidth(9 / 16)).toBe("min(100%, calc(min(56dvh, 520px) * 0.5625))");
  });

  it("shows a photo's own crop, or its centre at the aspect", () => {
    const p = photo({ key: "a", width: 3000, height: 4000 });
    expect(photoCrop(p, "4:5", {})).toEqual(centerCrop(3000, 4000, 0.8));
    const mine = { x: 10, y: 20, w: 1000, h: 1250 };
    expect(photoCrop(p, "4:5", { a: mine })).toBe(mine);
  });

  it("cuts a crop of another shape to the box's centre, as the feed's carousel does", () => {
    const crop = { x: 0, y: 0, w: 2000, h: 1000 };
    expect(visibleRect(crop, 2)).toBe(crop);
    expect(visibleRect(crop, 1)).toEqual({ x: 500, y: 0, w: 1000, h: 1000 });
    expect(visibleRect({ x: 0, y: 0, w: 1000, h: 2000 }, 1)).toEqual({
      x: 0,
      y: 500,
      w: 1000,
      h: 1000,
    });
  });

  it("places the whole image so the crop exactly fills the box", () => {
    expect(imageBox({ x: 500, y: 0, w: 1000, h: 1000 }, 2000, 1000)).toEqual({
      left: "-50%",
      top: "0%",
      width: "200%",
      height: "100%",
    });
  });

  it("names the aspects", () => {
    expect(["4:5", "1:1", "original"].map((a) => aspectName(a as "4:5"))).toEqual([
      "4:5",
      "1:1",
      "Original",
    ]);
  });
});

describe("words that follow the draft", () => {
  it("titles the composer by kind, count and booking (S5 item 1)", () => {
    // Owner, 1 Nov 2026: stored Reel (Home) is a "Video", stored Video (Reels tab) a "Reel".
    expect(titleText(draft({ kind: "Reel", media: [video()] }))).toBe("New video");
    expect(titleText(draft({ kind: "Video", media: [video()] }))).toBe("New reel");
    expect(titleText(draft({ media: [photo()] }))).toBe("New photo");
    expect(titleText(draft({ media: [photo(), photo(), photo(), photo()] }))).toBe("4 photos");
    const long = collab({ brandName: "Safaricom Kenya PLC Marketing" });
    expect(titleText(draft({ kind: "Reel", media: [video()], collab: long }))).toBe(
      "Video for Safaricom Kenya PL…",
    );
    expect(titleA11y("Reel")).toBe("Post type: Video. Change");
    expect(titleA11y("Video")).toBe("Post type: Reel. Change");
  });

  it("guesses the title while the pick is read", () => {
    expect(readingTitle([{ type: "video/mp4" }], null)).toBe("New video");
    expect(readingTitle([{ type: "image/jpeg" }], null)).toBe("New photo");
    expect(readingTitle(Array(12).fill({ type: "image/jpeg" }), null)).toBe("10 photos");
    expect(readingTitle([{ type: "video/mp4" }], collab())).toBe("Video for Safaricom");
  });

  it("the Post label agrees with that title while the pick is read", () => {
    expect(readingPostLabel([{ type: "video/mp4" }], null)).toBe("Post video");
    expect(readingPostLabel([{ type: "image/jpeg" }], null)).toBe("Post photo");
    expect(readingPostLabel(Array(4).fill({ type: "image/jpeg" }), null)).toBe("Post 4 photos");
    expect(readingPostLabel(Array(12).fill({ type: "image/jpeg" }), null)).toBe("Post 10 photos");
    expect(readingPostLabel([{ type: "video/mp4" }], collab())).toBe("Deliver to Safaricom");
  });

  it("puts the type in the Post button, and the brand for a booking (S5 item 9)", () => {
    expect(postLabel(draft({ kind: "Reel", media: [video()] }))).toBe("Post video");
    expect(postLabel(draft({ kind: "Video", media: [video()] }))).toBe("Post reel");
    expect(postLabel(draft({ media: [photo()] }))).toBe("Post photo");
    expect(postLabel(draft({ media: [photo(), photo()] }))).toBe("Post 2 photos");
    expect(postLabel(draft({ kind: "Reel", media: [video()], collab: collab() }))).toBe(
      "Deliver to Safaricom",
    );
  });

  it("names the post in sentences", () => {
    expect(draftNoun(draft({ kind: "Reel", media: [video()] }))).toBe("video");
    expect(draftNoun(draft({ kind: "Video", media: [video()] }))).toBe("reel");
    expect(draftNoun(draft({ media: [photo(), photo(), photo()] }))).toBe("3 photos");
  });
});

describe("the caption (S5 item 6)", () => {
  it("shows the counter from 1,800, amber from 1,950 and red at 2,000", () => {
    expect(counterTone(1799)).toBe("hidden");
    expect(counterTone(1800)).toBe("muted");
    expect(counterTone(1949)).toBe("muted");
    expect(counterTone(1950)).toBe("warn");
    expect(counterTone(2000)).toBe("max");
  });

  it("caps at 2,000 UTF-16 units without splitting an emoji", () => {
    expect(capCaption("a".repeat(2001))).toHaveLength(CAPTION_MAX);
    const cut = capCaption(`${"a".repeat(1999)}😀`);
    expect(cut).toBe("a".repeat(1999));
    expect(capCaption("hello")).toBe("hello");
  });

  it("inserts @ or # at the caret, spaced from the word before", () => {
    expect(insertAtCaret("", 0, 0, "@")).toEqual({ text: "@", caret: 1 });
    expect(insertAtCaret("Hi", 2, 2, "#")).toEqual({ text: "Hi #", caret: 4 });
    expect(insertAtCaret("Hi ", 3, 3, "@")).toEqual({ text: "Hi @", caret: 4 });
    expect(insertAtCaret("Hi there", 3, 8, "#")).toEqual({ text: "Hi #", caret: 4 });
    expect(insertAtCaret("a".repeat(2000), 2000, 2000, "#")).toBeNull();
  });

  it("colours #tags and @handles, not an email address", () => {
    expect(captionTokens("Fun #nairobi with @amina_w, mail a@b.co")).toEqual([
      { text: "Fun ", tag: false },
      { text: "#nairobi", tag: true },
      { text: " with ", tag: false },
      { text: "@amina_w", tag: true },
      { text: ", mail a@b.co", tag: false },
    ]);
    expect(captionTokens("")).toEqual([]);
  });
});

describe("the keyboard (S5-b)", () => {
  it("is open when the visual viewport is more than 150 px short of the layout", () => {
    expect(keyboardOpen({ layoutHeight: 844, visualHeight: 693, baseLayoutHeight: 844 })).toBe(
      true,
    );
    expect(keyboardOpen({ layoutHeight: 844, visualHeight: 694, baseLayoutHeight: 844 })).toBe(
      false,
    );
  });

  it("is open when the layout viewport itself shrank (resizes-content took effect)", () => {
    expect(keyboardOpen({ layoutHeight: 520, visualHeight: 520, baseLayoutHeight: 844 })).toBe(
      true,
    );
    expect(keyboardOpen({ layoutHeight: 800, visualHeight: 800, baseLayoutHeight: 844 })).toBe(
      false,
    );
  });
});

describe("problems on a Post tap (S5-d)", () => {
  it("points the first problem, in order, at its field", () => {
    const all = draft({
      caption: "see www.example.com",
      paid: { on: true, brand: "" },
      location: "visit http://x.co",
    });
    const order: string[] = [];
    let d = all;
    for (;;) {
      const p = findProblem(d);
      if (!p) break;
      order.push(problemView(p, d).target);
      if (p.code === "captionLink") d = { ...d, caption: "" };
      else if (p.code === "paidBrand") d = { ...d, paid: { on: true, brand: "Bata" } };
      else if (p.code === "fieldLink") d = { ...d, location: null };
      else break;
    }
    expect(order).toEqual(["caption", "brand", "location"]);
  });

  it("says why, in the copy module's words", () => {
    const d = draft();
    expect(problemView({ code: "captionLink", match: "www.example.com" }, d)).toEqual({
      target: "caption",
      message: "Links can't be posted. Remove “www.example.com” to post.",
      focus: true,
      error: true,
    });
    expect(problemView({ code: "paidBrand" }, d).message).toBe(
      "Add the brand's name, or turn off Brand deal.",
    );
    expect(problemView({ code: "fieldLink", field: "brand" }, d)).toMatchObject({
      target: "brand",
      message: "Links can't be posted here.",
    });
  });

  it("points an unfunded booking at the brief card, without focusing a field", () => {
    const d = draft({ collab: collab(), preflight: { blocked: "unfunded" } });
    expect(findProblem(d)).toEqual({ code: "unfunded" });
    expect(problemView({ code: "unfunded" }, d)).toEqual({
      target: "brief",
      message: "Safaricom hasn't funded this booking yet. You can deliver once it's paid.",
      focus: false,
      error: true,
    });
  });

  it("treats media still preparing as a wait, not an error", () => {
    expect(problemView({ code: "preparing" }, draft())).toEqual({
      target: "post",
      message: "Preparing…",
      focus: false,
      error: false,
    });
  });
});

describe("the carousel strip (S5 item 5)", () => {
  it("moves an item", () => {
    expect(moveItem(["a", "b", "c", "d"], 0, 2)).toEqual(["b", "c", "a", "d"]);
    expect(moveItem(["a", "b", "c", "d"], 3, 0)).toEqual(["d", "a", "b", "c"]);
    expect(moveItem(["a", "b"], 5, 0)).toEqual(["a", "b"]);
  });

  it("lands a dragged thumbnail by whole 72 px slots, within the strip", () => {
    expect(reorderTarget(1, 30, 4)).toBe(1);
    expect(reorderTarget(1, 40, 4)).toBe(2);
    expect(reorderTarget(1, 500, 4)).toBe(3);
    expect(reorderTarget(1, -200, 4)).toBe(0);
  });

  it("makes room with the neighbours between the two places", () => {
    expect([0, 1, 2, 3].map((i) => neighbourShift(i, 0, 2))).toEqual([0, -72, -72, 0]);
    expect([0, 1, 2, 3].map((i) => neighbourShift(i, 3, 1))).toEqual([0, 72, 72, 0]);
  });
});

describe("Adjust (S7)", () => {
  const W = 3000;
  const H = 4000;
  const R = 0.8;

  it("fits the window at the aspect with a 24 px inset", () => {
    expect(fitWindow(390, 600, 0.8)).toEqual({ w: 342, h: 427.5 });
    expect(fitWindow(390, 300, 1)).toEqual({ w: 252, h: 252 });
  });

  it("reads the zoom of a crop: 1× is the largest crop of its shape", () => {
    const base = centerCrop(W, H, R);
    expect(cropZoom(base, W, H, R)).toBe(1);
    expect(cropZoom({ ...base, w: base.w / 2, h: base.h / 2 }, W, H, R)).toBe(2);
  });

  it("zooms between 1× and 3× around the focus point, inside the photo", () => {
    const base = centerCrop(W, H, R);
    const z2 = zoomCrop(base, W, H, R, 2);
    expect(close(z2.w, base.w / 2)).toBe(true);
    expect(close(z2.x + z2.w / 2, base.x + base.w / 2)).toBe(true);
    expect(close(zoomCrop(base, W, H, R, 9).w, base.w / 3)).toBe(true);
    expect(close(zoomCrop(z2, W, H, R, 0.2).w, base.w)).toBe(true);
    const corner = zoomCrop(base, W, H, R, 2, { x: 0, y: 0 });
    expect(corner.x).toBe(base.x);
    expect(corner.y).toBe(base.y);
  });

  it("pans without uncovering the window", () => {
    const z2 = zoomCrop(centerCrop(W, H, R), W, H, R, 2);
    expect(panCrop(z2, W, H, -10_000, 0).x).toBe(0);
    expect(panCrop(z2, W, H, 10_000, 0).x).toBe(W - z2.w);
    expect(panCrop(z2, W, H, 0, 10_000).y).toBe(H - z2.h);
    expect(panCrop(z2, W, H, 5, 7)).toEqual({ ...z2, x: z2.x + 5, y: z2.y + 7 });
  });

  it("saves whole pixels inside the photo", () => {
    expect(savedCrop({ x: -3.4, y: 10.6, w: 1500.4, h: 1875.5 }, W, H)).toEqual({
      x: 0,
      y: 11,
      w: 1500,
      h: 1876,
    });
  });
});

describe("the cover slider (S8)", () => {
  it("maps between the strip and the clip", () => {
    expect(timeAt(179, 358, 47)).toBeCloseTo(23.5);
    expect(timeAt(-20, 358, 47)).toBe(0);
    expect(timeAt(900, 358, 47)).toBe(47);
    expect(positionOf(23.5, 358, 47)).toBeCloseTo(179);
  });

  it("moves by one frame of N with the arrow and volume keys", () => {
    expect(coverKeyStep("ArrowRight", 10, 40, 8)).toBe(15);
    expect(coverKeyStep("ArrowDown", 2, 40, 8)).toBe(0);
    expect(coverKeyStep("End", 2, 40, 8)).toBe(40);
    expect(coverKeyStep("Home", 20, 40, 8)).toBe(0);
    expect(coverKeyStep("a", 20, 40, 8)).toBeNull();
  });
});

describe("closing the full preview by swipe (S9)", () => {
  it("closes past 120 px or faster than 0.5 px/ms", () => {
    expect(swipeCloses(121, 1000)).toBe(true);
    expect(swipeCloses(100, 1000)).toBe(false);
    expect(swipeCloses(60, 100)).toBe(true);
    expect(swipeCloses(-200, 100)).toBe(false);
  });
});

describe("location chips (S5 item 7)", () => {
  it("lead with the creator's city, then the towns, each once", () => {
    expect(locationChoices("Nairobi")).toEqual([
      "Nairobi",
      "Mombasa",
      "Kisumu",
      "Nakuru",
      "Eldoret",
    ]);
    expect(locationChoices("Thika")[0]).toBe("Thika");
    expect(locationChoices(null)).toHaveLength(5);
  });
});

describe("the handoff (S12)", () => {
  it("flies to the posting row on home near the top, scrolling up", () => {
    expect(
      handoffTarget({ pathname: "/", from: "launcher", scrollY: 800, innerHeight: 844 }),
    ).toEqual({ prefer: "row", scrollTop: true });
  });

  it("flies to the pill further down home, elsewhere, and from Collabs", () => {
    const pill = { prefer: "pill", scrollTop: false };
    expect(
      handoffTarget({ pathname: "/", from: "launcher", scrollY: 1300, innerHeight: 844 }),
    ).toEqual(pill);
    expect(
      handoffTarget({ pathname: "/account", from: "launcher", scrollY: 0, innerHeight: 844 }),
    ).toEqual(pill);
    expect(handoffTarget({ pathname: "/", from: "collab", scrollY: 0, innerHeight: 844 })).toEqual(
      pill,
    );
  });
});

describe("a caption typed while the pick is read", () => {
  function memoryStorage(): Storage {
    const m = new Map<string, string>();
    return {
      get length() {
        return m.size;
      },
      clear: () => m.clear(),
      getItem: (k) => m.get(k) ?? null,
      key: (i) => [...m.keys()][i] ?? null,
      removeItem: (k) => void m.delete(k),
      setItem: (k, v) => void m.set(k, String(v)),
    };
  }

  it("is what gets saved (nothing typed, nothing saved)", () => {
    const seed = draft({ caption: "" });
    expect(readingEdits(seed, {})).toBeNull();
    expect(readingEdits(null, { caption: "Sunday market" })).toBeNull();
    expect(readingEdits(seed, { caption: "Sunday market", topic: "Food" })).toMatchObject({
      id: seed.id,
      caption: "Sunday market",
      topic: "Food",
    });
  });

  it("comes back in the next composer after Back from reading", () => {
    vi.stubGlobal("sessionStorage", memoryStorage());
    vi.stubGlobal("localStorage", memoryStorage());
    try {
      const typed = readingEdits(draft({ caption: "" }), { caption: "Sunday market" });
      saveDraftFields(typed!, Date.now(), "amina");
      expect(draftSeed({ me: { id: "amina", niche: null }, collab: null })).toMatchObject({
        caption: "Sunday market",
        restored: true,
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("belongs to the pick it was typed for: a read that ended without the draft leaks into no other", () => {
    const first = [new File(["a"], "a.jpg")];
    const second = [new File(["b"], "b.jpg")];
    const typed = { files: first, patch: { caption: "Sunday market" } };
    expect(editsFor(typed, first)).toEqual({ caption: "Sunday market" });
    expect(editsFor(typed, second)).toEqual({});
    expect(editsFor(typed, null)).toEqual({});
    expect(editsFor(typed, second)).toBe(editsFor({ files: null, patch: {} }, first));
  });
});

describe("slideKeyStep: the Crop tab's photo switcher (create-v3 5.3)", () => {
  // Photo, GIF, photo, photo.
  const gifs = [false, true, false, false];
  it("moves along with the arrows, past a GIF, wrapping round", () => {
    expect(slideKeyStep(gifs, 0, "ArrowRight")).toBe(2);
    expect(slideKeyStep(gifs, 2, "ArrowLeft")).toBe(0);
    expect(slideKeyStep(gifs, 3, "ArrowDown")).toBe(0);
    expect(slideKeyStep(gifs, 0, "ArrowUp")).toBe(3);
  });

  it("goes to the first and last photo that can be framed with Home and End", () => {
    expect(slideKeyStep([true, false, false, true], 2, "Home")).toBe(1);
    expect(slideKeyStep([true, false, false, true], 1, "End")).toBe(2);
  });

  it("ignores other keys", () => {
    expect(slideKeyStep(gifs, 0, "Enter")).toBeNull();
    expect(slideKeyStep(gifs, 0, " ")).toBeNull();
  });
});
