import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { listStoryViewers } from "@/lib/chat.functions";
import type { StoryItem } from "@/lib/chat/types";

/** Who viewed one of your stories: one query per story, shared by the footer and the sheet. */
export function useStoryViewers(story: StoryItem | undefined, enabled: boolean) {
  const fn = useServerFn(listStoryViewers);
  return useQuery({
    queryKey: ["story-viewers", story?.id],
    queryFn: () => fn({ data: { story_id: story!.id } }),
    enabled: enabled && !!story,
    staleTime: 30_000,
  });
}
