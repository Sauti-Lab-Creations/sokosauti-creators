// Owner, 2 Nov 2026: "Available for booking should only be available to the creators profile on
// the creator directory and not in the SokoSauti creators app". This app shows nobody's
// availability: not on a profile (anyone's or your own), a card, search, chat or a story. The data
// stays: Collabs keeps the creator's setting, and the listing push still sends it to SokoSauti's
// Creator Directory, the one place it is shown (src/lib/collab/availability.ts).
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AvailabilitySegment } from "../../src/components/collab/BookingPageCard";
import {
  AVAILABILITY_OPTIONS,
  availabilityCopy,
  availabilityText,
} from "../../src/lib/collab/availability";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const SRC = join(ROOT, "src");

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}
const sources = files(SRC).map((path) => ({
  path: relative(ROOT, path),
  text: readFileSync(path, "utf8"),
}));

describe("booking availability is never shown in the creators app", () => {
  it("no file says 'Available for bookings' or 'Limited availability', and the pill component is gone", () => {
    for (const { path, text } of sources) {
      // The module that holds the owner's words in its header comment.
      if (path === "src/lib/collab/availability.ts") continue;
      expect(text, path).not.toMatch(/Available for booking/i);
      expect(text, path).not.toMatch(/Limited availability/i);
      expect(text, path).not.toMatch(/AvailabilityBadge/);
    }
    expect(sources.map((s) => s.path)).not.toContain("src/components/AvailabilityBadge.tsx");
  });

  it("availability_status is read only by Collabs' setting and the directory push", () => {
    const readers = sources
      .filter(({ text }) => text.includes("availability_status"))
      .map(({ path }) => path)
      .sort();
    expect(readers).toEqual([
      "src/integrations/supabase/types.ts",
      "src/lib/collab.functions.ts",
      "src/lib/collab/availability.ts",
      "src/lib/directory.server.ts",
    ]);
  });

  it("the availability words are imported only by Collabs (the setting)", () => {
    const importers = sources
      .filter(({ text }) => text.includes("@/lib/collab/availability"))
      .map(({ path }) => path)
      .sort();
    expect(importers).toEqual([
      "src/components/collab/BookingPageCard.tsx",
      "src/routes/collaborations.tsx",
    ]);
  });

  it("a profile page (anyone's, or your own) carries no availability at all", () => {
    for (const path of [
      "src/routes/c.$handle.tsx",
      "src/routes/account.tsx",
      "src/routes/search.tsx",
    ]) {
      const text = sources.find((s) => s.path === path)?.text ?? "";
      expect(text, path).not.toMatch(/availab/i);
    }
    // The public profile's server read no longer selects it.
    const profileFns = sources.find((s) => s.path === "src/lib/creator-profile.functions.ts")?.text;
    expect(profileFns).not.toContain("availability");
  });
});

describe("Collabs' setting says where it shows: only on the Creator Directory profile", () => {
  it("uses the directory's own words for each choice", () => {
    expect(AVAILABILITY_OPTIONS.map((o) => [o.value, o.label, o.directoryWord])).toEqual([
      ["available", "Available", "Available"],
      ["busy", "Busy", "Busy"],
      ["unavailable", "Unavailable", "Not taking work"],
    ]);
  });

  it("every caption names the SokoSauti Creator Directory profile and says it isn't shown here", () => {
    for (const o of AVAILABILITY_OPTIONS) {
      const caption = availabilityText("caption", o.value);
      expect(caption).toContain(`“${o.directoryWord}”`);
      expect(caption).toContain("SokoSauti Creator Directory profile");
      expect(caption).toContain("It isn't shown in this app.");
    }
    const html = renderToStaticMarkup(
      createElement(AvailabilitySegment, {
        availability: { state: "ready", value: "busy", saving: false },
        onChange: () => undefined,
        onRetry: () => undefined,
      }),
    );
    expect(html).toContain("Brands see “Busy” on your SokoSauti Creator Directory profile.");
  });

  it("has a Swahili draft for every line", () => {
    for (const key of Object.keys(availabilityCopy.en) as Array<keyof typeof availabilityCopy.en>) {
      expect(availabilityCopy.sw[key]).toBeTruthy();
      expect(availabilityCopy.sw[key]).not.toBe(availabilityCopy.en[key]);
      expect(availabilityCopy.sw[key].includes("{word}")).toBe(
        availabilityCopy.en[key].includes("{word}"),
      );
    }
  });
});
