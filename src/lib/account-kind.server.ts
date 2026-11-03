// Server only. Which kind of account a user id is (src/lib/account-kind.ts).

import type { SupabaseClient } from "@supabase/supabase-js";
import type { AccountKind } from "@/lib/account-kind";

/**
 * "brand" when the account has a `brand_identities` row (brand sign-in) OR a `user_roles` role
 * `brand`; otherwise "creator". Read with the service-role client. Throws when either read fails:
 * the directory listing must fail closed (a brand is never listed because a read failed), unlike
 * the chat and profile readers, which only label people and fail open.
 */
export async function accountKind(admin: SupabaseClient, userId: string): Promise<AccountKind> {
  const [identity, role] = await Promise.all([
    admin.from("brand_identities").select("user_id").eq("user_id", userId).limit(1),
    admin.from("user_roles").select("user_id").eq("user_id", userId).eq("role", "brand").limit(1),
  ]);
  // The database's words go to the log; the thrown error is plain (user-safe-errors C27).
  if (identity.error) {
    console.error("[account-kind] brand identity read failed", identity.error);
    throw new Error("account kind read failed");
  }
  if (role.error) {
    console.error("[account-kind] role read failed", role.error);
    throw new Error("account kind read failed");
  }
  return (identity.data?.length ?? 0) > 0 || (role.data?.length ?? 0) > 0 ? "brand" : "creator";
}
