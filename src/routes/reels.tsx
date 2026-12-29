// The Reels tab (owner, 1 Nov 2026: the Videos tab renamed; reels are stored posts.type 'Video').
// Thin: head, search, loader. The page is src/components/reels/ReelsPage.tsx; /videos redirects
// here (src/routes/videos.tsx), keeping `?p=`.
import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { ReelsPage } from "@/components/reels/ReelsPage";
import { watchQuery } from "@/components/reels/watchQuery";

/** `?p=<post id>` puts that reel first (a shared link). */
export const ReelsSearchSchema = z.object({ p: z.string().uuid().optional() });

export const REELS_TITLE = "Reels · SokoSauti Creators Hub";
export const REELS_DESCRIPTION = "Watch full-screen reels from African creators on SokoSauti.";
export const REELS_URL = "https://creators.sokosauti.com/reels";

export const Route = createFileRoute("/reels")({
  head: () => ({
    meta: [
      { title: REELS_TITLE },
      { name: "description", content: REELS_DESCRIPTION },
      { property: "og:title", content: REELS_TITLE },
      { property: "og:description", content: REELS_DESCRIPTION },
      { property: "og:url", content: REELS_URL },
      { property: "og:type", content: "website" },
    ],
    links: [{ rel: "canonical", href: REELS_URL }],
  }),
  validateSearch: (s) => ReelsSearchSchema.parse(s),
  loader: ({ context }) => context.queryClient.ensureQueryData(watchQuery),
  component: ReelsRoute,
  errorComponent: () => (
    <div className="fixed inset-0 z-40 grid place-items-center bg-black px-6 text-center text-white">
      <div>
        <h1 className="text-xl font-bold">Undergoing System Maintenance</h1>
        <p className="mt-2 text-sm text-white/70">
          We will be back soon. Thank you for your patience.
        </p>
      </div>
    </div>
  ),
  notFoundComponent: () => <div className="p-6">Not found</div>,
});

function ReelsRoute() {
  const { p } = Route.useSearch();
  return <ReelsPage sharedPostId={p} />;
}
