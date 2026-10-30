import { useRef, useState, type KeyboardEvent } from "react";
import { haptic } from "@/lib/android/haptics";
import { LIGHT_TOOLS, lightChanged, lightRange } from "@/lib/create/looks";
import { cn } from "@/lib/utils";
import { FOCUS } from "@/components/collab/ui";
import { t } from "@/components/create/copy";
import { STATE_LAYER } from "@/components/create/composerHooks";
import type { Light, LightTool } from "@/components/create/types";
import { EditSlider } from "./EditSlider";
import { lightName, signed } from "./editLabels";

/** The value as spoken: "plus 12", "minus 8" or "0". */
function spoken(n: number): string {
  if (n > 0) return t("light.plus", { n });
  if (n < 0) return t("light.minus", { n: Math.abs(n) });
  return "0";
}

/**
 * The Light tab (create-v3 5.5, 128 px): six chips (a changed one shows a dot and its value), one
 * slider for the chosen tool with a centre detent, and Reset light. Light applies to every photo,
 * after the look.
 */
export function LightPanel({
  light,
  onChange,
  onCommit,
  onReset,
  announce,
}: {
  /** The light shown (the draft's, or a slider being dragged). */
  light: Light;
  onChange: (tool: LightTool, value: number) => void;
  onCommit: (tool: LightTool, value: number) => void;
  onReset: () => void;
  /** Says something politely (a tool put back to 0). */
  announce: (text: string) => void;
}) {
  const [tool, setTool] = useState<LightTool>("brightness");
  const groupRef = useRef<HTMLDivElement>(null);
  const value = light[tool];
  const { min, max } = lightRange(tool);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step =
      e.key === "ArrowRight" || e.key === "ArrowDown"
        ? 1
        : e.key === "ArrowLeft" || e.key === "ArrowUp"
          ? -1
          : 0;
    if (!step) return;
    e.preventDefault();
    const at = LIGHT_TOOLS.indexOf(tool);
    const next = LIGHT_TOOLS[(at + step + LIGHT_TOOLS.length) % LIGHT_TOOLS.length];
    setTool(next);
    requestAnimationFrame(() =>
      groupRef.current?.querySelector<HTMLElement>(`[data-tool="${next}"]`)?.focus(),
    );
  };

  return (
    <div className="pt-1">
      <div className="scrollbar-hide flex items-center gap-2 overflow-x-auto px-4">
        <div
          ref={groupRef}
          role="radiogroup"
          aria-label={t("light.a11y")}
          onKeyDown={onKeyDown}
          className="flex gap-2"
        >
          {LIGHT_TOOLS.map((k) => {
            const on = k === tool;
            const v = light[k];
            const name = lightName(k);
            return (
              <button
                key={k}
                type="button"
                role="radio"
                data-tool={k}
                aria-checked={on}
                tabIndex={on ? 0 : -1}
                onClick={() => setTool(k)}
                className={cn(
                  // 40 tall, with a 48 px hit area.
                  "relative inline-flex h-10 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 text-[13px] font-semibold before:absolute before:-inset-y-1 before:inset-x-0 before:content-['']",
                  on ? "bg-white text-black" : "bg-white/10 text-white",
                  STATE_LAYER,
                  FOCUS,
                )}
              >
                {v !== 0 && (
                  <span
                    aria-hidden
                    className={cn("h-1.5 w-1.5 rounded-full", on ? "bg-black" : "bg-primary")}
                  />
                )}
                {v !== 0 ? t("light.changed", { tool: name, value: signed(v) }) : name}
              </button>
            );
          })}
        </div>
        <button
          type="button"
          disabled={!lightChanged(light)}
          onClick={() => {
            haptic("tick");
            onReset();
          }}
          className={cn(
            "relative inline-flex h-12 shrink-0 items-center whitespace-nowrap rounded-full px-3 text-[13px] font-semibold text-primary disabled:text-white/40",
            STATE_LAYER,
            FOCUS,
          )}
        >
          {t("light.reset")}
        </button>
      </div>
      <div className="mt-2 flex items-center gap-3 px-4">
        <span className="w-10 shrink-0 text-right text-[13px] font-semibold tabular-nums">
          {signed(value)}
        </span>
        <EditSlider
          key={tool}
          value={value}
          min={min}
          max={max}
          label={lightName(tool)}
          valueText={t("light.vt", { tool: lightName(tool), value: spoken(value) })}
          onChange={(v) => onChange(tool, v)}
          onCommit={(v) => onCommit(tool, v)}
          onReset={() => {
            if (value === 0) return;
            onCommit(tool, 0);
            announce(t("light.reset.vt", { tool: lightName(tool) }));
          }}
        />
        <span className="w-10 shrink-0" aria-hidden />
      </div>
    </div>
  );
}
