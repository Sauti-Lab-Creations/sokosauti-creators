/**
 * A value for PostgREST's `ilike` taken literally: `\`, `%` and `_` are escaped, so "ian_x" matches
 * only "ian_x" (in any case), never "ianax", and "50%" never matches "50 anything". Postgres's LIKE
 * escape character is the backslash by default. Used where a username is looked up by `ilike`
 * (checkHandleAvailable, unifiedSignIn).
 */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}
