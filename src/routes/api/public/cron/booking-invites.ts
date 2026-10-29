// Scheduled check (every 5 min) for new booking invites on the brand relay.
// Backstop for the brand app's booking.created push (/api/public/directory-collab):
// both claim the booking in booking_invite_emails before sending, so each creator
// is emailed once per pending booking. Requires the BOOKING_CRON_SECRET bearer
// token; also throttled.
//
// Each creator costs one relay round trip to SokoSauti, so creators are checked a few
// at a time, in a random order, within a time budget: the run always answers well inside
// the scheduler's 60 s timeout (cron job booking-invite-emails), and a creator left out
// when the budget runs out is checked by a later run.
import { createFileRoute } from "@tanstack/react-router";

type Obj = Record<string, unknown>;
type Creator = { id: string; display_name: string | null };

/** Creators checked at once. */
const CONCURRENCY = 5;
/** No new creator is started after this much of the run. */
const BUDGET_MS = 20_000;
/** One creator's booking list may hold up the run this long at most. */
const LIST_TIMEOUT_MS = 8_000;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${ms} ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function shuffled<T>(items: T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

export const Route = createFileRoute("/api/public/cron/booking-invites")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        // Only the scheduler (which holds BOOKING_CRON_SECRET) may run this job. Compared as
        // SHA-256 digests, so any token, of any length or encoding, gets 401.
        const expected = process.env["BOOKING_CRON_SECRET"];
        const auth = request.headers.get("authorization") ?? "";
        const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
        if (!expected || !token) {
          return new Response("Unauthorized", { status: 401 });
        }
        const { createHash, timingSafeEqual } = await import("node:crypto");
        const digest = (s: string) => createHash("sha256").update(s, "utf8").digest();
        if (!timingSafeEqual(digest(token), digest(expected))) {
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

        /** Emails one creator's new pending bookings; returns how many were sent. */
        async function emailFreshInvites(c: Creator): Promise<number> {
          let list: unknown[] = [];
          try {
            const res = (await withTimeout(
              listBookingsForUser(c.id),
              LIST_TIMEOUT_MS,
            )) as Obj | null;
            list = Array.isArray(res?.bookings) ? (res!.bookings as unknown[]) : [];
          } catch (e) {
            console.warn("[booking-invites] list failed", c.id, String(e));
            return 0;
          }
          const pending = list.filter(
            (b): b is Obj => !!b && typeof b === "object" && typeof (b as Obj).id === "string" && (b as Obj).status === "pending",
          );
          if (!pending.length) return 0;

          const ids = pending.map((b) => b.id as string);
          const { data: done } = await supabaseAdmin
            .from("booking_invite_emails").select("booking_id").in("booking_id", ids);
          const seen = new Set((done ?? []).map((d) => d.booking_id));
          const fresh = pending.filter((b) => !seen.has(b.id as string));
          if (!fresh.length) return 0;

          const { data: u } = await supabaseAdmin.auth.admin.getUserById(c.id);
          const to = u?.user?.email;
          const usable = !!to && !to.endsWith(".internal") && !to.includes("@sokosauti.local");

          let sent = 0;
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
          return sent;
        }

        const queue = shuffled((creators ?? []) as Creator[]);
        const started = Date.now();
        let next = 0;
        let checked = 0;
        let sent = 0;
        const worker = async () => {
          while (next < queue.length && Date.now() - started < BUDGET_MS) {
            const c = queue[next++]!;
            checked++;
            // Await first, then add: `sent += await …` would read `sent` before the wait and
            // drop what other workers added meanwhile.
            const n = await emailFreshInvites(c);
            sent += n;
          }
        };
        await Promise.all(Array.from({ length: Math.min(CONCURRENCY, queue.length) }, worker));

        const left = queue.length - checked;
        if (left > 0) {
          console.warn(
            `[booking-invites] time budget reached: ${left} creators left for a later run`,
          );
        }
        return Response.json({ ok: true, sent, checked, left });
      },
    },
  },
});
