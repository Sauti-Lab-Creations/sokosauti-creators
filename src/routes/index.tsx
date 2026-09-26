import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useSuspenseQuery, queryOptions } from "@tanstack/react-query";
import { AppShell } from "@/components/AppShell";
import { ContentCard } from "@/components/ContentCard";
import { CategoryChips } from "@/components/CategoryChips";
import { SearchBar } from "@/components/SearchBar";
import { listPosts } from "@/lib/posts.functions";

type HomePost = Awaited<ReturnType<typeof listPosts>>[number];

export const postsQuery = queryOptions({
  queryKey: ["posts", "home"],
  queryFn: async (): Promise<{ posts: HomePost[]; unavailable: boolean }> => {
    try {
      const posts = await listPosts({ data: { scope: "home" } });
      return { posts, unavailable: false };
    } catch (error) {
      console.error("listPosts failed", error);
      return { posts: [], unavailable: true };
    }
  },
  retry: false,
  // Home feed is hot data: serve from cache for 60s, refresh in background after.
  staleTime: 60_000,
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
  errorComponent: () => (
    <div className="flex min-h-[60vh] flex-col items-center justify-center px-6 text-center">
      <h1 className="font-display text-xl font-bold text-foreground">Undergoing System Maintenance</h1>
      <p className="mt-2 text-sm text-muted-foreground">We will be back soon. Thank you for your patience.</p>
    </div>
  ),
  notFoundComponent: () => <div className="p-6">Not found</div>,
});

function HomePage() {
  const [category, setCategory] = useState<string>("All");
  const { data } = useSuspenseQuery(postsQuery);
  const posts = data.posts;

  const feed = useMemo(
    () => (category === "All" ? posts : posts.filter((p) => p.category === category)),
    [category, posts],
  );

  if (data.unavailable) {
    return (
      <AppShell>
        <div className="flex min-h-[60vh] flex-col items-center justify-center px-6 text-center">
          <h1 className="font-display text-xl font-bold text-foreground">Undergoing System Maintenance</h1>
          <p className="mt-2 text-sm text-muted-foreground">We will be back soon. Thank you for your patience.</p>
        </div>
      </AppShell>
    );
  }

  return (
    <AppShell>
      <div className="space-y-4 pt-1">
        <h1 className="sr-only">SokoSauti Creators Hub — discover Africa&#39;s most creative voices</h1>
        <SearchBar />
        <CategoryChips active={category} onChange={setCategory} />

        <h2 className="sr-only">Featured creator feed</h2>
        <div className="columns-2 gap-3 pt-1 [column-fill:_balance]">
          {feed.map((post) => (
            <div key={post.id} className="mb-3 break-inside-avoid">
              <ContentCard post={post} />
            </div>
          ))}
          {feed.length === 0 && (
            <div className="rounded-2xl bg-surface p-8 text-center">
              <p className="text-sm font-semibold">No posts yet</p>
              <p className="mt-1 text-xs text-muted-foreground">Be the first creator to publish. Tap the + button.</p>
            </div>
          )}
        </div>


      </div>
    </AppShell>
  );
}
