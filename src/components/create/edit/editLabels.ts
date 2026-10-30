// The Edit layer's words that depend on a value (create-v3 5.4 and 5.5): a look's name and hint,
// a Light tool's name, and a slider's signed value. Kept apart from the panels so they stay
// component-only modules.
import type { Look } from "@/lib/create/looks";
import { t } from "@/components/create/copy";
import type { LightTool, LookId } from "@/components/create/types";

/** The look's hint, as `look.item.a11y` speaks it. */
export function lookHint(id: LookId): string {
  switch (id) {
    case "original":
      return t("look.original.hint");
    case "jua":
      return t("look.jua.hint");
    case "pwani":
      return t("look.pwani.hint");
    case "soko":
      return t("look.soko.hint");
    case "machweo":
      return t("look.machweo.hint");
    case "kahawa":
      return t("look.kahawa.hint");
    case "mvua":
      return t("look.mvua.hint");
    case "usiku":
      return t("look.usiku.hint");
    case "kivuli":
      return t("look.kivuli.hint");
  }
}

/** The look's name: "Original" is translated, the eight looks are the same in every language. */
export function lookName(look: Look): string {
  return look.id === "original" ? t("look.original") : look.name;
}

/** A Light tool's name. */
export function lightName(tool: LightTool): string {
  switch (tool) {
    case "brightness":
      return t("light.brightness");
    case "contrast":
      return t("light.contrast");
    case "saturation":
      return t("light.saturation");
    case "warmth":
      return t("light.warmth");
    case "fade":
      return t("light.fade");
    case "vignette":
      return t("light.vignette");
  }
}

/** "+12", "−8" (a true minus) or "0". */
export function signed(n: number): string {
  if (n > 0) return `+${n}`;
  if (n < 0) return `−${Math.abs(n)}`;
  return "0";
}
