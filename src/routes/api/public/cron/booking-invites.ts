// Scheduled check (every 5 min) for new booking invites on the brand relay.
// Backstop for the brand app's booking.created push (/api/public/directory-collab):
// both claim the booking in booking_invite_emails before sending, so each creator
// is emailed once per pending booking. Requires the BOOKING_CRON_SECRET bearer
// token; also throttled.
import { createFileRoute } from "@tanstack/react-router";

type Obj = Record<string, unknown>;

export const Route = createFileRoute("/api/public/cron/booking-invites")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        // Only the scheduler (which holds BOOKING_CRON_SECRET) may run this job.
        const expected = process.env["BOOKING_CRON_SECRET"];
        const auth = request.headers.get("authorization") ?? "";
        const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
        if (!expected || !token || token.length !== expected.length) {
          return new Response("Unauthorized", { status: 401 });
        }
        const { timingSafeEqual } = await import("node:crypto");
        if (!timingSafeEqual(Buffer.from(token), Buffer.from(expected))) {
          return new Response("Unauthorized", { status: 401 });
        }
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

        // Throttle: at most one run every 2 minutes.
        const { data: run } = await supabaseAdmin
          .from("cron_runs").select("last_run_at").eq("name", "booking-invites").maybeSingle();
        if (run && Date.now() - new Date(run.last_run_at).getTime() < 120_000) {
          return Response.json({ ok: true, skipped: "throttled" });
        }
        await supabaseAdmin.from("cron_runs")
          .upsert({ name: "booking-invites", last_run_at: new Date().toISOString() });

        const { data: creators } = await supabaseAdmin
          .from("profiles").select("id, display_name").eq("is_premium", true).eq("disabled", false);

        const { listBookingsForUser } = await import("@/lib/collab.server");
        const { enqueueAppEmail } = await import("@/lib/email/enqueue.server");
        let sent = 0;

        for (const c of creators ?? []) {
          let list: unknown[] = [];
          try {
            const res = (await listBookingsForUser(c.id)) as Obj | null;
            list = Array.isArray(res?.bookings) ? (res!.bookings as unknown[]) : [];
          } catch (e) {
            console.warn("[booking-invites] list failed", c.id, String(e));
            continue;
          }
          const pending = list.filter(
            (b): b is Obj => !!b && typeof b === "object" && typeof (b as Obj).id === "string" && (b as Obj).status === "pending",
          );
          if (!pending.length) continue;

          const ids = pending.map((b) => b.id as string);
          const { data: done } = await supabaseAdmin
            .from("booking_invite_emails").select("booking_id").in("booking_id", ids);
          const seen = new Set((done ?? []).map((d) => d.booking_id));
          const fresh = pending.filter((b) => !seen.has(b.id as string));
          if (!fresh.length) continue;

          const { data: u } = await supabaseAdmin.auth.admin.getUserById(c.id);
          const to = u?.user?.email;
          const usable = !!to && !to.endsWith(".internal") && !to.includes("@sokosauti.local");

          for (const b of fresh) {
            const id = b.id as string;
            // Claim first so overlapping runs never double-send.
            const { error: claimErr } = await supabaseAdmin
              .from("booking_invite_emails").insert({ booking_id: id, creator_id: c.id });
            if (claimErr) continue;
            if (!usable) continue;
            const amt = typeof b.agreed_amount === "number" ? b.agreed_amount : typeof b.budget === "number" ? b.budget : null;
            const title = typeof b.brief === "string" ? b.brief.split("\n")[0]?.trim() : "";
            const r = await enqueueAppEmail({
              templateName: "booking-request",
              recipientEmail: to!,
              idempotencyKey: `booking-request-${id}`,
              fromName: "SokoSauti Bookings",
              fromLocalPart: "bookings",
              templateData: {
                name: c.display_name ?? undefined,
                brandName: typeof b.brand_name === "string" ? b.brand_name : undefined,
                campaignTitle: title || undefined,
                amount: amt != null ? `USD ${amt.toLocaleString()}` : undefined,
                link: "https://creators.sokosauti.com/collaborations",
              },
            });
            if (r.ok) sent++;
            else console.warn("[booking-invites] email not sent", id, r.reason);
          }
        }
        return Response.json({ ok: true, sent });
      },
    },
  },
});
