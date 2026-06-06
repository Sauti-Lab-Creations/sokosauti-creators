import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useSuspenseQuery, queryOptions } from "@tanstack/react-query";
import { AppShell } from "@/components/AppShell";
import { ContentCard } from "@/components/ContentCard";
import { CategoryChips } from "@/components/CategoryChips";
import { SearchBar } from "@/components/SearchBar";
import { listPosts } from "@/lib/posts.functions";

const postsQuery = queryOptions({
  queryKey: ["posts"],
  queryFn: () => listPosts(),
});

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "SokoSauti Creators Hub — Discover. Get inspired. Collaborate." },
      { name: "description", content: "A digital library of Africa's most creative voices. Discover photo, video and reel work from verified creators." },
    ],
  }),
  loader: ({ context }) => context.queryClient.ensureQueryData(postsQuery),
  component: HomePage,
  errorComponent: ({ error }) => <div className="p-6 text-sm text-muted-foreground">Couldn't load feed: {error.message}</div>,
  notFoundComponent: () => <div className="p-6">Not found</div>,
});

function HomePage() {
  const [category, setCategory] = useState<string>("All");
  const { data: posts } = useSuspenseQuery(postsQuery);

  const feed = useMemo(
    () => (category === "All" ? posts : posts.filter((p) => p.category === category)),
    [category, posts],
  );

  return (
    <AppShell>
      <div className="space-y-4 pt-1">
        <SearchBar />
        <CategoryChips active={category} onChange={setCategory} />

        <div className="flex items-end justify-between">
          <div>
            <h1 className="font-display text-2xl font-bold tracking-tight">Global Creators</h1>
            <p className="text-sm text-muted-foreground">Discover. Get inspired. Collaborate.</p>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 pt-1">
          {feed.map((post) => (
            <ContentCard key={post.id} post={post} />
          ))}
          {feed.length === 0 && (
            <div className="col-span-2 rounded-2xl bg-surface p-8 text-center">
              <p className="text-sm font-semibold">No posts yet</p>
              <p className="mt-1 text-xs text-muted-foreground">Be the first creator to publish. Tap the + button.</p>
            </div>
          )}
        </div>
      </div>
    </AppShell>
  );
}
