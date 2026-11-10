import { createFileRoute } from "@tanstack/react-router";
import type {} from "@tanstack/react-start";

const BASE_URL = "https://creators.sokosauti.com";
// Same rule as the profile form (account.functions.ts).
const VALID_HANDLE = /^[a-z0-9_]{2,40}$/i;

function xmlEscape(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

interface SitemapEntry {
  path: string;
  changefreq?: "always" | "hourly" | "daily" | "weekly" | "monthly" | "yearly" | "never";
  priority?: string;
}

export const Route = createFileRoute("/sitemap.xml")({
  server: {
    handlers: {
      GET: async () => {
        const entries: SitemapEntry[] = [
          { path: "/", changefreq: "daily", priority: "1.0" },
          { path: "/reels", changefreq: "daily", priority: "0.9" },
          { path: "/collaborations", changefreq: "weekly", priority: "0.7" },
          { path: "/auth", changefreq: "monthly", priority: "0.3" },
          { path: "/account", changefreq: "monthly", priority: "0.3" },
          { path: "/settings", changefreq: "monthly", priority: "0.3" },
          { path: "/privacy", changefreq: "yearly", priority: "0.3" },
          { path: "/terms", changefreq: "yearly", priority: "0.3" },
          { path: "/delete-account", changefreq: "yearly", priority: "0.3" },
          { path: "/child-safety", changefreq: "yearly", priority: "0.3" },
        ];

        // Dynamic creator profile entries
        try {
          const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
          const { data } = await supabaseAdmin
            .from("profiles")
            .select("handle")
            .not("handle", "is", null);
          for (const row of data ?? []) {
            // Handles can be written straight to the table, past the form's
            // check, so skip any that aren't plain handles rather than print
            // them into the XML.
            if (row.handle && VALID_HANDLE.test(row.handle)) {
              entries.push({ path: `/c/${row.handle}`, changefreq: "weekly", priority: "0.6" });
            }
          }
        } catch {
          // ignore: sitemap still served with static entries
        }

        const urls = entries.map((e) =>
          [
            `  <url>`,
            `    <loc>${xmlEscape(BASE_URL + e.path)}</loc>`,
            e.changefreq ? `    <changefreq>${e.changefreq}</changefreq>` : null,
            e.priority ? `    <priority>${e.priority}</priority>` : null,
            `  </url>`,
          ]
            .filter(Boolean)
            .join("\n"),
        );

        const xml = [
          `<?xml version="1.0" encoding="UTF-8"?>`,
          `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">`,
          ...urls,
          `</urlset>`,
        ].join("\n");

        return new Response(xml, {
          headers: {
            "Content-Type": "application/xml",
            "Cache-Control": "public, max-age=3600",
          },
        });
      },
    },
  },
});
