import { useEffect, useRef } from "react";
import { Loader2 } from "lucide-react";

/**
 * One save for the whole page. It appears only when a profile or social value
 * differs from what is saved, so there is never a save button to hunt for.
 * Save is the page form's submit button, so Enter in a field saves too.
 */
export function SaveBar({
  dirty,
  saving,
  onDiscard,
}: {
  dirty: boolean;
  saving: boolean;
  onDiscard: () => void;
}) {
  // Saving removes this bar. Without this, keyboard focus would fall to the top of
  // the page, so it moves to the page title instead.
  const wasDirty = useRef(dirty);
  useEffect(() => {
    const was = wasDirty.current;
    wasDirty.current = dirty;
    if (!was || dirty) return;
    const active = document.activeElement;
    if (!active || active === document.body) {
      document.getElementById("settings-title")?.focus({ preventScroll: true });
    }
  }, [dirty]);

  if (!dirty) return null;
  return (
    <div
      role="region"
      aria-label="Unsaved changes"
      className="fixed inset-x-0 bottom-0 z-40 bg-gradient-to-t from-background via-background/85 to-transparent px-4 pb-[max(env(safe-area-inset-bottom),12px)] pt-10 animate-in fade-in slide-in-from-bottom-4 duration-300 motion-reduce:animate-none"
    >
      <div className="mx-auto flex max-w-[520px] items-center gap-3 rounded-2xl bg-surface p-2 pl-4 shadow-card ring-1 ring-border">
        <p className="flex min-w-0 flex-1 items-center gap-2 whitespace-nowrap text-[13px] font-semibold">
          <span
            className="h-2 w-2 shrink-0 rounded-full bg-primary motion-safe:animate-pulse"
            aria-hidden
          />
          Unsaved changes
        </p>
        <button
          type="button"
          onClick={onDiscard}
          disabled={saving}
          className="min-h-11 rounded-xl px-2.5 text-[13px] font-semibold text-muted-foreground transition hover:text-foreground disabled:opacity-50"
        >
          Discard
        </button>
        <button
          type="submit"
          disabled={saving}
          aria-busy={saving}
          className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-primary px-5 text-sm font-bold text-primary-foreground transition active:scale-[0.98] disabled:opacity-60 motion-reduce:active:scale-100"
        >
          {saving && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
          {saving ? "Saving…" : "Save"}
        </button>
      </div>
    </div>
  );
}
