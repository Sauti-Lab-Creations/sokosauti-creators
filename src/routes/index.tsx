import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useSuspenseQuery, queryOptions } from "@tanstack/react-query";
import { AppShell } from "@/components/AppShell";
import { ContentCard } from "@/components/ContentCard";
import { CategoryChips } from "@/components/CategoryChips";
import { SearchBar } from "@/components/SearchBar";
import { listPosts } from "@/lib/posts.functions";

const postsQuery = queryOptions({
  queryKey: ["posts", "home"],
  queryFn: () => listPosts({ data: { scope: "home" } }),
});

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "SokoSauti Creators Hub — Discover & Collaborate" },
      { name: "description", content: "A digital library of Africa's most creative voices. Discover photo, video and reel work from verified creators." },
      { property: "og:title", content: "SokoSauti Creators Hub — Discover & Collaborate" },
      { property: "og:description", content: "A digital library of Africa's most creative voices. Discover photo, video and reel work from verified creators." },
      { property: "og:url", content: "https://creators.sokosauti.com/" },
      { property: "og:type", content: "website" },
      { name: "twitter:title", content: "SokoSauti Creators Hub" },
      { name: "twitter:description", content: "A digital library of Africa's most creative voices." },
    ],
    links: [
      { rel: "canonical", href: "https://creators.sokosauti.com/" },
    ],
    scripts: [
      {
        type: "application/ld+json",
        children: JSON.stringify({
          "@context": "https://schema.org",
          "@type": "WebSite",
          name: "SokoSauti Creators Hub",
          url: "https://creators.sokosauti.com/",
          potentialAction: {
            "@type": "SearchAction",
            target: "https://creators.sokosauti.com/?q={search_term_string}",
            "query-input": "required name=search_term_string",
          },
        }),
      },
      {
        type: "application/ld+json",
        children: JSON.stringify({
          "@context": "https://schema.org",
          "@type": "CollectionPage",
          name: "SokoSauti Creators Hub Feed",
          url: "https://creators.sokosauti.com/",
          description: "Curated photos, reels and videos from verified African creators.",
        }),
      },
    ],
  }),
  loader: ({ context }) => context.queryClient.ensureQueryData(postsQuery),
  component: HomePage,
  errorComponent: ({ error }) => <div className="p-6 text-sm text-muted-foreground">Couldn&#39;t load feed. Please try again.</div>,
  notFoundComponent: () => <div className="p-6">Not found</div>,
});

function HomePage() {
  const [category, setCategory] = useState<string>("All");
  const [ratios, setRatios] = useState<Record<string, number>>({});
  const { data: posts } = useSuspenseQuery(postsQuery);

  const feed = useMemo(
    () => (category === "All" ? posts : posts.filter((p) => p.category === category)),
    [category, posts],
  );

  const handleRatio = (id: string, r: number) =>
    setRatios((prev) => (prev[id] === r ? prev : { ...prev, [id]: r }));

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

        <div className="grid grid-cols-2 gap-3 pt-1 [grid-auto-flow:dense]">
          {feed.map((post) => {
            const ratio = ratios[post.id];
            // Tall posts (taller than 4:5) take the full row so their length isn't squashed.
            const isTall = ratio !== undefined && ratio < 0.8;
            return (
              <div key={post.id} className={isTall ? "col-span-2" : ""}>
                <ContentCard post={post} onRatio={handleRatio} />
              </div>
            );
          })}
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
