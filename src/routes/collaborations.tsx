import { createFileRoute, Link } from "@tanstack/react-router";
import { useState, useMemo } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Crown, Lock, Briefcase, Calendar, CheckCircle2, Clock, DollarSign, Upload, XCircle, Tag, Sparkles, X, Loader2, Pencil } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useSession } from "@/hooks/use-session";
import { myProfile } from "@/lib/posts.functions";
import {
  getRateCard,
  upsertRateCard,
  listBookings,
  updateBookingStatus,
  type Json,
} from "@/lib/collab.functions";
import { CreatePostSheet, type CollabContext } from "@/components/CreatePostSheet";

export const Route = createFileRoute("/collaborations")({
  head: () => ({
    meta: [
      { title: "Collaborations · SokoSauti Creators Hub" },
      { name: "description", content: "Brand briefs, rates and deliverables for verified premium creators." },
      { property: "og:title", content: "Collaborations · SokoSauti Creators Hub" },
      { property: "og:description", content: "Brand briefs, rates and deliverables for verified creators." },
      { property: "og:url", content: "https://creators.sokosauti.com/collaborations" },
    ],
    links: [{ rel: "canonical", href: "https://creators.sokosauti.com/collaborations" }],
  }),
  component: CollabsPage,
});
  head: () => ({
    meta: [
      { title: "Collaborations · SokoSauti Creators Hub" },
      { name: "description", content: "Brand briefs, rates and deliverables for verified premium creators." },
      { property: "og:title", content: "Collaborations · SokoSauti Creators Hub" },
      { property: "og:description", content: "Brand briefs, rates and deliverables for verified creators." },
      { property: "og:url", content: "https://creators.sokosauti.com/collaborations" },
    ],
    links: [{ rel: "canonical", href: "https://creators.sokosauti.com/collaborations" }],
  }),
  component: CollabsPage,
});

type Currency = "KES" | "USD" | "NGN" | "ZAR" | "GHS";
type RateRow = {
  photo_rate: number | null;
  reel_rate: number | null;
  video_rate: number | null;
  story_rate: number | null;
  post_rate: number | null;
  currency: Currency;
};
type Breakdown = Partial<Record<"photo" | "reel" | "video" | "story" | "post", { count: number; unit_rate: number }>>;
type Booking = {
  id: string;
  brand_user_id: string;
  brand_name?: string | null;
  brand_logo_url?: string | null;
  brief: string;
  deliverables_description?: string | null;
  budget: number;
  currency: Currency;
  agreed_to_rate_card: boolean;
  agreed_amount: number | null;
  deliverables_breakdown: Breakdown | null;
  start_date: string | null;
  end_date: string | null;
  status: "pending" | "accepted" | "declined" | "in_progress" | "completed" | "cancelled";
  notes?: string | null;
  created_at: string;
};

const CURRENCY_SYMBOL: Record<Currency, string> = { KES: "KSh", USD: "$", NGN: "₦", ZAR: "R", GHS: "₵" };
const DELIVERABLE_TYPES = ["photo", "reel", "video", "story", "post"] as const;
type DType = (typeof DELIVERABLE_TYPES)[number];

function asRateRow(j: Json): RateRow | null {
  if (!j || typeof j !== "object" || Array.isArray(j)) return null;
  const obj = j as Record<string, Json>;
  const r = (obj.rates as Json) ?? obj;
  if (!r || typeof r !== "object" || Array.isArray(r)) return null;
  const o = r as Record<string, Json>;
  const num = (v: Json): number | null => (typeof v === "number" ? v : v == null ? null : null);
  return {
    photo_rate: num(o.photo_rate ?? null),
    reel_rate: num(o.reel_rate ?? null),
    video_rate: num(o.video_rate ?? null),
    story_rate: num(o.story_rate ?? null),
    post_rate: num(o.post_rate ?? null),
    currency: (typeof o.currency === "string" ? (o.currency as Currency) : "KES"),
  };
}

function asBookings(j: Json): Booking[] {
  if (!j || typeof j !== "object" || Array.isArray(j)) return [];
  const list = (j as Record<string, Json>).bookings;
  if (!Array.isArray(list)) return [];
  return list as unknown as Booking[];
}

function summariseDeliverables(b: Breakdown | null): string {
  if (!b) return "—";
  const parts: string[] = [];
  for (const t of DELIVERABLE_TYPES) {
    const c = b[t]?.count ?? 0;
    if (c > 0) parts.push(`${c} ${t.charAt(0).toUpperCase()}${t.slice(1)}`);
  }
  return parts.join(" · ") || "—";
}

const STATUS_PILL: Record<Booking["status"], string> = {
  pending: "bg-primary/15 text-primary",
  accepted: "bg-[oklch(0.55_0.22_295)]/15 text-[oklch(0.78_0.18_295)]",
  in_progress: "bg-[oklch(0.82_0.17_95)]/15 text-[oklch(0.85_0.17_95)]",
  completed: "bg-[oklch(0.7_0.18_150)]/20 text-[oklch(0.82_0.18_150)]",
  declined: "bg-muted text-muted-foreground",
  cancelled: "bg-muted text-muted-foreground",
};
const STATUS_LABEL: Record<Booking["status"], string> = {
  pending: "INVITED",
  accepted: "ACCEPTED",
  in_progress: "IN PROGRESS",
  completed: "COMPLETED",
  declined: "DECLINED",
  cancelled: "CANCELLED",
};

function RateChip({ label, value, currency }: { label: string; value: number | null; currency: Currency }) {
  return (
    <div className="min-w-[78px] rounded-xl bg-black/15 px-3 py-2 text-center">
      <p className="text-[10px] uppercase opacity-80">{label}</p>
      <p className="text-base font-bold">{value == null ? "—" : `${CURRENCY_SYMBOL[currency]}${value}`}</p>
    </div>
  );
}

function RateCardEditor({ initial, onClose, onSaved }: { initial: RateRow; onClose: () => void; onSaved: () => void }) {
  const [row, setRow] = useState<RateRow>(initial);
  const fn = useServerFn(upsertRateCard);
  const m = useMutation({
    mutationFn: async () => fn({ data: row }),
    onSuccess: () => { toast.success("Your rates are now live on SokoSauti."); onSaved(); onClose(); },
    onError: (e: Error) => toast.error(e.message),
  });
  const fields: Array<[DType, string]> = [["photo", "Photo"], ["reel", "Reel"], ["video", "Video"], ["story", "Story"], ["post", "Post"]];
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/60 p-0 pt-4 sm:items-center sm:p-4" onClick={onClose}>
      <div className="w-full max-w-md rounded-b-3xl bg-background p-5 sm:rounded-3xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="font-display text-lg font-bold">Edit your rate card</h2>
          <button onClick={onClose} aria-label="Close"><X className="h-5 w-5" /></button>
        </div>
        <p className="mb-4 text-xs text-muted-foreground">Leave a field blank if you don't offer that deliverable.</p>
        <div className="space-y-3">
          {fields.map(([key, label]) => (
            <div key={key} className="flex items-center gap-3">
              <label className="w-20 text-sm font-medium">{label}</label>
              <input
                type="number" min="0" inputMode="numeric"
                value={(row[`${key}_rate` as keyof RateRow] as number | null) ?? ""}
                onChange={(e) => setRow({ ...row, [`${key}_rate`]: e.target.value === "" ? null : Number(e.target.value) })}
                className="flex-1 rounded-xl bg-surface px-3 py-2 text-sm"
                placeholder="not offered"
              />
            </div>
          ))}
          <div className="flex items-center gap-3">
            <label className="w-20 text-sm font-medium">Currency</label>
            <select
              value={row.currency}
              onChange={(e) => setRow({ ...row, currency: e.target.value as Currency })}
              className="flex-1 rounded-xl bg-surface px-3 py-2 text-sm"
            >
              {(Object.keys(CURRENCY_SYMBOL) as Currency[]).map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
        </div>
        <button onClick={() => m.mutate()} disabled={m.isPending} className="mt-5 w-full rounded-full bg-primary py-3 text-sm font-semibold text-primary-foreground disabled:opacity-50">
          {m.isPending ? <Loader2 className="mx-auto h-4 w-4 animate-spin" /> : "Save rates"}
        </button>
      </div>
    </div>
  );
}

function PublishSheet({ booking, onClose, onPublished }: { booking: Booking; onClose: () => void; onPublished: () => void }) {
  const { user } = useSession();
  const [contentType, setContentType] = useState<DType>("photo");
  const [caption, setCaption] = useState("");
  const [mediaUrl, setMediaUrl] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const fn = useServerFn(publishDeliverable);

  const remaining = useMemo(() => {
    const out: Partial<Record<DType, number>> = {};
    if (!booking.deliverables_breakdown) return out;
    for (const t of DELIVERABLE_TYPES) {
      const c = booking.deliverables_breakdown[t]?.count ?? 0;
      if (c > 0) out[t] = c;
    }
    return out;
  }, [booking]);

  const available = (Object.keys(remaining) as DType[]).filter((k) => (remaining[k] ?? 0) > 0);

  async function handleFile(f: File) {
    if (!user) return;
    setUploading(true);
    try {
      const ext = f.name.split(".").pop() ?? "bin";
      const path = `${user.id}/collab/${booking.id}-${Date.now()}.${ext}`;
      const { error } = await supabase.storage.from("creator-media").upload(path, f, { upsert: false, contentType: f.type });
      if (error) throw error;
      const { data } = supabase.storage.from("creator-media").getPublicUrl(path);
      setMediaUrl(data.publicUrl);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Upload failed");
    } finally {
      setUploading(false);
    }
  }

  const qc = useQueryClient();
  const m = useMutation({
    mutationFn: async () => {
      if (!mediaUrl) throw new Error("Upload media first");
      return fn({ data: { booking_id: booking.id, content_type: contentType, media_url: mediaUrl, caption: caption || undefined } });
    },
    onSuccess: () => { toast.success("Deliverable published."); qc.invalidateQueries({ queryKey: ["collab", "bookings"] }); onPublished(); onClose(); },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/60 p-0 pt-4 sm:items-center sm:p-4" onClick={onClose}>
      <div className="w-full max-w-md rounded-b-3xl bg-background p-5 sm:rounded-3xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="font-display text-lg font-bold">Publish deliverable</h2>
          <button onClick={onClose} aria-label="Close"><X className="h-5 w-5" /></button>
        </div>
        <p className="mb-3 text-xs text-muted-foreground">Campaign <span className="font-mono">SS-{booking.id.slice(0, 8).toUpperCase()}</span></p>
        {available.length === 0 ? (
          <p className="rounded-xl bg-surface p-3 text-sm text-muted-foreground">All deliverables for this campaign are already published.</p>
        ) : (
          <>
            <label className="text-xs font-medium uppercase text-muted-foreground">Type</label>
            <div className="mt-2 mb-3 flex flex-wrap gap-2">
              {available.map((t) => (
                <button key={t} onClick={() => setContentType(t)}
                  className={`rounded-full px-3 py-1.5 text-xs font-semibold ${contentType === t ? "bg-primary text-primary-foreground" : "bg-surface text-foreground"}`}>
                  {t.charAt(0).toUpperCase() + t.slice(1)} · {remaining[t]} left
                </button>
              ))}
            </div>
            <input ref={fileRef} type="file" accept="image/*,video/*" hidden onChange={(e) => e.target.files?.[0] && handleFile(e.target.files[0])} />
            <button onClick={() => fileRef.current?.click()} disabled={uploading}
              className="mb-3 flex w-full items-center justify-center gap-2 rounded-xl bg-surface py-3 text-sm font-medium">
              {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
              {mediaUrl ? "Replace media" : "Upload media"}
            </button>
            {mediaUrl && <p className="mb-3 truncate rounded-lg bg-surface px-3 py-2 text-[11px] text-muted-foreground">{mediaUrl}</p>}
            <textarea value={caption} onChange={(e) => setCaption(e.target.value)} placeholder="Caption (optional)"
              className="mb-4 w-full rounded-xl bg-surface px-3 py-2 text-sm" rows={3} />
            <button onClick={() => m.mutate()} disabled={!mediaUrl || m.isPending}
              className="w-full rounded-full bg-primary py-3 text-sm font-semibold text-primary-foreground disabled:opacity-50">
              {m.isPending ? <Loader2 className="mx-auto h-4 w-4 animate-spin" /> : "Publish to brand"}
            </button>
          </>
        )}
      </div>
    </div>
  );
}

function BookingCard({ b, onPublish }: { b: Booking; onPublish: (b: Booking) => void }) {
  const qc = useQueryClient();
  const statusFn = useServerFn(updateBookingStatus);
  const m = useMutation({
    mutationFn: async (status: "accepted" | "declined") => statusFn({ data: { booking_id: b.id, status } }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["collab", "bookings"] }); toast.success("Updated."); },
    onError: (e: Error) => toast.error(e.message),
  });
  const amount = b.agreed_amount ?? b.budget;
  return (
    <article className="rounded-2xl bg-surface p-4 shadow-card">
      <div className="flex items-start gap-3">
        {b.brand_logo_url
          ? <img src={b.brand_logo_url} alt={b.brand_name ?? "Brand"} className="h-12 w-12 shrink-0 rounded-xl object-cover" />
          : <div className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-primary/15 text-primary"><Briefcase className="h-5 w-5" /></div>}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <p className="truncate text-sm font-semibold text-foreground">{b.brand_name ?? "Brand"}</p>
            <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${STATUS_PILL[b.status]}`}>{STATUS_LABEL[b.status]}</span>
          </div>
          <h3 className="mt-0.5 line-clamp-1 text-base font-semibold text-foreground">{b.brief.split("\n")[0] || "Brand brief"}</h3>
          {b.deliverables_description && <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{b.deliverables_description}</p>}
          <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-muted-foreground">
            <span className="flex items-center gap-1"><DollarSign className="h-3.5 w-3.5 text-primary" />{CURRENCY_SYMBOL[b.currency]}{amount}</span>
            {b.start_date && <span className="flex items-center gap-1"><Calendar className="h-3.5 w-3.5" />{new Date(b.start_date).toLocaleDateString()}</span>}
            <span className="flex items-center gap-1"><Tag className="h-3.5 w-3.5" />{summariseDeliverables(b.deliverables_breakdown)}</span>
          </div>
          <p className="mt-2 font-mono text-[10px] text-muted-foreground">SS-{b.id.slice(0, 8).toUpperCase()}</p>
          <div className="mt-3 flex gap-2">
            {b.status === "pending" && (
              <>
                <button onClick={() => m.mutate("accepted")} disabled={m.isPending} className="flex-1 rounded-full bg-primary py-2 text-xs font-semibold text-primary-foreground disabled:opacity-50">
                  <span className="inline-flex items-center justify-center gap-1"><CheckCircle2 className="h-3.5 w-3.5" />Accept</span>
                </button>
                <button onClick={() => m.mutate("declined")} disabled={m.isPending} className="flex-1 rounded-full bg-surface-elevated py-2 text-xs font-semibold text-foreground disabled:opacity-50">
                  <span className="inline-flex items-center justify-center gap-1"><XCircle className="h-3.5 w-3.5" />Decline</span>
                </button>
              </>
            )}
            {(b.status === "accepted" || b.status === "in_progress") && (
              <button onClick={() => onPublish(b)} className="flex-1 rounded-full bg-primary py-2 text-xs font-semibold text-primary-foreground">
                <span className="inline-flex items-center justify-center gap-1"><Upload className="h-3.5 w-3.5" />Upload deliverable</span>
              </button>
            )}
            {b.status === "completed" && (
              <span className="flex flex-1 items-center justify-center gap-1 rounded-full bg-surface-elevated py-2 text-xs font-medium text-muted-foreground">
                <CheckCircle2 className="h-3.5 w-3.5" />Paid via SokoSauti
              </span>
            )}
            {b.status === "declined" && (
              <span className="flex flex-1 items-center justify-center gap-1 rounded-full bg-surface-elevated py-2 text-xs font-medium text-muted-foreground">
                <Clock className="h-3.5 w-3.5" />Declined
              </span>
            )}
          </div>
        </div>
      </div>
    </article>
  );
}

function CollabsPage() {
  const { user, loading } = useSession();
  const profileFn = useServerFn(myProfile);
  const rateFn = useServerFn(getRateCard);
  const bookingsFn = useServerFn(listBookings);
  const [editOpen, setEditOpen] = useState(false);
  const [publishFor, setPublishFor] = useState<Booking | null>(null);

  const { data: prof } = useQuery({ queryKey: ["my-profile", user?.id], queryFn: () => profileFn(), enabled: !!user });
  const isPremium = !!(prof?.profile as { is_premium?: boolean } | undefined)?.is_premium;

  const { data: rateJson, refetch: refetchRate } = useQuery({
    queryKey: ["collab", "rates", user?.id],
    queryFn: () => rateFn(),
    enabled: !!user && isPremium,
  });
  const rate: RateRow = asRateRow(rateJson as Json) ?? { photo_rate: null, reel_rate: null, video_rate: null, story_rate: null, post_rate: null, currency: "KES" };

  const { data: bookingsJson } = useQuery({
    queryKey: ["collab", "bookings", user?.id],
    queryFn: () => bookingsFn(),
    enabled: !!user && isPremium,
    refetchInterval: 30_000,
  });
  const bookings = asBookings(bookingsJson as Json);

  if (loading) return <AppShell title="Collaborations"><div className="pt-10 text-center text-sm text-muted-foreground">Loading…</div></AppShell>;

  if (!user) {
    return (
      <AppShell title="Collaborations">
        <div className="space-y-5 pt-8 text-center">
          <span className="mx-auto grid h-16 w-16 place-items-center rounded-2xl bg-gradient-primary text-primary-foreground shadow-glow">
            <Lock className="h-7 w-7" />
          </span>
          <div>
            <h1 className="font-display text-2xl font-bold tracking-tight">Sign in for Collabs</h1>
            <p className="mt-2 px-6 text-sm text-muted-foreground">Collaborations between brands and creators are available to signed-up creators only.</p>
          </div>
          <Link to="/auth" className="inline-block rounded-full bg-primary px-6 py-3 text-sm font-semibold text-primary-foreground">Sign in / Sign up</Link>
        </div>
      </AppShell>
    );
  }

  if (!isPremium) {
    return (
      <AppShell title="Collaborations">
        <div className="space-y-5 pt-6">
          <section className="relative overflow-hidden rounded-3xl bg-gradient-primary p-6 text-primary-foreground shadow-glow">
            <Crown className="h-10 w-10" />
            <h1 className="mt-3 font-display text-2xl font-bold leading-tight">Premium unlocks brand Collabs</h1>
            <p className="mt-2 text-sm opacity-90">Upgrade to Premium to publish your rate card and receive brand bookings directly here.</p>
            <Link to="/settings" className="mt-4 inline-flex items-center gap-1 rounded-full bg-black/25 px-4 py-2 text-sm font-semibold">
              <Sparkles className="h-4 w-4" />Go Premium in Settings
            </Link>
          </section>
          <div className="rounded-2xl bg-surface p-4 text-sm">
            <p className="font-semibold">What you get</p>
            <ul className="mt-2 space-y-1.5 text-xs text-muted-foreground">
              <li>• Listed on the SokoSauti Marketplace where brands discover creators</li>
              <li>• Brand briefs land directly in your Collabs inbox</li>
              <li>• Set your own rates · accept / decline · upload deliverables</li>
              <li>• Transparent, automated payouts when deliverables are approved</li>
            </ul>
          </div>
        </div>
      </AppShell>
    );
  }

  const grouped: Record<Booking["status"], Booking[]> = { pending: [], accepted: [], in_progress: [], completed: [], declined: [], cancelled: [] };
  for (const b of bookings) grouped[b.status]?.push(b);
  const orderedKeys: Array<Booking["status"]> = ["pending", "accepted", "in_progress", "completed", "declined", "cancelled"];

  return (
    <AppShell title="Collaborations">
      <div className="space-y-5 pt-1">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight">Your Collabs</h1>
          <p className="text-sm text-muted-foreground">Briefs come in from brands on the SokoSauti marketplace. Accept, deliver, get paid.</p>
        </div>

        <section className="rounded-2xl bg-gradient-primary p-4 text-primary-foreground shadow-glow">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider opacity-80">Your rates</p>
              <p className="font-display text-xl font-bold">Bookable on SokoSauti</p>
            </div>
            <div className="flex items-center gap-2">
              <span className="rounded-full bg-black/25 px-2 py-1 text-[10px] font-bold">{rate.currency}</span>
              <Briefcase className="h-7 w-7 opacity-90" />
            </div>
          </div>
          <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
            <RateChip label="Photo" value={rate.photo_rate} currency={rate.currency} />
            <RateChip label="Reel" value={rate.reel_rate} currency={rate.currency} />
            <RateChip label="Video" value={rate.video_rate} currency={rate.currency} />
            <RateChip label="Story" value={rate.story_rate} currency={rate.currency} />
            <RateChip label="Post" value={rate.post_rate} currency={rate.currency} />
          </div>
          {(() => {
            const hasRates = [rate.photo_rate, rate.reel_rate, rate.video_rate, rate.story_rate, rate.post_rate].some((v) => v != null && v > 0);
            return (
              <button onClick={() => setEditOpen(true)} className="mt-3 inline-flex w-full items-center justify-center gap-1 rounded-full bg-black/25 py-2 text-xs font-semibold">
                <Pencil className="h-3.5 w-3.5" />{hasRates ? "Update rate card" : "Set your rate card"}
              </button>
            );
          })()}
        </section>

        {bookings.length === 0 ? (
          <div className="rounded-2xl bg-surface p-6 text-center text-sm text-muted-foreground">
            No bookings yet. Brands will reach you once your rates are live.
          </div>
        ) : (
          <div className="space-y-3">
            {orderedKeys.flatMap((k) => grouped[k].map((b) => (
              <BookingCard key={b.id} b={b} onPublish={setPublishFor} />
            )))}
          </div>
        )}

        <p className="pt-2 text-center text-xs text-muted-foreground">Approved deliverables flow back to the brand on SokoSauti — payouts auto-release on completion.</p>
      </div>

      {editOpen && <RateCardEditor initial={rate} onClose={() => setEditOpen(false)} onSaved={() => refetchRate()} />}
      {publishFor && <PublishSheet booking={publishFor} onClose={() => setPublishFor(null)} onPublished={() => { /* refetch via key */ }} />}
    </AppShell>
  );
}
