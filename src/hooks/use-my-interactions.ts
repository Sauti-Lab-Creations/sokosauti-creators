import { useMemo } from "react";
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
  // The same Sets until the answer changes: pages memoise on them (Videos ranks its feed with
  // followingIds), and new Sets on every render made those effects run forever.
  const data = q.data;
  return useMemo(
    () => ({
      likedPostIds: new Set(data?.likedPostIds ?? []),
      subscribedCreatorIds: new Set(data?.subscribedCreatorIds ?? []),
      followingIds: new Set(data?.followingIds ?? []),
      savedPostIds: new Set(data?.savedPostIds ?? []),
    }),
    [data],
  );
}

export function useInvalidateMyInteractions() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: MY_INTERACTIONS_KEY });
}
