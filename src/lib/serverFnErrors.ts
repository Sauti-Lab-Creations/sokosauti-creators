// The server-function boundary for errors (user-safe-errors POLICY 2B), registered in src/start.ts.
//
// TanStack Start sends a thrown server-function error to the browser through its default seroval
// plugins, whose ShallowErrorPlugin keeps only `message`: no class, no `code`, no stack. So:
// - `sanitizeServerFnErrors` (global function middleware) replaces every error but our own
//   sentences with the plain sentence for its kind (toPublicError), after logging it. It wraps the
//   function's own middleware (requireSupabaseAuth), its input validator and its handler.
// - `userFacingErrorAdapter` (serialization adapter, tried before ShallowErrorPlugin) carries a
//   UserFacingError across as itself, with its `code`, so the browser can tell our sentence from
//   anything else and classify it without reading words.
// Kept out of ./userFacingError.ts so components can import that file without TanStack.
import { createMiddleware } from "@tanstack/react-start";
import { createSerializationAdapter } from "@tanstack/react-router";

import { UserFacingError, toPublicError } from "@/lib/userFacingError";

export const sanitizeServerFnErrors = createMiddleware({ type: "function" }).server(
  async ({ next }) => {
    try {
      return await next();
    } catch (e) {
      throw toPublicError(e, "serverfn");
    }
  },
);

type SerializedUserFacingError = { message: string; code: string; userFacing: boolean };

export const userFacingErrorAdapter = createSerializationAdapter({
  key: "user-facing-error",
  test: (value: unknown): value is UserFacingError => value instanceof UserFacingError,
  toSerializable: (e: UserFacingError): SerializedUserFacingError => ({
    message: e.message,
    code: e.code,
    userFacing: e.userFacing,
  }),
  fromSerializable: (v: SerializedUserFacingError) =>
    new UserFacingError(v.message, v.code, v.userFacing),
});
