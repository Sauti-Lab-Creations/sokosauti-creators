import type { SocialForm } from "@/lib/settings/settings-rules";
import { FIELD_INPUT, FIELD_WELL } from "./SettingsPrimitives";
import { cn } from "@/lib/utils";

const PLATFORMS = [{ id: "x", name: "X", mark: "X" }] as const;

type PlatformId = (typeof PLATFORMS)[number]["id"];

const handleKey = (id: PlatformId) => id;
const followersKey = (id: PlatformId) => `${id}Followers` as const;

export function SocialFields({
  form,
  onChange,
  listing = true,
}: {
  form: SocialForm;
  onChange: (patch: Partial<SocialForm>) => void;
  /** The Creator Directory's note on reach; off for a brand account, which is never listed. */
  listing?: boolean;
}) {
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-[minmax(0,1fr)_7.5rem] gap-3 text-xs font-semibold text-muted-foreground">
        <span>Handle</span>
        <span>Followers</span>
      </div>
      {PLATFORMS.map((p) => (
        <div key={p.id} className="space-y-3">
          <div className="flex items-center gap-2.5">
            <span
              aria-hidden
              className="grid h-7 w-7 place-items-center rounded-lg bg-surface-elevated font-display text-[11px] font-bold tracking-wide text-foreground/80"
            >
              {p.mark}
            </span>
            <span className="text-[13px] font-semibold text-foreground/90">{p.name}</span>
          </div>
          <div className="grid grid-cols-[minmax(0,1fr)_7.5rem] gap-3">
            <div className={FIELD_WELL}>
              <span className="text-base text-muted-foreground" aria-hidden>
                @
              </span>
              <input
                id={`settings-${p.id}-handle`}
                aria-label={`${p.name} handle`}
                value={form[handleKey(p.id)].replace(/^@/, "")}
                onChange={(e) => onChange({ [handleKey(p.id)]: e.target.value.replace(/^@/, "") })}
                placeholder="username"
                autoComplete="off"
                autoCapitalize="none"
                className={FIELD_INPUT}
              />
            </div>
            <div className={cn(FIELD_WELL, "px-3")}>
              <input
                id={`settings-${p.id}-followers`}
                aria-label={`${p.name} followers`}
                value={form[followersKey(p.id)]}
                onChange={(e) =>
                  onChange({ [followersKey(p.id)]: e.target.value.replace(/\D/g, "") })
                }
                placeholder="0"
                inputMode="numeric"
                autoComplete="off"
                className={cn(FIELD_INPUT, "text-right tabular-nums")}
              />
            </div>
          </div>
        </div>
      ))}
      {listing ? (
        <p className="text-xs leading-relaxed text-muted-foreground">
          Optional. Your SokoSauti follower count is the main number brands see; this shows your
          reach on X.
        </p>
      ) : null}
    </div>
  );
}
