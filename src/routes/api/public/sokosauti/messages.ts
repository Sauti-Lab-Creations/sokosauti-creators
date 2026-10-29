import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

const IncomingMessageSchema = z.object({
  brand_user_id: z.string().min(1).max(200),
  thread_id: z.string().uuid(),
  message: z.object({
    id: z.string().startsWith("ss:").max(200),
    body: z.string().trim().min(1).max(2000),
    created_at: z.string().datetime(),
  }),
});

export const Route = createFileRoute("/api/public/sokosauti/messages")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const rawBody = await request.text();
        try {
          const { verifySokoSautiRequest } = await import("@/lib/sokosauti-sync.server");
          if (!(await verifySokoSautiRequest(request, rawBody))) {
            return Response.json({ error: "unauthorized" }, { status: 401 });
          }
        } catch {
          return Response.json({ error: "unavailable" }, { status: 503 });
        }

        let input: unknown;
        try {
          input = JSON.parse(rawBody);
        } catch {
          return Response.json({ error: "invalid request" }, { status: 400 });
        }
        const parsed = IncomingMessageSchema.safeParse(input);
        if (!parsed.success) return Response.json({ error: "invalid request" }, { status: 400 });

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { data: brand } = await supabaseAdmin
          .from("brand_identities")
          .select("user_id")
          .eq("sokosauti_brand_user_id", parsed.data.brand_user_id)
          .maybeSingle();
        if (!brand) return Response.json({ error: "not found" }, { status: 404 });
        // A suspended brand account (src/lib/reports.server.ts) cannot write into creators' chats.
        // If that can't be checked, SokoSauti retries later.
        const { suspendedIdsStrict } = await import("@/lib/reports.server");
        let suspended: Set<string>;
        try {
          suspended = await suspendedIdsStrict(supabaseAdmin as never, [brand.user_id]);
        } catch {
          return Response.json({ error: "unavailable" }, { status: 503 });
        }
        if (suspended.has(brand.user_id)) {
          return Response.json({ error: "suspended" }, { status: 403 });
        }

        const { data: participant } = await supabaseAdmin
          .from("conversation_participants")
          .select("conversation_id")
          .eq("conversation_id", parsed.data.thread_id)
          .eq("user_id", brand.user_id)
          .maybeSingle();
        if (!participant) return Response.json({ error: "not found" }, { status: 404 });

        const { error } = await supabaseAdmin.from("messages").upsert({
          conversation_id: parsed.data.thread_id,
          sender_id: brand.user_id,
          body: parsed.data.message.body,
          created_at: parsed.data.message.created_at,
          external_id: parsed.data.message.id,
        }, { onConflict: "external_id", ignoreDuplicates: true });
        if (error) return Response.json({ error: "unavailable" }, { status: 503 });

        await supabaseAdmin.from("conversations").update({
          last_message_at: parsed.data.message.created_at,
        }).eq("id", parsed.data.thread_id);
        return Response.json({ ok: true });
      },
    },
  },
});
