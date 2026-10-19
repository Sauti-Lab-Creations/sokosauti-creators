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
  // profiles.is_premium mirrors the lifecycle row (true while its plan is
  // Premium, renewal window and grace included). premium_expires_at is the
  // period end, which a card renewal may pass before the payment lands.
  const { data } = await client
    .from("profiles")
    .select("is_premium")
    .eq("id", userId)
    .maybeSingle();
  const me = data as { is_premium?: boolean } | null;
  if (!me?.is_premium) throw new Error("Community normalization is limited to premium members");
}
