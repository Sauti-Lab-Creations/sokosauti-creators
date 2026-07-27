import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import {
  legacyPiComEmailFor,
  legacyPiEmailFor,
  legacyRootEmailFor,
  piEmailFor,
} from "@/lib/pi-identity";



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
    const me = (await meRes.json()) as {
      uid?: string;
      username?: string;
      roles?: string[];
    };
    if (!me?.uid || !me?.username) {
      throw new Error("Pi profile response missing uid/username");
    }
    const piUid = me.uid;
    const piUsername = me.username;
    const piRoles = Array.isArray(me.roles) ? me.roles : [];


    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    // Deterministic pseudo-email so the same Pi user always maps to the same
    // Supabase auth user without needing a real email.
    const email = piEmailFor(piUsername);
    const legacyEmails = [
      legacyRootEmailFor(piUsername),
      legacyPiEmailFor(piUid),
      legacyPiComEmailFor(piUid),
    ];

    // 2. Ensure a Supabase auth user exists for this Pi identity.
    const { data: created, error: createErr } = await supabaseAdmin.auth.admin.createUser({
      email,
      email_confirm: true,
      user_metadata: {
        pi_uid: piUid,
        pi_username: piUsername,
        pi_roles: piRoles,
        provider: "pi_network",
      },
    });

    let userId: string | undefined = created?.user?.id;

    if (createErr && !userId) {
      // Already exists — look them up (including any legacy address).
      const { data: list } = await supabaseAdmin.auth.admin.listUsers({
        page: 1,
        perPage: 200,
      });
      const match = list?.users?.find(
        (u) => u.email === email || (u.email && legacyEmails.includes(u.email)),
      );
      userId = match?.id;
      // Migrate legacy addresses onto <pi_username>@pi.sokosauti.com and keep
      // the Pi community roles in sync on every sign-in.
      if (userId) {
        await supabaseAdmin.auth.admin.updateUserById(userId, {
          ...(match?.email !== email ? { email, email_confirm: true } : {}),
          user_metadata: {
            ...(match?.user_metadata ?? {}),
            pi_uid: piUid,
            pi_username: piUsername,
            pi_roles: piRoles,
            provider: "pi_network",
          },
        });
      }
    }


    if (!userId) throw new Error("Could not resolve Pi user");


    // 3. Store the Pi username as the SokoSauti handle (Pi usernames are
    //    globally unique on Pi Network — reuse them verbatim). Only fall back
    //    to a suffixed variant if a different SokoSauti account already owns
    //    that exact handle from an earlier email/Google signup.
    const desired =
      piUsername.toLowerCase().replace(/[^a-z0-9_]/g, "").slice(0, 30) ||
      `pi_${piUid.slice(0, 8)}`;

    const { data: existingProfile } = await supabaseAdmin
      .from("profiles")
      .select("id, handle, display_name")
      .eq("id", userId)
      .maybeSingle();

    const { data: handleOwner } = await supabaseAdmin
      .from("profiles")
      .select("id")
      .eq("handle", desired)
      .maybeSingle();

    let finalHandle = desired;
    if (handleOwner && handleOwner.id !== userId) {
      for (let i = 0; i < 10; i++) {
        const candidate = `${desired}${Math.floor(Math.random() * 10000)}`;
        const { data: taken } = await supabaseAdmin
          .from("profiles")
          .select("id")
          .eq("handle", candidate)
          .maybeSingle();
        if (!taken) {
          finalHandle = candidate;
          break;
        }
      }
    }

    if (!existingProfile) {
      await supabaseAdmin.from("profiles").insert({
        id: userId,
        handle: finalHandle,
        display_name: piUsername,
      } as any);
    } else {
      // Keep handle in sync when free, and replace any auto-generated
      // pi_<uid> display_name with the human Pi username. Never overwrite a
      // display name the user has customised themselves.
      const patch: Record<string, unknown> = {};
      if (existingProfile.handle !== finalHandle) patch.handle = finalHandle;
      const currentName = (existingProfile as any).display_name as string | null | undefined;
      if (!currentName || /^pi_[a-f0-9]{6,}/i.test(currentName)) {
        patch.display_name = piUsername;
      }
      if (Object.keys(patch).length > 0) {
        await supabaseAdmin.from("profiles").update(patch as any).eq("id", userId);
      }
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
