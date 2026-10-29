// The hidden file inputs (spec S2), always mounted by AppShell next to the flow. A tap that picks
// clicks one of them synchronously (createMachine's `openPicker` effect, through `clickPicker`);
// their answers go to the flow as FILES or PICKER_CANCEL. Every File is read into an array at
// once, because content-URI handles can go stale later.
import { useEffect, useRef } from "react";
import type { PickerInput } from "./createMachine";
import { dispatchCreate, getCreateFlow } from "./createStore";
import {
  PICKER_INPUTS,
  PICKER_NAMES,
  forgetPicker,
  pickerClosed,
  pickerStale,
  registerPickerInput,
} from "./pickers";

export function PickerInputs() {
  // Without the input `cancel` event, a touch on the page after the picker closed is the cancel,
  // sent before the touch's own tap so that tap starts a fresh pick.
  useEffect(() => {
    const onDown = () => {
      if (!pickerStale() || getCreateFlow().s !== "picking") return;
      forgetPicker();
      dispatchCreate({ type: "PICKER_CANCEL" });
    };
    window.addEventListener("pointerdown", onDown, true);
    return () => window.removeEventListener("pointerdown", onDown, true);
  }, []);

  return (
    <>
      {PICKER_NAMES.map((name) => (
        <PickerInputEl key={name} name={name} />
      ))}
    </>
  );
}

function PickerInputEl({ name }: { name: PickerInput }) {
  const ref = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const unregister = registerPickerInput(name, el);
    const onChange = () => {
      const files = Array.from(el.files ?? []);
      const { quick } = pickerClosed(name);
      dispatchCreate(files.length ? { type: "FILES", files } : { type: "PICKER_CANCEL", quick });
    };
    // Chrome 113+: the picker or camera closed with nothing. No message and no haptic.
    const onCancel = () => {
      const { quick } = pickerClosed(name);
      dispatchCreate({ type: "PICKER_CANCEL", quick });
    };
    el.addEventListener("change", onChange);
    el.addEventListener("cancel", onCancel);
    return () => {
      unregister();
      el.removeEventListener("change", onChange);
      el.removeEventListener("cancel", onCancel);
    };
  }, [name]);

  const attrs = PICKER_INPUTS[name];
  return (
    <input
      ref={ref}
      type="file"
      accept={attrs.accept}
      multiple={attrs.multiple}
      capture={attrs.capture}
      className="sr-only"
      tabIndex={-1}
      aria-hidden="true"
    />
  );
}
