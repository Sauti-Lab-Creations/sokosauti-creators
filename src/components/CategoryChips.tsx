import { CATEGORIES } from "@/lib/creator-data";

export function CategoryChips({
  active,
  onChange,
}: {
  active: string;
  onChange: (c: string) => void;
}) {
  return (
    <div className="-mx-5 overflow-x-auto px-5 scrollbar-hide">
      <div className="flex gap-2.5 pb-1">
        {CATEGORIES.map((cat) => {
          const isActive = cat === active;
          return (
            <button
              key={cat}
              type="button"
              onClick={() => onChange(cat)}
              className={`shrink-0 rounded-full px-5 py-2 text-sm font-semibold transition ${
                isActive
                  ? "bg-primary text-primary-foreground"
                  : "bg-chip text-chip-foreground hover:bg-surface-elevated"
              }`}
            >
              <span className={isActive ? "underline underline-offset-4 decoration-2" : ""}>
                {cat}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
