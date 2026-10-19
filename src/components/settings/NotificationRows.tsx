import * as SwitchPrimitive from "@radix-ui/react-switch";
import { Heart, MessageCircle, UserPlus, type LucideIcon } from "lucide-react";

export type NotifPrefs = {
  notif_likes: boolean;
  notif_comments: boolean;
  notif_follows: boolean;
};

const ROWS: { key: keyof NotifPrefs; icon: LucideIcon; title: string; description: string }[] = [
  { key: "notif_likes", icon: Heart, title: "Likes", description: "When someone likes your posts" },
  {
    key: "notif_comments",
    icon: MessageCircle,
    title: "Comments",
    description: "When someone comments on your posts",
  },
  {
    key: "notif_follows",
    icon: UserPlus,
    title: "New followers",
    description: "When someone follows you",
  },
];

/** Three alert switches. The whole row is the tap target, not just the small switch. */
export function NotificationRows({
  prefs,
  onChange,
}: {
  prefs: NotifPrefs;
  onChange: (patch: Partial<NotifPrefs>) => void;
}) {
  return (
    <ul className="divide-y divide-border/60">
      {ROWS.map(({ key, icon: Icon, title, description }) => {
        const id = `settings-${key}`;
        return (
          <li key={key}>
            <label htmlFor={id} className="flex min-h-16 cursor-pointer items-center gap-3 py-3">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-surface-elevated text-foreground/80">
                <Icon className="h-4 w-4" aria-hidden />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold">{title}</span>
                <span className="block text-xs text-pretty text-muted-foreground">
                  {description}
                </span>
              </span>
              <SwitchPrimitive.Root
                id={id}
                checked={prefs[key]}
                onCheckedChange={(checked) => onChange({ [key]: checked })}
                className="relative h-7 w-12 shrink-0 rounded-full bg-surface-elevated ring-1 ring-inset ring-foreground/40 transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary data-[state=checked]:bg-primary data-[state=checked]:ring-primary"
              >
                <SwitchPrimitive.Thumb className="block h-6 w-6 translate-x-0.5 rounded-full bg-white shadow-md transition-transform duration-200 data-[state=checked]:translate-x-[22px] motion-reduce:transition-none" />
              </SwitchPrimitive.Root>
            </label>
          </li>
        );
      })}
    </ul>
  );
}
