import { createFileRoute } from "@tanstack/react-router";
import { useSuspenseQuery, queryOptions } from "@tanstack/react-query";
import { AppShell } from "@/components/AppShell";
import { ContentCard } from "@/components/ContentCard";
import { listPosts } from "@/lib/posts.functions";

const postsQuery = queryOptions({ queryKey: ["posts", "videos"], queryFn: () => listPosts({ data: { scope: "videos" } }) });

export const Route = createFileRoute("/videos")({
  head: () => ({
    meta: [
      { title: "Videos & Reels · SokoSauti Creators Hub" },
      { name: "description", content: "Watch reels and long-form videos from African creators on SokoSauti." },
      { property: "og:title", content: "Videos & Reels · SokoSauti Creators Hub" },
      { property: "og:description", content: "Watch reels and long-form videos from African creators on SokoSauti." },
      { property: "og:url", content: "https://creators.sokosauti.com/videos" },
      { property: "og:type", content: "website" },
    ],
    links: [
      { rel: "canonical", href: "https://creators.sokosauti.com/videos" },
    ],
    scripts: [
      {
        type: "application/ld+json",
        children: JSON.stringify({
          "@context": "https://schema.org",
          "@type": "CollectionPage",
          name: "Videos & Reels",
          url: "https://creators.sokosauti.com/videos",
          description: "Long-form videos and short reels from verified creators.",
        }),
      },
    ],
  }),
  loader: ({ context }) => context.queryClient.ensureQueryData(postsQuery),
  component: VideosPage,
  errorComponent: ({ error }) => <div className="p-6 text-sm text-muted-foreground">Couldn&#39;t load. Please try again.</div>,
  notFoundComponent: () => <div className="p-6">Not found</div>,
});

function VideosPage() {
  const { data: posts } = useSuspenseQuery(postsQuery);
  const videos = posts.filter((p) => p.type === "Video" || p.type === "Reel");

  return (
    <AppShell title="Videos">
      <div className="space-y-4 pt-1">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight">Reels & Videos</h1>
          <p className="text-sm text-muted-foreground">Hover or tap a card to preview the trailer.</p>
        </div>
        <div className="grid grid-cols-2 gap-3">
          {videos.map((p) => <ContentCard key={p.id} post={p} />)}
          {videos.length === 0 && (
            <p className="col-span-2 py-12 text-center text-sm text-muted-foreground">No videos yet.</p>
          )}
        </div>
      </div>
    </AppShell>
  );
}
