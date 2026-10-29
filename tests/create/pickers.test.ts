// The hidden picker inputs (src/components/create/pickers.ts, spec S2): every picker the flow
// machine asks for has a mounted input with the same set-up, accept lists never name extensions,
// a click clears the value first, and the camera's quick cancel and the stale-picker rule.
import { afterEach, describe, expect, it } from "vitest";
import { pickerFor } from "../../src/components/create/createMachine";
import {
  PICKER_INPUTS,
  PICKER_NAMES,
  QUICK_CANCEL_MS,
  STALE_PICK_MS,
  clickPicker,
  forgetPicker,
  pickerClosed,
  pickerStale,
  registerPickerInput,
  type PickerElement,
} from "../../src/components/create/pickers";
import type { Intent } from "../../src/components/create/types";
import { collab } from "./fixtures";

class FakeInput implements PickerElement {
  value = "C:\\fakepath\\old.jpg";
  accept = "";
  multiple = false;
  attrs = new Map<string, string>();
  clicks = 0;
  setAttribute(name: string, value: string) {
    this.attrs.set(name, value);
  }
  removeAttribute(name: string) {
    this.attrs.delete(name);
  }
  click() {
    this.clicks++;
  }
}

const unregister: Array<() => void> = [];
afterEach(() => {
  unregister.splice(0).forEach((u) => u());
  forgetPicker();
});

function mountAll(): Record<string, FakeInput> {
  const out: Record<string, FakeInput> = {};
  for (const name of PICKER_NAMES) {
    out[name] = new FakeInput();
    unregister.push(registerPickerInput(name, out[name]));
  }
  return out;
}

const INTENTS: Intent[] = ["upload", "record", "photo", "brand", "append", "replace"];

describe("the picker inputs", () => {
  it("every picker the machine asks for is one of the mounted inputs, set up the same way", () => {
    const specs = [
      ...INTENTS.map((i) => pickerFor(i, { collab: collab({ allowedTypes: ["Reel"] }) })),
      pickerFor("brand", { collab: collab({ allowedTypes: ["Photo", "Post"] }) }),
      pickerFor("brand", { collab: collab({ allowedTypes: ["Reel", "Photo"] }) }),
      pickerFor("replace", { media: "video" }),
      pickerFor("replace", { media: "photos" }),
    ];
    for (const spec of specs) {
      const attrs = PICKER_INPUTS[spec.input];
      expect(attrs).toBeDefined();
      expect(spec.accept).toBe(attrs.accept);
      expect(spec.multiple).toBe(attrs.multiple);
      expect(spec.capture).toBe(attrs.capture);
    }
  });

  it("match the S2 table, with MIME types only and never file extensions", () => {
    expect(PICKER_INPUTS).toEqual({
      upload: { accept: "image/*,video/*", multiple: true },
      record: { accept: "video/*", multiple: false, capture: "environment" },
      photo: { accept: "image/*", multiple: false, capture: "environment" },
      images: { accept: "image/*", multiple: true },
      videos: { accept: "video/*", multiple: false },
    });
    for (const name of PICKER_NAMES) expect(PICKER_INPUTS[name].accept).not.toMatch(/\./);
  });
});

describe("clicking a picker", () => {
  it("clears the value, sets the input up and clicks it once, synchronously", () => {
    const inputs = mountAll();
    expect(clickPicker(pickerFor("record"))).toBe(true);
    const el = inputs.record;
    expect(el.clicks).toBe(1);
    expect(el.value).toBe("");
    expect(el.accept).toBe("video/*");
    expect(el.attrs.get("capture")).toBe("environment");
    expect(inputs.upload.clicks).toBe(0);
  });

  it("drops a capture attribute the spec doesn't ask for", () => {
    const inputs = mountAll();
    inputs.upload.setAttribute("capture", "environment");
    clickPicker(pickerFor("upload"));
    expect(inputs.upload.attrs.has("capture")).toBe(false);
  });

  it("says so when no input is mounted (a page without AppShell)", () => {
    expect(clickPicker(pickerFor("upload"))).toBe(false);
  });

  it("an unmounting input only unregisters itself", () => {
    const first = new FakeInput();
    const second = new FakeInput();
    const offFirst = registerPickerInput("upload", first);
    unregister.push(registerPickerInput("upload", second));
    offFirst();
    expect(clickPicker(pickerFor("upload"))).toBe(true);
    expect(second.clicks).toBe(1);
    expect(first.clicks).toBe(0);
  });
});

describe("the picker answering", () => {
  it("a camera that closes within 700 ms is a quick cancel", () => {
    mountAll();
    clickPicker(pickerFor("photo"), 1000);
    expect(pickerClosed("photo", 1000 + QUICK_CANCEL_MS - 1)).toEqual({ quick: true });
    clickPicker(pickerFor("record"), 5000);
    expect(pickerClosed("record", 5000 + QUICK_CANCEL_MS)).toEqual({ quick: false });
  });

  it("the photo picker is never a quick cancel", () => {
    mountAll();
    clickPicker(pickerFor("upload"), 1000);
    expect(pickerClosed("upload", 1001)).toEqual({ quick: false });
  });

  it("an answer with no picker open is not quick", () => {
    expect(pickerClosed("photo", 10)).toEqual({ quick: false });
  });

  it("an open picker goes stale after 500 ms; an answer or forgetting clears it", () => {
    mountAll();
    clickPicker(pickerFor("upload"), 1000);
    expect(pickerStale(1000 + STALE_PICK_MS - 1)).toBe(false);
    expect(pickerStale(1000 + STALE_PICK_MS)).toBe(true);
    pickerClosed("upload", 2000);
    expect(pickerStale(9000)).toBe(false);
    clickPicker(pickerFor("upload"), 1000);
    forgetPicker();
    expect(pickerStale(9000)).toBe(false);
  });
});
