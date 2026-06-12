import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useSession } from "@/hooks/use-session";
import { myInteractions } from "@/lib/posts.functions";

export const MY_INTERACTIONS_KEY = ["my-interactions"] as const;

export function useMyInteractions() {
  const { user } = useSession();
  const fn = useServerFn(myInteractions);
  const q = useQuery({
    queryKey: MY_INTERACTIONS_KEY,
    queryFn: () => fn(),
    enabled: !!user,
    staleTime: 60_000,
  });
  return {
    likedPostIds: new Set(q.data?.likedPostIds ?? []),
    subscribedCreatorIds: new Set(q.data?.subscribedCreatorIds ?? []),
    followingIds: new Set(q.data?.followingIds ?? []),
    savedPostIds: new Set(q.data?.savedPostIds ?? []),
  };
}

export function useInvalidateMyInteractions() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: MY_INTERACTIONS_KEY });
}
