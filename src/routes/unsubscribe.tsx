import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/unsubscribe")({
  validateSearch: (s: Record<string, unknown>) => ({ token: typeof s.token === "string" ? s.token : "" }),
  head: () => ({
    meta: [
      { title: "Unsubscribe — SokoSauti Creators" },
      { name: "description", content: "Stop app emails from SokoSauti Creators." },
      { property: "og:title", content: "Unsubscribe — SokoSauti Creators" },
      { property: "og:description", content: "Stop app emails from SokoSauti Creators." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: UnsubscribePage,
});

function UnsubscribePage() {
  return (
    <main className="min-h-screen flex items-center justify-center bg-background p-6">
      <div className="max-w-sm w-full text-center space-y-6">
        <h1 className="text-2xl font-semibold text-foreground">Email preferences</h1>
        <p className="text-muted-foreground">This older link is no longer active. Use the unsubscribe link in your latest SokoSauti email.</p>
      </div>
    </main>
  );
}
