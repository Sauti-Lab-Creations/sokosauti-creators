import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { AppShell } from "@/components/AppShell";
import { ContentCard } from "@/components/ContentCard";
import { CategoryChips } from "@/components/CategoryChips";
import { SearchBar } from "@/components/SearchBar";
import { POSTS } from "@/lib/creator-data";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "SokoSauti Creators Hub — Discover. Get inspired. Collaborate." },
      { name: "description", content: "A digital library of Africa's most creative voices. Discover photo, video and reel work from verified creators." },
    ],
  }),
  component: HomePage,
});

function HomePage() {
  const [category, setCategory] = useState<string>("All");

  const feed = useMemo(
    () => (category === "All" ? POSTS : POSTS.filter((p) => p.category === category)),
    [category],
  );

  return (
    <AppShell>
      <div className="space-y-4 pt-1">
        <SearchBar />
        <CategoryChips active={category} onChange={setCategory} />

        <div>
          <div className="flex items-end justify-between">
            <div>
              <h1 className="font-display text-2xl font-bold tracking-tight">Global Creators</h1>
              <p className="text-sm text-muted-foreground">Discover. Get inspired. Collaborate.</p>
            </div>
            <button className="text-sm font-semibold text-primary">See all</button>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 pt-1">
          {feed.map((post) => (
            <ContentCard key={post.id} post={post} />
          ))}
          {feed.length === 0 && (
            <p className="col-span-2 py-12 text-center text-sm text-muted-foreground">
              No creators in this category yet.
            </p>
          )}
        </div>
      </div>
    </AppShell>
  );
}
