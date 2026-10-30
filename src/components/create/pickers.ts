// The hidden file inputs behind every pick (spec S2). PickerInputs.tsx mounts one input per accept
// and capture combination in AppShell, so they are in the main bundle and a tap can click one
// synchronously, keeping its user activation. The flow machine names the input (`PickerSpec`);
// `clickPicker` clicks it. Kept apart from the component so the table and the cancel rules are
// tested in node (tests/create/pickers.test.ts).
import type { PickerInput, PickerSpec } from "./createMachine";

/** How each input is set up: `accept` uses MIME types only, never extensions (D3). */
export type PickerAttrs = { accept: string; multiple: boolean; capture?: "environment" };

export const PICKER_INPUTS: Readonly<Record<PickerInput, PickerAttrs>> = {
  // Upload, holding +, and brand work that takes photos and videos.
  upload: { accept: "image/*,video/*", multiple: true },
  record: { accept: "video/*", multiple: false, capture: "environment" },
  photo: { accept: "image/*", multiple: false, capture: "environment" },
  // More photos for a carousel, and photo-only brand work.
  images: { accept: "image/*", multiple: true },
  // Video-only brand work, and replacing a video.
  videos: { accept: "video/*", multiple: false },
};

export const PICKER_NAMES = Object.keys(PICKER_INPUTS) as PickerInput[];

/** A camera that closes this soon after the tap probably never opened (S1-f). */
export const QUICK_CANCEL_MS = 700;

/**
 * A touch on the page this long after a picker opened means the picker has closed. Browsers
 * without the input `cancel` event (before Chrome 113) never say so; the flow then treats that
 * touch as the cancel.
 */
export const STALE_PICK_MS = 500;

/** The part of an HTMLInputElement the registry uses (a fake in tests). */
export type PickerElement = {
  value: string;
  accept: string;
  multiple: boolean;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
  click(): void;
};

const elements = new Map<PickerInput, PickerElement>();
let open: { input: PickerInput; at: number } | null = null;

/** Called by PickerInputs for each mounted input; returns the unregister. */
export function registerPickerInput(name: PickerInput, el: PickerElement): () => void {
  elements.set(name, el);
  return () => {
    if (elements.get(name) === el) elements.delete(name);
  };
}

/**
 * Clicks the input for `spec` now, inside the caller's tap. The value is cleared first, so picking
 * the same file twice still fires `change`. Returns false when no input is mounted (a page without
 * AppShell): the caller then cancels the pick.
 */
export function clickPicker(spec: PickerSpec, now = Date.now()): boolean {
  const el = elements.get(spec.input);
  if (!el) return false;
  el.value = "";
  el.accept = spec.accept;
  el.multiple = spec.multiple;
  if (spec.capture) el.setAttribute("capture", spec.capture);
  else el.removeAttribute("capture");
  open = { input: spec.input, at: now };
  el.click();
  return true;
}

/**
 * The picker behind `input` answered (files or cancel). `quick`: the camera closed within 700 ms of
 * the tap, which twice in a row shows the camera permission hint.
 */
export function pickerClosed(input: PickerInput, now = Date.now()): { quick: boolean } {
  const was = open;
  open = null;
  const camera = input === "record" || input === "photo";
  return { quick: !!was && was.input === input && camera && now - was.at < QUICK_CANCEL_MS };
}

/** A picker was opened at least 500 ms ago and hasn't answered: a touch now means it is gone. */
export function pickerStale(now = Date.now()): boolean {
  return !!open && now - open.at >= STALE_PICK_MS;
}

/** Forgets the open picker (its answer will be ignored). */
export function forgetPicker(): void {
  open = null;
}
