import { createStart, createMiddleware } from "@tanstack/react-start";

import { renderErrorPage } from "./lib/error-page";
import { sanitizeServerFnErrors, userFacingErrorAdapter } from "./lib/serverFnErrors";
import { attachSupabaseAuth } from "@/integrations/supabase/auth-attacher";

const errorMiddleware = createMiddleware().server(async ({ request, next }) => {
  const url = new URL(request.url);
  if (url.pathname.startsWith("/lovable/")) {
    return next();
  }
  try {
    return await next();
  } catch (error) {
    if (error != null && typeof error === "object" && "statusCode" in error) {
      throw error;
    }
    console.error(error);
    return new Response(renderErrorPage(), {
      status: 500,
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  }
});

// Errors people see (AGENTS.md "Errors users see"): every server function's throw leaves through
// sanitizeServerFnErrors (only our own sentences pass; anything else becomes the plain sentence for
// its kind, logged here first), and the adapter carries our sentence to the browser with its code.
export const startInstance = createStart(() => ({
  functionMiddleware: [attachSupabaseAuth, sanitizeServerFnErrors],
  requestMiddleware: [errorMiddleware],
  serializationAdapters: [userFacingErrorAdapter],
}));
