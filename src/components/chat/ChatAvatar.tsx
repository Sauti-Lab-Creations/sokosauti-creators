import { Users } from "lucide-react";
import { monogram } from "@/lib/chat/chatFilters";

export type StoryRing = "unseen" | "seen" | null;

/**
 * A chat's picture (creators-social SPEC §5.2): the person's photo; a brand without one gets a
 * two-letter monogram on its own dark tint; a group its picture or the people glyph; anyone else the
 * orange initial. With a live story the picture sits inside a ring: orange while any story is
 * unseen, a faint white line once all are seen.
 */
export function ChatAvatar({
  name,
  photo,
  brand = false,
  group = false,
  size,
  ring = null,
}: {
  name: string;
  photo: string | null | undefined;
  brand?: boolean;
  group?: boolean;
  size: 26 | 34 | 36 | 42 | 44 | 54 | 80;
  ring?: StoryRing;
}) {
  const inset = ring ? (size >= 80 ? 5 : size >= 54 ? 4 : 3) : 0;
  const inner = size - inset * 2;
  const font = size >= 80 ? 26 : size >= 54 ? 19 : size >= 34 ? 14 : 11;
  const box = { width: inner, height: inner, top: inset, left: inset };
  let picture;
  if (photo) {
    picture = (
      <img
        src={photo}
        alt=""
        className="absolute rounded-full bg-surface object-cover"
        style={box}
        data-avatar=""
      />
    );
  } else if (group) {
    picture = (
      <span
        className="absolute grid place-items-center rounded-full bg-surface-elevated text-muted-foreground"
        style={box}
      >
        <Users style={{ width: font + 3, height: font + 3 }} />
      </span>
    );
  } else if (brand) {
    const m = monogram(name);
    picture = (
      <span
        className="absolute grid place-items-center rounded-full font-display font-extrabold tracking-[-0.04em]"
        style={{ ...box, background: m.bg, color: m.fg, fontSize: font - 2 }}
      >
        {m.letters}
      </span>
    );
  } else {
    picture = (
      <span
        className="absolute grid place-items-center rounded-full bg-gradient-primary font-display font-bold text-primary-foreground"
        style={{ ...box, fontSize: font }}
      >
        {(name.replace(/^@/, "").trim()[0] ?? "?").toUpperCase()}
      </span>
    );
  }
  return (
    <span
      aria-hidden
      className="relative block shrink-0 rounded-full"
      style={{ width: size, height: size }}
    >
      {picture}
      {ring && (
        <span
          className={`absolute inset-0 rounded-full ${
            ring === "unseen"
              ? "shadow-[inset_0_0_0_2.5px_var(--primary)]"
              : "shadow-[inset_0_0_0_1.5px_rgb(255_255_255/0.24)]"
          }`}
        />
      )}
    </span>
  );
}
