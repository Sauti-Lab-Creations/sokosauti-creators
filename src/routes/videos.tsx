import { createFileRoute } from "@tanstack/react-router";
import { AppShell } from "@/components/AppShell";
import { ContentCard } from "@/components/ContentCard";
import { POSTS } from "@/lib/creator-data";

export const Route = createFileRoute("/videos")({
  head: () => ({
    meta: [
      { title: "Videos · SokoSauti Creators Hub" },
      { name: "description", content: "Watch reels and long-form videos from African creators." },
    ],
  }),
  component: VideosPage,
});

function VideosPage() {
  const videos = POSTS.filter((p) => p.type === "Video" || p.type === "Reel");

  return (
    <AppShell title="Videos">
      <div className="space-y-4 pt-1">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight">Reels & Videos</h1>
          <p className="text-sm text-muted-foreground">Hover or tap a card to preview the trailer.</p>
        </div>
        <div className="grid grid-cols-2 gap-3">
          {videos.map((p) => (
            <ContentCard key={p.id} post={p} />
          ))}
        </div>
      </div>
    </AppShell>
  );
}
