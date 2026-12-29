import { describe, expect, it, vi } from "vitest";

// The sitemap prints creator handles into XML that Google (and anyone) reads. A handle written
// straight to the table, past the profile form's check, must never put markup into it.
const h = vi.hoisted(() => ({ handles: [] as Array<string | null> }));

vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: () => ({
      select: () => ({
        not: async () => ({ data: h.handles.map((handle) => ({ handle })), error: null }),
      }),
    }),
  },
}));

import { Route } from "../../src/routes/sitemap[.]xml";

type Handler = () => Promise<Response>;
const sitemap = async (handles: Array<string | null>) => {
  h.handles = handles;
  const get = (Route as unknown as { options: { server: { handlers: { GET: Handler } } } }).options.server
    .handlers.GET;
  return (await get()).text();
};

describe("sitemap creator handles", () => {
  it("lists plain handles", async () => {
    const xml = await sitemap(["amina_k", "Jo2"]);
    expect(xml).toContain("<loc>https://creators.sokosauti.com/c/amina_k</loc>");
    expect(xml).toContain("<loc>https://creators.sokosauti.com/c/Jo2</loc>");
  });

  it("leaves out a handle that isn't a plain handle, so no markup reaches the XML", async () => {
    const xml = await sitemap([
      "x</loc><script>alert(1)</script><loc>",
      "a&b",
      'q"uote',
      "has space",
      "",
      null,
      "ok_one",
    ]);
    expect(xml).not.toContain("<script>");
    expect(xml).not.toContain("a&b");
    expect(xml).not.toContain('q"uote');
    expect(xml).not.toContain("has space");
    expect(xml).toContain("/c/ok_one</loc>");
    // Every <loc> holds one URL and nothing else.
    for (const loc of xml.match(/<loc>[^<]*<\/loc>/g) ?? []) {
      expect(loc).toMatch(/^<loc>https:\/\/creators\.sokosauti\.com\/[^<>"'&\s]*<\/loc>$/);
    }
    expect((xml.match(/<loc>/g) ?? []).length).toBe((xml.match(/<\/loc>/g) ?? []).length);
  });
});
