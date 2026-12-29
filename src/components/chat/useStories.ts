import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useSession } from "@/hooks/use-session";
import { listStories } from "@/lib/chat.functions";
import { trayParts } from "@/lib/chat/storyOrder";
import type { StoryGroup } from "@/lib/chat/types";
import type { StoryRing } from "./ChatAvatar";

/**
 * The stories the tray shows, one query (`["stories"]`) shared by the tray, the Chat rows' rings and
 * a conversation's header ring, so a ring never costs another request.
 */
export function useStories() {
  const { user } = useSession();
  const listFn = useServerFn(listStories);
  const query = useQuery({
    queryKey: ["stories"],
    queryFn: () => listFn(),
    enabled: !!user,
    staleTime: 30_000,
  });
  const parts = useMemo(() => trayParts(query.data, user?.id), [query.data, user?.id]);
  /** Someone else's live stories by user id, for the rings on their chat. */
  const byUser = useMemo(() => {
    const map = new Map<string, StoryGroup>();
    for (const g of parts.others) map.set(g.user.id, g);
    return map;
  }, [parts]);
  return { ...query, groups: query.data ?? [], ...parts, byUser, me: user?.id };
}

export const ringOf = (group: StoryGroup | undefined): StoryRing =>
  group ? (group.seen ? "seen" : "unseen") : null;
