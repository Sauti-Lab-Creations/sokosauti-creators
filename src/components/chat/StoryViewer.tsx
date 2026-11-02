import { useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { ChevronLeft, ChevronRight, Flag, X } from "lucide-react";
import { ReportSheet } from "@/components/report/ReportSheet";
import { markStorySeen } from "@/lib/chat.functions";
import { stepStory, type StoryPos } from "@/lib/chat/storyOrder";
import type { StoryGroup } from "@/lib/chat/types";

/** Stories this session has already told the server it saw. */
const told = new Set<string>();

/**
 * The story viewer. A person's stories play oldest to newest from the first unseen one (yours from
 * the oldest); after a person's last story the next person in tray order follows, and after the
 * last person (or your own last story) it closes (creators-social SPEC §8.3, `stepStory`). A story
 * counts as seen once its media has loaded, never during render and never for your own. Others'
 * stories keep their Report flag. (The full-screen viewer of SPEC §8 replaces this layout.)
 */
export function StoryViewer({
  groups,
  me,
  start,
  onClose,
}: {
  groups: StoryGroup[];
  me: string | undefined;
  start: StoryPos;
  onClose: () => void;
}) {
  const [pos, setPos] = useState(start);
  const [loaded, setLoaded] = useState<string | null>(null);
  const [reportOpen, setReportOpen] = useState(false);
  const seenFn = useServerFn(markStorySeen);
  const closeRef = useRef<HTMLButtonElement>(null);
  const group = groups.find((g) => g.user.id === pos.userId);
  const story = group?.stories[pos.index];
  const own = pos.userId === me;

  useEffect(() => {
    if (!story || own || loaded !== story.id || story.seen || told.has(story.id)) return;
    told.add(story.id);
    void seenFn({ data: { story_id: story.id } }).catch(() => told.delete(story.id));
  }, [story, own, loaded, seenFn]);

  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    return () => {
      if (back?.isConnected) back.focus();
    };
  }, []);

  if (!group || !story) return null;

  const step = (dir: 1 | -1) => {
    const next = stepStory(groups, me, pos, dir);
    if (!next) return onClose();
    setPos(next);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={own ? "Your story" : `Stories by ${group.user.display_name || group.user.handle}`}
      onKeyDown={(e) => {
        if (reportOpen) return;
        if (e.key === "Escape") onClose();
        if (e.key === "ArrowRight") step(1);
        if (e.key === "ArrowLeft") step(-1);
      }}
      className="fixed inset-0 z-[70] flex flex-col bg-background/98 backdrop-blur-sm"
    >
      <div className="flex items-center gap-2 px-4 pt-5">
        <div className="flex flex-1 gap-1">
          {group.stories.map((s, idx) => (
            <span
              key={s.id}
              className={`h-0.5 flex-1 rounded-full ${idx <= pos.index ? "bg-primary" : "bg-border"}`}
            />
          ))}
        </div>
        <button
          ref={closeRef}
          type="button"
          onClick={onClose}
          aria-label="Close stories"
          className="grid h-11 w-11 place-items-center text-muted-foreground"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <div className="flex items-center gap-2 px-4 py-3">
        {group.user.avatar_url ? (
          <img src={group.user.avatar_url} alt="" className="h-8 w-8 rounded-full object-cover" />
        ) : (
          <span className="grid h-8 w-8 place-items-center rounded-full bg-gradient-primary text-xs font-bold text-primary-foreground">
            {(group.user.display_name || group.user.handle).slice(0, 1).toUpperCase()}
          </span>
        )}
        <span className="flex-1 text-sm font-semibold">@{group.user.handle}</span>
        {!own && (
          <button
            type="button"
            onClick={() => setReportOpen(true)}
            aria-label="Report story"
            className="grid h-11 w-11 place-items-center rounded-full text-muted-foreground"
          >
            <Flag className="h-4 w-4" />
          </button>
        )}
      </div>

      <div className="relative flex-1 overflow-hidden">
        {story.media_type === "video" ? (
          <video
            key={story.id}
            src={story.media_url}
            autoPlay
            controls
            playsInline
            onLoadedData={() => setLoaded(story.id)}
            className="h-full w-full object-contain"
          />
        ) : (
          <img
            key={story.id}
            src={story.media_url}
            alt={story.caption ?? "Story"}
            onLoad={() => setLoaded(story.id)}
            className="h-full w-full object-contain"
          />
        )}
        <button
          type="button"
          aria-label="Previous story"
          onClick={() => step(-1)}
          className="absolute inset-y-0 left-0 grid w-1/4 place-items-start pl-2 text-muted-foreground"
        >
          <ChevronLeft className="my-auto h-6 w-6 opacity-40" />
        </button>
        <button
          type="button"
          aria-label="Next story"
          onClick={() => step(1)}
          className="absolute inset-y-0 right-0 grid w-1/4 place-items-end pr-2 text-muted-foreground"
        >
          <ChevronRight className="my-auto h-6 w-6 opacity-40" />
        </button>
      </div>

      {story.caption && (
        <p className="px-5 pb-8 pt-3 text-center text-sm text-foreground/90">{story.caption}</p>
      )}
      {reportOpen && (
        <ReportSheet
          subjects={[
            {
              type: "story",
              id: story.id,
              label: "This story",
              name: `Story by @${group.user.handle}`,
            },
            {
              type: "profile",
              id: group.user.id,
              label: `@${group.user.handle}'s account`,
              name: group.user.display_name,
            },
          ]}
          onClose={() => setReportOpen(false)}
        />
      )}
    </div>
  );
}
