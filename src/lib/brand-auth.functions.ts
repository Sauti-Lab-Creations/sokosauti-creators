import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { escapeLike } from "@/lib/likeEscape";
import { UserFacingError } from "@/lib/userFacingError";
import {
  CAPTCHA_TOKEN_MAX,
  HUMAN_CHECK_REFUSED,
  humanCheckOn,
  isCaptchaRefusal,
} from "@/lib/auth/humanCheck";
import { TURNSTILE_SITE_KEY } from "@/components/auth/TurnstileWidget";

const SignInSchema = z.object({
  identifier: z.string().trim().min(2).max(254),
  password: z.string().min(1).max(256),
  // The browser's human-check token, forwarded to Supabase Auth on the creator path and relayed to
  // SokoSauti's brand check on the brand path (never checked or spent here). Absent while the check
  // is off; Supabase ignores it while its CAPTCHA is off.
  captchaToken: z.string().min(1).max(CAPTCHA_TOKEN_MAX).optional(),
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

export const unifiedSignIn = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => SignInSchema.parse(input))
  .handler(async ({ data }) => {
    // With the check on the page always sends a token: a request without one is refused before any
    // lookup, the same for every name, and is no attempt at all (audit ATK-1, ATK-2).
    if (humanCheckOn(TURNSTILE_SITE_KEY) && !data.captchaToken)
      throw new UserFacingError(HUMAN_CHECK_REFUSED, "human_check");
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
        console.error(
          "[config] brand sign-in: SUPABASE_URL or SUPABASE_PUBLISHABLE_KEY is not set",
        );
        throw new UserFacingError("Sign-in is temporarily unavailable", "unavailable");
      }
      const authClient = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
      const { data: signedIn, error } = await authClient.auth.signInWithPassword({
        email: creatorEmail,
        password: data.password,
        options: { captchaToken: data.captchaToken },
      });
      if (!error && signedIn.session) {
        return {
          kind: "creator" as const,
          access_token: signedIn.session.access_token,
          refresh_token: signedIn.session.refresh_token,
        };
      }
      // Supabase Auth refused the human check (its CAPTCHA is on; the token is missing, spent or
      // invalid): not a wrong password, and not a failed guess for any attempt limit.
      if (isCaptchaRefusal(error)) {
        console.error("[unifiedSignIn creator auth] human check refused", error?.message);
        throw new UserFacingError(HUMAN_CHECK_REFUSED, "human_check");
      }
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
        // SokoSauti checks it (this page runs its widget): its service-role key skips Supabase's own
        // CAPTCHA, so without this the brand path would have no human check (audit ATK-1).
        ...(data.captchaToken ? { captcha_token: data.captchaToken } : {}),
      });
    } catch (error) {
      // SokoSauti never answered: an outage, not a wrong password.
      console.error("[unifiedSignIn brand auth]", error);
      throw new UserFacingError(BRAND_SIGN_IN_DOWN, "unavailable");
    }
    if (response.status === 429)
      throw new UserFacingError("Too many attempts. Please wait and try again.", "rate_limited");
    if (response.status === 403) {
      // SokoSauti refused the relayed human-check token: not a wrong password, never counted.
      const refusal = (await response.json().catch(() => null)) as { error?: unknown } | null;
      if (refusal?.error === "human_check_failed")
        throw new UserFacingError(HUMAN_CHECK_REFUSED, "human_check");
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

    const { error: identityError } = await supabaseAdmin.from("brand_identities").upsert({
      user_id: userId,
      sokosauti_brand_user_id: brand.brand_user_id,
      brand_username: brandUsername,
      business_name: brand.business_name,
      logo_url: brand.logo_url ?? null,
      updated_at: new Date().toISOString(),
    }, { onConflict: "sokosauti_brand_user_id" });
    if (identityError) {
      console.error("[brand-auth] identity upsert failed", identityError);
      throw new UserFacingError("Couldn't link the brand account", "unavailable");
    }

    // A moderator's "Clear profile" (a profile report with a "removed" action) took the logo down:
    // sign-in never puts it back. A failed lookup counts as cleared. The jsonb value goes as a
    // JSON string: an array would be sent as a Postgres array literal (`cs.{...}`), which fails.
    const { count: cleared, error: clearedError } = await (
      supabaseAdmin as unknown as SupabaseClient
    )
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

    await supabaseAdmin.from("user_roles").upsert(
      { user_id: userId, role: "brand" },
      { onConflict: "user_id,role" },
    );

    const { data: link, error: linkError } = await supabaseAdmin.auth.admin.generateLink({ type: "magiclink", email });
    if (linkError || !link.properties?.hashed_token) {
      console.error("[brand-auth] generateLink failed", linkError);
      throw new UserFacingError("Couldn't start the brand session", "unavailable");
    }
    return { kind: "brand" as const, token_hash: link.properties.hashed_token };
  });
