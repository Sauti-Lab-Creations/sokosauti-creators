// Server-only access rules for the community video normalization flow.
// Only active premium members may participate: they already have full access
// to creator media (so the claim flow cannot leak paywalled originals), and it
// keeps the write path that touches another creator's post accountable.
type ProfileReader = {
  from: (table: string) => {
    select: (cols: string) => {
      eq: (col: string, val: string) => { maybeSingle: () => Promise<{ data: unknown }> };
    };
  };
};

export async function assertCommunityHelper(
  supabase: unknown,
  userId: string,
): Promise<void> {
  const client = supabase as ProfileReader;
  const { data } = await client
    .from("profiles")
    .select("is_premium, premium_expires_at")
    .eq("id", userId)
    .maybeSingle();
  const me = data as { is_premium?: boolean; premium_expires_at?: string | null } | null;
  const active =
    !!me?.is_premium &&
    (!me.premium_expires_at || new Date(me.premium_expires_at).getTime() > Date.now());
  if (!active) throw new Error("Community normalization is limited to premium members");
}
