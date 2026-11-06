// Explicit Vite config for the Cloudflare Workers build (docs/migration/02-runbook.md P2.2).
// This replaces @lovable.dev/vite-tanstack-config with the same plugin set it assembled:
// tailwindcss, tsconfig paths, TanStack Start (server entry src/server.ts), nitro with the
// cloudflare-module preset (build only), and the React plugin. Lovable-only parts are gone:
// the /__l5e asset proxy, the sandbox HMR gate, the error-logger plugins and the prerender shim.
import path from "node:path";
import { defineConfig, loadEnv } from "vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import tsconfigPaths from "vite-tsconfig-paths";
import { nitro } from "nitro/vite";

export default defineConfig(({ command, mode }) => {
  // Load non-VITE server env vars (e.g. SUPABASE_SERVICE_ROLE_KEY) into process.env so server
  // routes can read them in dev and during the build. On Cloudflare they come from Worker secrets.
  const serverEnv = loadEnv(mode, process.cwd(), "");
  Object.assign(process.env, serverEnv);

  return {
    css: { transformer: "lightningcss" },
    resolve: {
      alias: {
        "@": path.resolve(process.cwd(), "src"),
        "entities/lib/decode.js": path.resolve(process.cwd(), "node_modules/entities/lib/decode.js"),
        "entities/lib/encode.js": path.resolve(process.cwd(), "node_modules/entities/lib/encode.js"),
        entities: path.resolve(process.cwd(), "node_modules/entities"),
      },
      dedupe: [
        "react",
        "react-dom",
        "react/jsx-runtime",
        "react/jsx-dev-runtime",
        "@tanstack/react-query",
        "@tanstack/query-core",
      ],
    },
    optimizeDeps: {
      include: ["react", "react-dom", "react-dom/client", "react/jsx-runtime", "react/jsx-dev-runtime"],
    },
    server: { host: "::", port: 8080 },
    plugins: [
      tailwindcss(),
      tsconfigPaths({ projects: ["./tsconfig.json"] }),
      tanstackStart({
        // src/server.ts wraps TanStack Start's server entry with the SSR error page.
        server: { entry: "server" },
        importProtection: {
          behavior: "error",
          client: { files: ["**/server/**"], specifiers: ["server-only"] },
        },
      }),
      // Build only: nitro emits .output/server/index.mjs (ESM worker) + .output/public (static assets).
      // wrangler.jsonc at the repo root is the deploy config; nitro's own generated one is switched off.
      ...(command === "build"
        ? [nitro({ preset: "cloudflare-module", cloudflare: { nodeCompat: true, deployConfig: false } })]
        : []),
      viteReact(),
    ],
  };
});
