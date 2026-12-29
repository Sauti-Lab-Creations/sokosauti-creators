import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { escapeLike } from "@/lib/likeEscape";
import { UserFacingError } from "@/lib/userFacingError";

const SignInSchema = z.object({
  identifier: z.string().trim().min(2).max(254),
  password: z.string().min(1).max(256),
});

/** A brand sign-in SokoSauti could not judge (no answer, or a 5xx): never "wrong password". */
const BRAND_SIGN_IN_DOWN = "Sign-in is temporarily unavailable. Try again in a few minutes.";

/** The characters a handle is made of (lower-cased); only such a name is looked up by `ilike`. */
const HANDLE_LOOKUP = /^[a-z0-9_.]{2,40}$/;

const BrandResponseSchema = z.object({
  ok: z.literal(true),
  brand: z.object({
    brand_user_id: z.string().min(1).max(200),
    username: z.string().regex(/^[a-zA-Z0-9_]{2,40}$/),
    business_name: z.string().min(1).max(160),
    logo_url: z.string().url().nullable().optional(),
  }),
});

type SignInInput = z.infer<typeof SignInSchema>;
type SignInResult =
  | { kind: "creator"; access_token: string; refresh_token: string }
  | { kind: "brand"; token_hash: string };

/** Supabase Auth gave no verdict on the password: its own limit (it sees our Worker), or an outage. */
function authOutage(error: { status?: number; name?: string } | null): boolean {
  return (
    !!error &&
    (error.name === "AuthRetryableFetchError" ||
      !error.status ||
      error.status === 429 ||
      error.status >= 500)
  );
}

/**
 * @handle or email and a password, checked on the server (creators), or relayed to SokoSauti (brands
 * and any name no creator has). Throttled first (security week 1, CR-S1;
 * src/lib/auth/signInThrottle.server.ts): in 15 minutes, 5 failures per identifier, and per visitor
 * address 100 (IPv4, often shared by a mobile carrier) or 20 (an IPv6 /64, or an unreadable address),
 * counted the same for a name nobody has, so the answers never say whether an account exists.
 * A wrong password, an unknown name and a right password for an address not confirmed yet are failures;
 * a success, and anything that gave no verdict on the password, don't count. This covers the app's own
 * sign-in only: Supabase Auth's password grant can be called directly with the public key, where only
 * Supabase's own limits apply (attack review ATK-M2; Supabase Auth's CAPTCHA closes it).
 */
export const unifiedSignIn = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => SignInSchema.parse(input))
  .handler(async ({ data }): Promise<SignInResult> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { startSignInAttempt, TOO_MANY_TRIES } = await import("@/lib/auth/signInThrottle.server");
    const { clientAddress } = await import("@/lib/auth/clientAddress");
    const attempt = await startSignInAttempt(
      supabaseAdmin as unknown as SupabaseClient,
      data.identifier,
      clientAddress(getRequest()?.headers),
    );
    if (attempt.locked) throw new UserFacingError(TOO_MANY_TRIES, "rate_limited");
    try {
      const result = await signInOnce(data);
      await attempt.succeeded();
      return result;
    } catch (e) {
      if (!(e instanceof UserFacingError && e.code === "credentials")) await attempt.forget();
      throw e;
    }
  });

/** One sign-in, after the throttle let it through. */
async function signInOnce(data: SignInInput): Promise<SignInResult> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const identifier = data.identifier.replace(/^@/, "").toLowerCase();
  let creatorEmail = data.identifier.includes("@") ? data.identifier.trim().toLowerCase() : null;

  // A username is looked up only when it is made of a handle's characters: PostgREST also reads
  // `*` in an ilike value as a wildcard (escapeLike can't escape it), so "ia*" would otherwise
  // try the password against whichever single handle starts with "ia".
  if (!creatorEmail && HANDLE_LOOKUP.test(identifier)) {
    const { data: profile } = await supabaseAdmin
      .from("profiles")
      .select("id")
      .ilike("handle", escapeLike(identifier))
      .maybeSingle();
    if (profile) {
      // Linked brand accounts also have a profile handle, but their password
      // lives on SokoSauti.com — send them through the brand flow instead.
      const { data: brandLink } = await supabaseAdmin
        .from("brand_identities")
        .select("user_id")
        .eq("user_id", profile.id)
        .maybeSingle();
      if (!brandLink) {
        const { data: authUser } = await supabaseAdmin.auth.admin.getUserById(profile.id);
        creatorEmail = authUser.user?.email ?? null;
      }
    }
  }

  if (creatorEmail) {
    const url = process.env["SUPABASE_URL"];
    const key = process.env["SUPABASE_PUBLISHABLE_KEY"];
    if (!url || !key) {
      console.error("[config] brand sign-in: SUPABASE_URL or SUPABASE_PUBLISHABLE_KEY is not set");
      throw new UserFacingError("Sign-in is temporarily unavailable", "unavailable");
    }
    const authClient = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: signedIn, error } = await authClient.auth.signInWithPassword({
      email: creatorEmail,
      password: data.password,
    });
    if (!error && signedIn.session) {
      return {
        kind: "creator" as const,
        access_token: signedIn.session.access_token,
        refresh_token: signedIn.session.refresh_token,
      };
    }
    if (authOutage(error)) {
      // Supabase's own limit (it sees the Worker, not the visitor) or an outage: the password was not
      // judged, so it isn't called wrong and isn't counted.
      console.error("[unifiedSignIn creator auth] no verdict", error?.status);
      throw new UserFacingError(BRAND_SIGN_IN_DOWN, "unavailable");
    }
    // A wrong password, or a right one for an address not confirmed yet: the same words, and both
    // count as a failure. Not counting the second let the lock show that a guess was right (attack
    // review ATK-L2); the person still can't sign in before confirming.
    // A matching creator account exists, so this is simply a wrong password.
    throw new UserFacingError("Incorrect username or password", "credentials");
  }

  const { signedSokoSautiPost, brandInternalEmail } = await import("@/lib/sokosauti-sync.server");
  let response: Response;
  try {
    // The visitor's address rides inside the signed body so SokoSauti can
    // throttle password guessing per address across both sign-in routes
    // (an empty value lands in its shared "unknown" bucket).
    const clientIp = getRequest()?.headers.get("cf-connecting-ip")?.trim() ?? "";
    response = await signedSokoSautiPost("/api/public/creators/brand-auth", {
      username: identifier,
      password: data.password,
      client_ip: clientIp,
    });
  } catch (error) {
    // SokoSauti never answered: an outage, not a wrong password.
    console.error("[unifiedSignIn brand auth]", error);
    throw new UserFacingError(BRAND_SIGN_IN_DOWN, "unavailable");
  }
  if (response.status === 429) {
    // SokoSauti's own brand throttle (15 minutes, per username and per address, as ours).
    const { TOO_MANY_TRIES } = await import("@/lib/auth/signInThrottle.server");
    throw new UserFacingError(TOO_MANY_TRIES, "rate_limited");
  }
  if (response.status >= 500) {
    // SokoSauti's own outage or publish window (500 "Internal error", 503): the password was not
    // judged, so the person is not told it was wrong.
    console.error("[unifiedSignIn brand auth] status", response.status);
    throw new UserFacingError(BRAND_SIGN_IN_DOWN, "unavailable");
  }
  if (!response.ok) throw new UserFacingError("Incorrect username or password", "credentials");

  const parsed = BrandResponseSchema.safeParse(await response.json());
  if (!parsed.success) throw new Error("Brand sign-in returned an invalid response");
  const brand = parsed.data.brand;
  const brandUsername = brand.username.toLowerCase();

  const { data: identity } = await supabaseAdmin
    .from("brand_identities")
    .select("user_id")
    .eq("sokosauti_brand_user_id", brand.brand_user_id)
    .maybeSingle();
  let userId = identity?.user_id;
  const email = await brandInternalEmail(brand.brand_user_id);

  if (!userId) {
    const { data: clash } = await supabaseAdmin
      .from("profiles")
      .select("id")
      .ilike("handle", escapeLike(brandUsername))
      .maybeSingle();
    if (clash)
      throw new UserFacingError(
        "This brand username is already used by a creator account",
        "brand_taken",
      );

    const { data: created, error } = await supabaseAdmin.auth.admin.createUser({
      email,
      email_confirm: true,
      user_metadata: {
        handle: brandUsername,
        display_name: brand.business_name,
        avatar_url: brand.logo_url ?? null,
        provider: "sokosauti_brand",
      },
    });
    if (error || !created.user) {
      console.error("[brand-auth] createUser failed", error);
      throw new UserFacingError("Couldn't create the linked brand account", "unavailable");
    }
    userId = created.user.id;
  }

  const { data: usernameOwner } = await supabaseAdmin
    .from("profiles")
    .select("id")
    .ilike("handle", escapeLike(brandUsername))
    .neq("id", userId)
    .maybeSingle();
  if (usernameOwner)
    throw new UserFacingError(
      "This brand username is already used by another account",
      "brand_taken",
    );

  // A suspended account (child safety moderation) cannot sign in, and its profile is not refreshed.
  const { refuseIfSuspended } = await import("@/lib/reports.server");
  await refuseIfSuspended(supabaseAdmin as never, userId);

  const { error: identityError } = await supabaseAdmin.from("brand_identities").upsert(
    {
      user_id: userId,
      sokosauti_brand_user_id: brand.brand_user_id,
      brand_username: brandUsername,
      business_name: brand.business_name,
      logo_url: brand.logo_url ?? null,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "sokosauti_brand_user_id" },
  );
  if (identityError) {
    console.error("[brand-auth] identity upsert failed", identityError);
    throw new UserFacingError("Couldn't link the brand account", "unavailable");
  }

  // A moderator's "Clear profile" (a profile report with a "removed" action) took the logo down:
  // sign-in never puts it back. A failed lookup counts as cleared. The jsonb value goes as a
  // JSON string: an array would be sent as a Postgres array literal (`cs.{...}`), which fails.
  const { count: cleared, error: clearedError } = await (supabaseAdmin as unknown as SupabaseClient)
    .from("content_reports")
    .select("id", { count: "exact", head: true })
    .eq("target_type", "profile")
    .eq("target_id", userId)
    .contains("history", JSON.stringify([{ action: "removed" }]));
  if (clearedError)
    console.error("[brand-auth] cleared-logo check failed", userId, clearedError.message);
  const keepLogoOff = !!clearedError || (cleared ?? 0) > 0;
  const { error: profileError } = await supabaseAdmin
    .from("profiles")
    .update({
      handle: brandUsername,
      display_name: brand.business_name,
      ...(keepLogoOff ? {} : { avatar_url: brand.logo_url ?? null }),
    })
    .eq("id", userId);
  if (profileError) {
    console.error("[brand-auth] profile refresh failed", profileError);
    throw new UserFacingError("Couldn't refresh the brand profile", "unavailable");
  }

  await supabaseAdmin
    .from("user_roles")
    .upsert({ user_id: userId, role: "brand" }, { onConflict: "user_id,role" });

  const { data: link, error: linkError } = await supabaseAdmin.auth.admin.generateLink({
    type: "magiclink",
    email,
  });
  if (linkError || !link.properties?.hashed_token) {
    console.error("[brand-auth] generateLink failed", linkError);
    throw new UserFacingError("Couldn't start the brand session", "unavailable");
  }
  return { kind: "brand" as const, token_hash: link.properties.hashed_token };
}
