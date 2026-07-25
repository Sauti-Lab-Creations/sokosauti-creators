import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

/**
 * Validates a Pi Network access token against api.minepi.com, then mints a
 * Supabase magic-link token_hash the client can exchange for a session.
 */
export const piSignIn = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) =>
    z.object({ accessToken: z.string().min(10) }).parse(d),
  )
  .handler(async ({ data }) => {
    // 1. Validate the Pi access token by calling the Pi Platform API.
    const meRes = await fetch("https://api.minepi.com/v2/me", {
      headers: { Authorization: `Bearer ${data.accessToken}` },
    });
    if (!meRes.ok) {
      throw new Error("Invalid Pi access token");
    }
    const me = (await meRes.json()) as { uid?: string; username?: string };
    if (!me?.uid || !me?.username) {
      throw new Error("Pi profile response missing uid/username");
    }
    const piUid = me.uid;
    const piUsername = me.username;

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    // Deterministic pseudo-email so the same Pi user always maps to the same
    // Supabase auth user without needing a real email.
    const email = `pi_${piUid}@pi.sokosauti.local`;

    // 2. Ensure a Supabase auth user exists for this Pi identity.
    const { data: created, error: createErr } = await supabaseAdmin.auth.admin.createUser({
      email,
      email_confirm: true,
      user_metadata: {
        pi_uid: piUid,
        pi_username: piUsername,
        provider: "pi_network",
      },
    });

    let userId: string | undefined = created?.user?.id;

    if (createErr && !userId) {
      // Already exists — look them up.
      const { data: list } = await supabaseAdmin.auth.admin.listUsers({
        page: 1,
        perPage: 200,
      });
      userId = list?.users?.find((u) => u.email === email)?.id;
    }
    if (!userId) throw new Error("Could not resolve Pi user");

    // 3. Ensure a profile row with a unique handle derived from the Pi username.
    const { data: existingProfile } = await supabaseAdmin
      .from("profiles")
      .select("id, handle")
      .eq("id", userId)
      .maybeSingle();

    if (!existingProfile) {
      const base = piUsername.toLowerCase().replace(/[^a-z0-9_]/g, "").slice(0, 20) || "pi_user";
      let handle = base;
      for (let i = 0; i < 10; i++) {
        const { data: taken } = await supabaseAdmin
          .from("profiles")
          .select("id")
          .eq("handle", handle)
          .maybeSingle();
        if (!taken) break;
        handle = `${base}${Math.floor(Math.random() * 10000)}`;
      }
      await supabaseAdmin.from("profiles").insert({
        id: userId,
        handle,
        display_name: piUsername,
      } as any);
    }

    // 4. Mint a magic-link token_hash the client will verify to get a session.
    const { data: link, error: linkErr } = await supabaseAdmin.auth.admin.generateLink({
      type: "magiclink",
      email,
    });
    if (linkErr || !link?.properties?.hashed_token) {
      throw new Error("Failed to mint Pi session token");
    }

    return {
      email,
      token_hash: link.properties.hashed_token,
      pi_username: piUsername,
    };
  });
