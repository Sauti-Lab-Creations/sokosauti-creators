import { createFileRoute, useNavigate, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Search as SearchIcon, ArrowLeft } from "lucide-react";
import { z } from "zod";
import { AppShell } from "@/components/AppShell";
import { ContentCard } from "@/components/ContentCard";
import { VerifiedBadge } from "@/components/VerifiedBadge";
import { searchAll } from "@/lib/posts.functions";

const SearchParamsSchema = z.object({ q: z.string().optional().default("") });

export const Route = createFileRoute("/search")({
  head: () => ({
    meta: [
      { title: "Search · SokoSauti Creators Hub" },
      { name: "description", content: "Search creators and content on SokoSauti." },
      { name: "robots", content: "noindex, follow" },
      { property: "og:title", content: "Search · SokoSauti Creators Hub" },
      { property: "og:description", content: "Search creators and content on SokoSauti." },
      { property: "og:url", content: "https://creators.sokosauti.com/search" },
      { property: "og:type", content: "website" },
    ],
    links: [{ rel: "canonical", href: "https://creators.sokosauti.com/search" }],
  }),
  validateSearch: (s) => SearchParamsSchema.parse(s),
  component: SearchPage,
  errorComponent: () => <div className="p-6 text-sm text-muted-foreground">Search error.</div>,
  notFoundComponent: () => <div className="p-6">Not found</div>,
});

function SearchPage() {
  const navigate = useNavigate();
  const { q: initialQ } = Route.useSearch();
  const [q, setQ] = useState(initialQ ?? "");
  const [debounced, setDebounced] = useState(initialQ ?? "");
  const searchFn = useServerFn(searchAll);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(q.trim()), 300);
    return () => clearTimeout(t);
  }, [q]);

  useEffect(() => {
    navigate({ to: "/search", search: { q: debounced }, replace: true });
  }, [debounced, navigate]);

  const { data, isFetching } = useQuery({
    queryKey: ["search", debounced],
    queryFn: () => searchFn({ data: { q: debounced } }),
    enabled: debounced.length > 0,
    staleTime: 30_000,
  });

  return (
    <AppShell>
      <div className="space-y-4 pt-1">
        <h1 className="sr-only">Search SokoSauti creators and content</h1>
        <div className="flex items-center gap-2">
          <button onClick={() => navigate({ to: "/" })} aria-label="Back" className="grid h-10 w-10 place-items-center rounded-full bg-surface-elevated">
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div className="flex flex-1 items-center gap-3 rounded-2xl bg-surface px-4 py-3.5">
            <SearchIcon className="h-5 w-5 text-muted-foreground" />
            <input
              autoFocus
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search creators, posts, tags…"
              className="flex-1 bg-transparent text-sm text-foreground placeholder:text-muted-foreground focus:outline-none"
            />
          </div>
        </div>

        {debounced.length === 0 && (
          <p className="pt-10 text-center text-sm text-muted-foreground">Search creators by @username or name, or find content by title, caption, category, or brand.</p>
        )}

        {debounced.length > 0 && isFetching && !data && (
          <p className="pt-10 text-center text-sm text-muted-foreground">Searching…</p>
        )}

        {data && (
          <div className="space-y-6">
            {data.creators.length > 0 && (
              <section>
                <h2 className="mb-2 font-display text-sm font-bold uppercase tracking-wide text-muted-foreground">Creators</h2>
                <ul className="space-y-2">
                  {data.creators.map((c) => (
                    <li key={c.id}>
                      <Link
                        to="/c/$handle"
                        params={{ handle: c.handle }}
                        className="flex items-center gap-3 rounded-2xl bg-surface p-3"
                      >
                        {c.avatar_url ? (
                          <img src={c.avatar_url} alt="" className="h-11 w-11 rounded-full object-cover" />
                        ) : (
                          <span className="grid h-11 w-11 place-items-center rounded-full bg-surface-elevated text-sm font-bold">{c.display_name.charAt(0)}</span>
                        )}
                        <div className="min-w-0 flex-1">
                          <p className="flex items-center gap-1 truncate text-sm font-semibold">
                            {c.display_name}
                            {c.verified && <VerifiedBadge className="h-3.5 w-3.5" />}
                          </p>
                          <p className="truncate text-xs text-muted-foreground">@{c.handle}</p>
                        </div>
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {data.posts.length > 0 && (
              <section>
                <h2 className="mb-2 font-display text-sm font-bold uppercase tracking-wide text-muted-foreground">Posts</h2>
                <div className="columns-2 gap-3 [column-fill:_balance]">
                  {data.posts.map((p) => (
                    <div key={p.id} className="mb-3 break-inside-avoid">
                      <ContentCard post={p} />
                    </div>
                  ))}
                </div>
              </section>
            )}

            {data.creators.length === 0 && data.posts.length === 0 && (
              <p className="pt-10 text-center text-sm text-muted-foreground">No results for "{debounced}".</p>
            )}
          </div>
        )}
      </div>
    </AppShell>
  );
}
