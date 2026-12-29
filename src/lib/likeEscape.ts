/**
 * A value for PostgREST's `ilike` taken literally: `\`, `%` and `_` are escaped, so "ian_x" matches
 * only "ian_x" (in any case), never "ianax", and "50%" never matches "50 anything". Postgres's LIKE
 * escape character is the backslash by default. Used where a username is looked up by `ilike`
 * (checkHandleAvailable, unifiedSignIn).
 *
 * PostgREST also reads `*` in a like/ilike value as `%`, and that can't be escaped here: callers
 * pass only values already limited to a handle's characters (checkHandleAvailable's zod rule,
 * unifiedSignIn's `HANDLE_LOOKUP`, a brand username SokoSauti returned as `[a-zA-Z0-9_]`).
 */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}
