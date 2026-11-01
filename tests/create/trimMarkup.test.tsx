// Trim and Sound as drawn (create-v3 5.2 and 5.7), rendered to static markup: the video tools row
// for a phone that can trim, one that can't (Cover, Preview and the Info button), and VIDEO_TRIM's
// shipped state; the Sound row with and without sound; and the trim panel's sliders and buttons.
import { createElement, createRef } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ActionBar } from "../../src/components/create/ActionBar";
import { ToolsRow } from "../../src/components/create/ToolsRow";
import { SoundPanel } from "../../src/components/create/edit/SoundPanel";
import { TrimPanel } from "../../src/components/create/edit/TrimPanel";
import type { VideoTools } from "../../src/components/create/useVideoTools";
import { draft, video } from "./fixtures";

const reel = (over = {}) => draft({ kind: "Reel", media: [video({ duration: 20 })], ...over });

function row(tools: VideoTools, d = reel()) {
  return renderToStaticMarkup(
    createElement(ToolsRow, {
      draft: d,
      slide: 0,
      coverUrl: null,
      video: tools,
      onTool: () => {},
      onCover: () => {},
      onPreview: () => {},
      onGif: () => {},
      onInfo: () => {},
    }),
  );
}
const labels = (html: string) => [...html.matchAll(/aria-label="([^"]+)"/g)].map((m) => m[1]);
const facts = { duration: 20, keyframes: [0, 1.5, 3, 4.5], hasAudio: true };

describe("the video tools row", () => {
  it("offers Trim, Sound, Cover and Preview where the phone can trim", () => {
    const html = row({ state: "ok", facts });
    expect(labels(html)).toEqual(["Edit tools", "Trim", "Sound", "Cover", "Preview"]);
  });

  it("says a tool changed: a trim, Sound off (with its crossed speaker)", () => {
    const html = row({ state: "ok", facts }, reel({ trim: { start: 4.5, end: 15 }, mute: true }));
    expect(labels(html)).toEqual([
      "Edit tools",
      "Trim, changed",
      "Sound, changed",
      "Cover",
      "Preview",
    ]);
    expect(html).toContain("lucide-volume-x");
  });

  it("leaves the tools out (never greyed) and ends with the Info button where it can't", () => {
    const html = row({ state: "missing", reason: "lowSpace", need: 33_000_000 });
    expect(labels(html)).toEqual([
      "Edit tools",
      "Cover",
      "Preview",
      "Why are some video tools missing?",
    ]);
  });

  it("is v3a's row with VIDEO_TRIM off", () => {
    expect(labels(row({ state: "off" }))).toEqual(["Edit tools", "Cover", "Preview"]);
  });

  it("while checking, holds Trim's and Sound's places so Cover and Preview never move under a finger", () => {
    /** The row's children in order: a button's name, or "slot" for a held place. */
    const order = (html: string) =>
      [
        ...html.matchAll(
          /<(button)[^>]*aria-label="([^"]+)"|<span aria-hidden="true" class="h-14 /g,
        ),
      ].map((m) => (m[1] ? m[2] : "slot"));
    // The check's first moments: nothing to tap yet.
    const held = row({ state: "checking", hold: true });
    expect(order(held)).toEqual(["slot", "slot", "slot", "slot"]);
    expect(held).toContain('aria-busy="true"');
    // Then Cover and Preview in the places they keep once Trim and Sound arrive.
    const waiting = row({ state: "checking", hold: false });
    expect(order(waiting)).toEqual(["slot", "slot", "Cover", "Preview"]);
    expect(order(row({ state: "ok", facts }))).toEqual(["Trim", "Sound", "Cover", "Preview"]);
    // The tab stop is the first button there is.
    expect(waiting).toMatch(/<button[^>]*tabindex="0"[^>]*aria-label="Cover"/);
    expect(row({ state: "ok", facts })).not.toContain("aria-busy");
  });
});

describe("the data line", () => {
  it('wraps instead of cutting "uses mobile data" off on a 360 px phone', () => {
    const html = renderToStaticMarkup(
      createElement(ActionBar, {
        label: "Post reel",
        disabled: false,
        preparing: false,
        keyboard: false,
        dataLine: { size: "107 MB", about: true, waitForWifi: false, onWait: () => {} },
        lowTier: false,
        barRef: createRef<HTMLDivElement>(),
        onPost: () => {},
        onInsert: () => {},
      }),
    );
    const line = html.match(/<span class="([^"]*)">About 107 MB · uses mobile data<\/span>/);
    expect(line).not.toBeNull();
    expect(line![1]).not.toContain("truncate");
    expect(line![1]).toContain("line-clamp-2");
    // Two lines of 18 px fit the row's 40: the bar keeps its height.
    expect(html).toContain("mb-2 flex h-10 items-center");
    expect(html).toContain("leading-[18px]");
  });
});

describe("the Sound panel", () => {
  const sound = (mute: boolean, hasAudio: boolean) =>
    renderToStaticMarkup(createElement(SoundPanel, { mute, hasAudio, onMute: () => {} }));

  it("is one switch, Original sound, on by default, saying what will post", () => {
    const on = sound(false, true);
    expect(on).toContain('role="switch"');
    expect(on).toContain('aria-checked="true"');
    expect(on).toContain("Your video posts with its sound.");
    const off = sound(true, true);
    expect(off).toContain('aria-checked="false"');
    expect(off).toContain("Your video posts with no sound.");
  });

  it("is unavailable, and says so, for a video with no sound", () => {
    const none = sound(false, false);
    expect(none).toContain('aria-disabled="true"');
    expect(none).toContain("disabled");
    expect(none).toContain("This video has no sound.");
  });
});

describe("the Trim panel", () => {
  const panel = (range: { start: number; end: number }, cap = 20) =>
    renderToStaticMarkup(
      createElement(TrimPanel, {
        range,
        duration: 20,
        keyframes: facts.keyframes,
        cap,
        dest: "reel",
        frames: [],
        count: 8,
        lowTier: false,
        playheadRef: createRef<HTMLDivElement>(),
        onRange: () => {},
        onScrub: () => {},
        onCommit: () => {},
        announce: () => {},
      }),
    );

  it("reads the range, where it posts, and has Start and End sliders that speak in seconds", () => {
    const html = panel({ start: 4.5, end: 15 });
    expect(html).toContain("0:04.5 – 0:15.0 · 0:10.5 selected");
    expect(html).toContain("Posts as a Reel on Home");
    expect(html).toMatch(
      /role="slider"[^>]*aria-label="Start"[^>]*aria-valuetext="Start 4.5 seconds"/,
    );
    expect(html).toMatch(/role="slider"[^>]*aria-label="End"[^>]*aria-valuetext="End 15 seconds"/);
    expect(labels(html)).toEqual(
      expect.arrayContaining(["Trim", "End 0.1 seconds earlier", "End 0.1 seconds later"]),
    );
    expect(html).toContain("Earlier cut");
    expect(html).toContain("Later cut");
  });

  it("disables Earlier cut at the first keyframe and Reset when nothing is cut", () => {
    const whole = panel({ start: 0, end: 20 });
    expect(whole).toMatch(/<button[^>]*disabled=""[^>]*>Earlier cut<\/button>/);
    expect(whole).toMatch(/<button[^>]*disabled=""[^>]*>Reset<\/button>/);
    // A Reel capped at 90 s: the whole of a 2-minute clip is 0 to 90.
    expect(panel({ start: 4.5, end: 15 })).not.toMatch(/disabled=""[^>]*>Reset/);
  });
});
