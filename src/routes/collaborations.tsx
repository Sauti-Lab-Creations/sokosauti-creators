import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
  type QueryKey,
} from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import type { User } from "@supabase/supabase-js";
import { toast } from "sonner";
import { AppShell } from "@/components/AppShell";
import { availabilityText, type AvailabilityStatus } from "@/lib/collab/availability";
import { CreatePostSheet } from "@/components/CreatePostSheet";
import { openCreate } from "@/components/create/createStore";
import { CREATE_V2 } from "@/components/create/flags";
import { t as tu } from "@/components/upload/copy";
import {
  BookingPageCard,
  type DirectoryView,
  type LinkView,
} from "@/components/collab/BookingPageCard";
import { AcceptSheet } from "@/components/collab/AcceptSheet";
import { CollabCard, DeclineDialog, DoneList } from "@/components/collab/CollabCard";
import { CollabDetailSheet } from "@/components/collab/CollabDetailSheet";
import {
  CollabTabs,
  CollabsLoadError,
  FirstInviteCard,
  TabEmpty,
  type RefreshBanner,
} from "@/components/collab/CollabTabs";
import { CollabsHeader } from "@/components/collab/CollabsHeader";
import {
  CollabsBodySkeleton,
  CollabsNotPremium,
  CollabsSignedOut,
  CollabsSkeleton,
  ProfileLoadError,
} from "@/components/collab/CollabsStates";
import { HowPayoutsSheet } from "@/components/collab/HowPayoutsSheet";
import { MoneyCard, showsAccountAlert, type AccountView } from "@/components/collab/MoneyCard";
import { usePayoutAccount } from "@/components/collab/PayoutAccount";
import { PayoutAccountSheet } from "@/components/collab/PayoutAccountSheet";
import { RateCardSheet } from "@/components/collab/RateCardSheet";
import { RatesCard } from "@/components/collab/RatesCard";
import { ReadyCard, SetupCard } from "@/components/collab/SetupCard";
import { copyLink, shareOrCopy } from "@/components/collab/shareOrCopy";
import { useBackToClose } from "@/components/collab/useBackToClose";
import { useNow } from "@/components/collab/use-now";
import { useEscrowState } from "@/hooks/use-escrow-state";
import { useSession } from "@/hooks/use-session";
import { listingGaps, type ListingProfile } from "@/lib/billing/listing-readiness";
import { whoseCollabs } from "@/lib/collab/whoseCollabs";
import {
  getAvailability,
  getRateCard,
  listBookings,
  setAvailability,
  updateBookingStatus,
  upsertRateCard,
  type Json,
} from "@/lib/collab.functions";
import {
  acceptSheetView,
  brandWordOf,
  needsAgreement,
  termsMissing,
  termsOutdated,
  termsUnsupported,
  TERMS_UNAVAILABLE,
} from "@/lib/collab/acceptTerms";
import {
  LICENCE_REQUIRED,
  SHEET_CHANGED,
  TERMS_OUTDATED,
  TERMS_UNSUPPORTED,
} from "@/lib/collab.shared";
import { accountLabel, formatMoney, relativeUpdated } from "@/lib/collab/format";
import {
  EMPTY_RATE_ROW,
  asBookings,
  asRateRow,
  collabContextFor,
  mergeEscrowState,
  rawRateCurrency,
  type Booking,
  type DType,
  type RateRow,
} from "@/lib/collab/model";
import { moneySummary, transferOf } from "@/lib/collab/money";
import { pricedCount } from "@/lib/collab/rates";
import { profileLinkFor } from "@/lib/collab/share";
import {
  brandName,
  collabStage,
  defaultTab,
  escrowRowFor,
  groupCollabs,
  setupState,
  summaryLine,
  type AcctState,
  type CollabItem,
  type CollabTab,
} from "@/lib/collab/stage";
import {
  cardView,
  detailView,
  withQuietAccount,
  type CardView,
  type CollabAction,
  type ViewCtx,
} from "@/lib/collab/view";
import { myDirectoryListingStatus } from "@/lib/paystack.functions";
import { myProfile } from "@/lib/posts.functions";
import { deliveringFor, uploadActions, uploads } from "@/lib/upload/manager";
import { errorKind, userFacingMessage } from "@/lib/userFacingError";

/** `?booking={id}`: a booked post's Post options opened Collabs at its booking. */
const CollabsSearch = z.object({ booking: z.string().uuid().optional().catch(undefined) });

export const Route = createFileRoute("/collaborations")({
  head: () => ({
    meta: [
      { title: "Your Collabs · SokoSauti Creators Hub" },
      {
        name: "description",
        content: "Brand invites, deliveries and M-Pesa payouts for SokoSauti creators.",
      },
      { property: "og:title", content: "Your Collabs · SokoSauti Creators Hub" },
      {
        property: "og:description",
        content: "Brand invites, deliveries and M-Pesa payouts for SokoSauti creators.",
      },
      { property: "og:url", content: "https://creators.sokosauti.com/collaborations" },
    ],
    links: [{ rel: "canonical", href: "https://creators.sokosauti.com/collaborations" }],
  }),
  validateSearch: (s: Record<string, unknown>) => CollabsSearch.parse(s),
  component: CollabsPage,
});

type CreatorProfile = ListingProfile & {
  handle?: string | null;
  verified?: boolean | null;
  is_premium?: boolean | null;
};

type Sheet =
  | { kind: "detail"; id: string }
  | { kind: "accept"; id: string }
  | { kind: "rates"; focus?: DType }
  | { kind: "payout" }
  | { kind: "how" }
  | null;

function CollabsPage() {
  const { user, loading } = useSession();
  const profileFn = useServerFn(myProfile);
  const profileQuery = useQuery({
    queryKey: ["my-profile", user?.id],
    queryFn: () => profileFn(),
    enabled: !!user,
  });
  const prof = profileQuery.data;
  // A brand gets the brand line, Free or Premium: it is never listed, so nothing of Premium
  // Collabs would be true for it (src/lib/collab/whoseCollabs.ts).
  const whose = prof
    ? whoseCollabs(prof.profile as { is_premium?: boolean; is_brand?: boolean })
    : null;

  // One AppShell for every state, so the shell (and its background video worker)
  // never remounts when the profile arrives. No "Collaborations" title next to
  // the logo in any state: "Your Collabs" is the page's title.
  return (
    <AppShell backgroundTask="inline">
      {user && prof && whose === "premium" ? (
        <PremiumCollabs user={user} profile={prof.profile as CreatorProfile} isPremium />
      ) : loading || (user && profileQuery.isPending) ? (
        <CollabsSkeleton />
      ) : !user ? (
        <CollabsSignedOut />
      ) : !prof ? (
        <ProfileLoadError onRetry={() => void profileQuery.refetch()} />
      ) : (
        <CollabsNotPremium isBrand={whose === "brand"} />
      )}
    </AppShell>
  );
}

/**
 * A query's settle state, read from the cache and kept live, without adding an
 * observer (so its fetch options are untouched). `first` is true once the first
 * attempt has finished, failed or not; `final` once it has succeeded or given up.
 */
function useQuerySettled(qc: QueryClient, key: QueryKey): { first: boolean; final: boolean } {
  const read = () => {
    const st = qc.getQueryState(key);
    const final = st?.status === "success" || st?.status === "error";
    return final ? 2 : (st?.fetchFailureCount ?? 0) > 0 ? 1 : 0;
  };
  const subscribe = useCallback((cb: () => void) => qc.getQueryCache().subscribe(cb), [qc]);
  const level = useSyncExternalStore(subscribe, read, read);
  return { first: level > 0, final: level === 2 };
}

/** True once `ms` have passed since `start` turned true. */
function useElapsed(start: boolean, ms: number): boolean {
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!start || done) return;
    const t = window.setTimeout(() => setDone(true), ms);
    return () => window.clearTimeout(t);
  }, [start, done, ms]);
  return done;
}

const subscribeJobs = (listener: () => void) => uploads()?.subscribe(listener) ?? (() => {});

/** The bookings with a delivery posting now, as one sorted key. */
function deliveringKey(): string {
  const ids = uploadActions
    .getJobs()
    .flatMap((j) =>
      j.collab && deliveringFor([j], j.collab.bookingId) ? [j.collab.bookingId] : [],
    );
  return [...new Set(ids)].sort().join(",");
}

/** Whether a booking has a delivery posting; re-renders when that set changes, not on progress. */
function useDelivering(): (bookingId: string) => boolean {
  const key = useSyncExternalStore(subscribeJobs, deliveringKey, () => "");
  return useCallback((bookingId: string) => key.split(",").includes(bookingId), [key]);
}

/**
 * While a delivery to this booking is posting, its row says "Delivering…" and offers no second
 * Upload (spec 5.11).
 */
function withDelivering(view: CardView, delivering: boolean): CardView {
  if (!delivering) return view;
  const upload = (a: CollabAction | null) => a === "upload" || a === "upload_changes";
  return {
    ...view,
    status: tu("collabs.delivering"),
    spinner: true,
    pulse: false,
    primary: upload(view.primary) ? null : view.primary,
    secondary: upload(view.secondary) ? null : view.secondary,
  };
}

/**
 * Runs `open` once the detail sheet has taken its history entry off (its back() lands as a
 * popstate), so the composer's entry goes on after it, never under it. Deferred out of popstate:
 * nothing is pushed while it is dispatched. A tap's activation outlasts the wait.
 */
function afterSheetEntry(open: () => void) {
  let done = false;
  const run = () => {
    if (done) return;
    done = true;
    window.removeEventListener("popstate", run, true);
    window.clearTimeout(timer);
    window.setTimeout(open, 0);
  };
  window.addEventListener("popstate", run, true);
  const timer = window.setTimeout(run, 600);
}

/** The money card shows once there is an account or money in play, and never over a load error. */
function showMoneyFor(
  acct: AcctState | "loading",
  money: ReturnType<typeof moneySummary>,
  bookingsFailed: boolean,
): boolean {
  return !bookingsFailed && (acct === "present" || money.anyMoneyStage);
}

function PremiumCollabs({
  user,
  profile,
  isPremium,
}: {
  user: User;
  profile: CreatorProfile;
  isPremium: boolean;
}) {
  const qc = useQueryClient();
  const rateFn = useServerFn(getRateCard);
  const bookingsFn = useServerFn(listBookings);
  const upsertFn = useServerFn(upsertRateCard);
  const statusFn = useServerFn(updateBookingStatus);
  const getAvailabilityFn = useServerFn(getAvailability);
  const setAvailabilityFn = useServerFn(setAvailability);
  const listingFn = useServerFn(myDirectoryListingStatus);
  const now = useNow(60_000);

  const [sheet, setSheet] = useState<Sheet>(null);
  const sheetOpen = useRef(false);
  sheetOpen.current = sheet !== null;
  // The old sheet's booking, only while CREATE_V2 is off (rollback).
  const [publishFor, setPublishFor] = useState<Booking | null>(null);
  const delivering = useDelivering();
  // The funded toast's Upload runs whatever `deliver` is when it is tapped.
  const deliverRef = useRef<(b: Booking) => void>(() => {});
  const [tab, setTab] = useState<CollabTab | null>(null);
  const [declineFor, setDeclineFor] = useState<Booking | null>(null);
  const [online, setOnline] = useState(true);
  const lastDetailId = useRef<string | null>(null);
  const startedEmpty = useRef<boolean | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  // ---- Data (keys and options unchanged) ----
  const rateQuery = useQuery({
    queryKey: ["collab", "rates", user?.id],
    queryFn: () => rateFn(),
    enabled: !!user && isPremium,
  });
  const { data: rateJson, refetch: refetchRate } = rateQuery;
  const rate: RateRow = asRateRow(rateJson as Json) ?? EMPTY_RATE_ROW;

  const bookingsQuery = useQuery({
    queryKey: ["collab", "bookings", user?.id],
    queryFn: () => bookingsFn(),
    enabled: !!user && isPremium,
    retry: 1,
    // Escrow funding happens in the brand workspace, so there is no
    // postgres channel to subscribe to — poll fast while any live campaign is
    // still waiting for its budget, and slow down once everything is funded.
    refetchInterval: (query) => {
      const rows = asBookings(query.state.data as Json);
      const waiting = rows.some(
        (b) =>
          (b.status === "accepted" || b.status === "in_progress") &&
          !b.escrow?.can_upload &&
          b.escrow?.status !== "released" &&
          b.escrow?.status !== "refunded",
      );
      return waiting ? 8_000 : 60_000;
    },
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    staleTime: 0,
  });
  const bookingsJson = bookingsQuery.data;
  // Webhook-pushed funding state from the brand app is the freshest signal;
  // it overrides whatever the relay snapshot said.
  const escrowState = useEscrowState(!!user && isPremium);
  const payoutAcct = usePayoutAccount(!!user && isPremium);
  const bookings = mergeEscrowState(asBookings(bookingsJson as Json), escrowState);

  // Availability: moved verbatim from the old AvailabilityControl.
  const availabilityQuery = useQuery({
    queryKey: ["availability"],
    queryFn: () => getAvailabilityFn(),
  });
  const availabilityMut = useMutation({
    mutationFn: (status: AvailabilityStatus) => setAvailabilityFn({ data: { status } }),
    onMutate: async (status) => {
      await qc.cancelQueries({ queryKey: ["availability"] });
      const prev = qc.getQueryData(["availability"]);
      qc.setQueryData(["availability"], { status });
      return { prev };
    },
    onSuccess: (res) => {
      qc.setQueryData(["availability"], { status: res.status });
      // Shown only on the SokoSauti Creator Directory profile, never in this app.
      toast.success(availabilityText(res.synced ? "saved" : "savedLater", res.status));
    },
    onError: (e: Error, _v, ctx) => {
      if (ctx?.prev) qc.setQueryData(["availability"], ctx.prev);
      toast.error(userFacingMessage(e, "Couldn't save your availability. Try again."));
    },
  });

  // Directory listing: the same key and function PaystackUpgradeCard uses.
  const listingQuery = useQuery({
    queryKey: ["directory-listing"],
    queryFn: () => listingFn(),
    enabled: isPremium,
  });

  // Rate card save: moved from the old RateCardEditor (same server call and payload).
  const rateMut = useMutation({
    mutationFn: async (row: RateRow) => upsertFn({ data: row }),
    onSuccess: () => {
      toast.success("Your rates are now live on SokoSauti.");
      refetchRate();
      setSheet(null);
    },
    onError: (e: Error) =>
      toast.error(userFacingMessage(e, "Couldn't save your rates. Try again.")),
  });

  // ---- What the screen knows ----
  const acctView: AcctState | "loading" = payoutAcct.data
    ? payoutAcct.data.account
      ? "present"
      : "absent"
    : !payoutAcct.isFetched
      ? payoutAcct.failureCount > 0
        ? "error"
        : "loading"
      : payoutAcct.isError
        ? "error"
        : "absent";
  const acct: AcctState = acctView === "loading" ? "error" : acctView;
  const account = payoutAcct.data?.account ?? null;

  // Accept / decline: moved from the old BookingCard (same server call and invalidation). An accept
  // from the Accept sheet carries the booking's licence version and the version whose bullets it
  // showed ("Accept and agree"); the server refuses the two apart (SHEET_CHANGED).
  const statusMut = useMutation({
    mutationFn: async (v: {
      booking: Booking;
      status: "accepted" | "declined";
      adTerms?: string;
      adSheet?: string;
    }) =>
      statusFn({
        data: {
          booking_id: v.booking.id,
          status: v.status,
          ...(v.adTerms ? { ad_terms: v.adTerms, ad_sheet: v.adSheet ?? v.adTerms } : {}),
        },
      }),
    onSuccess: (_r, v) => {
      qc.invalidateQueries({ queryKey: ["collab", "bookings"] });
      setSheet((s) => (s?.kind === "accept" && s.id === v.booking.id ? null : s));
      const name = brandName(v.booking, escrowRowFor(v.booking, escrowState)) ?? "the brand";
      if (v.status === "declined") toast.success("Invite declined.");
      else if (acctView === "absent") {
        toast.success(`Invite accepted. Add M-Pesa or bank so ${name} can pay you in.`, {
          action: { label: "Add", onClick: () => setSheet({ kind: "payout" }) },
        });
      } else toast.success(`Invite accepted. Uploads open once ${name} pays in.`);
    },
    onError: (e: Error, v) => {
      // The booking's licence is no longer the newest in force (licence_outdated): said with the
      // brand's name, and the sheet closes; the reload shows the booking can't be accepted.
      const outdated = e.message === TERMS_OUTDATED();
      toast.error(
        outdated
          ? TERMS_OUTDATED(brandWordOf(v.booking))
          : userFacingMessage(
              e,
              v.status === "accepted"
                ? "Couldn't accept this booking. Try again."
                : "Couldn't decline this booking. Try again.",
            ),
      );
      if (outdated) setSheet((s) => (s?.kind === "accept" && s.id === v.booking.id ? null : s));
      // The terms may have changed (licence_changed, licence_outdated, or a sheet of another
      // version, SHEET_CHANGED): the sheet shows the booking's current ones after the reload.
      // The booking itself moved on, or SokoSauti refused for good (code conflict, RELAY_WORDS
      // changed / refused): the list reloads, as the sentence asks.
      if (v.adTerms || outdated || e.message === SHEET_CHANGED || errorKind(e) === "conflict") {
        qc.invalidateQueries({ queryKey: ["collab", "bookings"] });
      }
      // A one-tap accept of a booking that carries the licence (licence_required): reloaded, and
      // the Accept sheet opens once its terms are there.
      if (!v.adTerms && e.message === LICENCE_REQUIRED) {
        qc.invalidateQueries({ queryKey: ["collab", "bookings"] });
        setSheet({ kind: "accept", id: v.booking.id });
      }
    },
  });

  // The list waits for the bookings, one attempt at the pushed escrow state (it
  // changes stages), and the payout account for at most a few seconds: a retry
  // or a slow SokoSauti call never holds invites behind a skeleton.
  const escrowSettle = useQuerySettled(qc, ["collab", "escrow-state"]);
  const bookingsLoading = bookingsJson === undefined && !bookingsQuery.isError;
  const bookingsFailed = bookingsJson === undefined && bookingsQuery.isError;
  const acctWaitOver = useElapsed(bookingsJson !== undefined, 4_000);
  const dataPending =
    bookingsLoading ||
    (acctView === "loading" && !acctWaitOver) ||
    (!escrowSettle.first && !bookingsFailed);
  // Toasts seed only from fully settled data, so a page load never announces old news.
  const dataReady = bookingsJson !== undefined && escrowSettle.final;

  const detailOpenId = sheet?.kind === "detail" ? sheet.id : null;
  if (detailOpenId) lastDetailId.current = detailOpenId;

  const items: CollabItem[] = bookings.map((b) => {
    const s = escrowRowFor(b, escrowState);
    return { b, s, stage: collabStage(b, { s, acct, now }) };
  });
  const groups = groupCollabs(items);
  const money = moneySummary(items);
  const activeTab = tab ?? defaultTab(groups);
  const viewCtx: ViewCtx = {
    now,
    acct,
    account,
    creatorName: (profile as { display_name?: string | null }).display_name ?? null,
  };

  // The default tab is chosen once, on the first load; after that it is the creator's choice.
  useEffect(() => {
    if (tab === null && dataReady && !dataPending) setTab(defaultTab(groups));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataReady, dataPending]);

  useEffect(() => {
    const update = () => setOnline(navigator.onLine !== false);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  // "Open in Collabs" from a booked post's Post options (`?booking=`, create-v3 3.2): its booking's
  // sheet opens once, as soon as the list has it.
  const { booking: linkedBooking } = Route.useSearch();
  const linkedOpened = useRef(false);
  useEffect(() => {
    if (!linkedBooking || linkedOpened.current || !dataReady) return;
    linkedOpened.current = true;
    const hit = items.find((i) => i.b.id.toLowerCase() === linkedBooking.toLowerCase());
    if (hit) setSheet({ kind: "detail", id: hit.b.id });
  }, [linkedBooking, dataReady, items]);

  // A collab that disappears from the list closes its sheet.
  const detailGone = !!detailOpenId && dataReady && !items.some((i) => i.b.id === detailOpenId);
  useEffect(() => {
    if (detailGone) setSheet(null);
  }, [detailGone]);
  // The Accept sheet closes once its invite has no terms left to agree to (accepted, gone), or
  // terms that can't be agreed to here (replaced since the brand sent them, or a version this build
  // has no bullets for).
  const acceptItem =
    sheet?.kind === "accept"
      ? (items.find(
          (i) =>
            i.b.id === sheet.id &&
            needsAgreement(i.b) &&
            !termsOutdated(i.b) &&
            !termsUnsupported(i.b),
        ) ?? null)
      : null;
  // The bullets of the booking's own licence version.
  const acceptView =
    acceptItem && needsAgreement(acceptItem.b)
      ? acceptSheetView(acceptItem.b, profile.handle)
      : null;
  const acceptGone = sheet?.kind === "accept" && !acceptItem && dataReady;
  useEffect(() => {
    if (acceptGone) setSheet(null);
  }, [acceptGone]);

  // Announce the moment a campaign becomes funded so the creator knows uploads opened.
  // Seeded only once the bookings and the pushed escrow state have loaded, so a
  // page load never announces campaigns that were already funded.
  const fundedSeen = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!dataReady) return;
    const funded = new Set(bookings.filter((b) => b.escrow?.status === "funded").map((b) => b.id));
    if (fundedSeen.current === null) {
      fundedSeen.current = funded;
      return;
    }
    for (const id of funded) {
      if (!fundedSeen.current.has(id)) {
        const b = bookings.find((x) => x.id === id);
        if (b) {
          const name = brandName(b, escrowRowFor(b, escrowState)) ?? "The brand";
          toast.success(`${name} paid in. You can upload now.`, {
            action: { label: "Upload", onClick: () => deliverRef.current(b) },
          });
        }
        break;
      }
    }
    fundedSeen.current = funded;
  }, [bookings, dataReady, escrowState]);

  // The same pattern for a payout landing while the creator is on the page.
  const paidSeen = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!dataReady || dataPending) return;
    const paidItems = items.filter((i) => i.stage === "paid");
    const paid = new Set(paidItems.map((i) => i.b.id));
    if (paidSeen.current === null) {
      paidSeen.current = paid;
      return;
    }
    const fresh = paidItems.find((i) => !paidSeen.current!.has(i.b.id));
    if (fresh) {
      const name = brandName(fresh.b, fresh.s);
      const t = transferOf(fresh.b);
      const amount = t ? formatMoney(t.amount, t.currency) : null;
      toast.success(
        amount
          ? `Paid: ${amount} for ${name ? `your ${name} collab` : "a collab"}.`
          : name
            ? `${name} payout sent to your account.`
            : "A collab payout was sent to your account.",
      );
    }
    paidSeen.current = paid;
  });

  // ---- Actions ----
  // Upload opens the composer for the booking with its filtered picker, in the same tap (the old
  // sheet while CREATE_V2 is off). From the detail sheet, after the sheet's history entry is off.
  function deliver(b: Booking) {
    if (!CREATE_V2) {
      setPublishFor(b);
      return;
    }
    const collab = collabContextFor(b);
    const open = () => openCreate({ source: "collab", collab });
    if (!sheetOpen.current) {
      open();
      return;
    }
    setSheet(null);
    afterSheetEntry(open);
  }
  deliverRef.current = deliver;
  const onAction = (b: Booking, action: CollabAction) => {
    switch (action) {
      case "accept":
        // A booking with the brand ad licence opens the Accept sheet; any other is one tap. One
        // whose licence terms didn't load is neither: reloaded, so it can be agreed to. Nor is one
        // sent under a licence that has since been replaced (the brand sends it again), or one
        // whose version this build has no bullets for (a newer build shows them).
        if (termsOutdated(b)) toast.error(TERMS_OUTDATED(brandWordOf(b)));
        else if (termsUnsupported(b)) toast.error(TERMS_UNSUPPORTED);
        else if (needsAgreement(b)) setSheet({ kind: "accept", id: b.id });
        else if (termsMissing(b)) {
          toast.error(TERMS_UNAVAILABLE);
          qc.invalidateQueries({ queryKey: ["collab", "bookings"] });
        } else if (!statusMut.isPending) statusMut.mutate({ booking: b, status: "accepted" });
        break;
      case "decline":
        if (!statusMut.isPending) setDeclineFor(b);
        break;
      case "upload":
      case "upload_changes":
        deliver(b);
        break;
      case "add_account":
      case "check_account":
        setSheet({ kind: "payout" });
        break;
    }
  };
  const detailWithDelivering = (v: ReturnType<typeof detailView>) => ({
    ...v,
    card: withDelivering(v.card, delivering(v.card.id)),
  });
  const pendingFor = (b: Booking): CollabAction | null =>
    statusMut.isPending && statusMut.variables?.booking.id === b.id
      ? statusMut.variables.status === "accepted"
        ? "accept"
        : "decline"
      : null;

  const goToTab = (t: CollabTab) => {
    setTab(t);
    requestAnimationFrame(() => {
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      document
        .getElementById("collabs")
        ?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
      panelRef.current?.focus({ preventScroll: true });
    });
  };

  const copyText = async (text: string, what: "Campaign ID" | "Reference") => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(`${what} copied`);
    } catch {
      toast.error("Couldn't copy. Press and hold to copy it.");
    }
  };

  // Android Back closes an open sheet instead of leaving Collabs.
  useBackToClose(sheet !== null, () => setSheet(null));

  // ---- Booking page, link and rates ----
  const gaps = listingGaps(profile);
  const listingStatus = listingQuery.data?.status ?? null;
  const linkKnown = !(profile.verified && profile.is_premium && listingQuery.isPending);
  const link = linkKnown ? profileLinkFor(profile, listingStatus) : null;
  const ratesState: "loading" | "error" | "ready" =
    rateJson !== undefined ? "ready" : rateQuery.isError ? "error" : "loading";
  const priced = pricedCount(asRateRow(rateJson as Json));
  const noRates = ratesState === "ready" && priced === 0;
  const shareable = link && !noRates ? link : null;
  const shareLabel = shareable
    ? shareable.kind === "booking"
      ? "Share booking link"
      : "Share profile link"
    : null;
  const share = () => {
    if (shareable)
      void shareOrCopy(shareable, (profile as { display_name?: string | null }).display_name);
  };
  const availability = availabilityQuery.data?.status ?? null;
  // A link whose page says "Unavailable" isn't pushed from the header; the
  // booking page card offers to switch back first.
  const unavailable = availability === "unavailable";
  const switchToAvailable = () => {
    if (availability !== "available" && !availabilityMut.isPending)
      availabilityMut.mutate("available");
  };

  const directory: DirectoryView =
    gaps.length > 0
      ? { state: "gaps", gaps }
      : listingQuery.isError
        ? { state: "hidden" }
        : listingQuery.isPending
          ? { state: "loading" }
          : listingStatus === "listed"
            ? { state: "live" }
            : { state: "pending" };
  const linkView: LinkView = !String(profile.handle ?? "")
    .replace(/^@/, "")
    .trim()
    ? { state: "no_handle" }
    : noRates
      ? { state: "no_rates", kind: link?.kind ?? "booking" }
      : link
        ? { state: "ok", link }
        : { state: "loading" };

  const setup = setupState({ rates: ratesState, priced, acct: acctView, gaps });
  const setupOpen = setup.open.length > 0;
  const noBookings = !bookingsFailed && bookings.length === 0;
  const setupCard = setupOpen ? (
    <SetupCard
      steps={setup.steps}
      done={setup.done}
      pricedCount={priced}
      accountText={account ? accountLabel(account) : null}
      gaps={gaps}
      hasCollabs={bookings.length > 0}
      onStep={(key) => setSheet(key === "rates" ? { kind: "rates" } : { kind: "payout" })}
    />
  ) : null;
  const setupOnTop = !dataPending && noBookings;

  const accountView: AccountView =
    acctView === "present" && account
      ? { status: "present", account }
      : acctView === "loading"
        ? { status: "loading" }
        : acctView === "error"
          ? { status: "error" }
          : { status: "absent" };
  const showMoney = showMoneyFor(acctView, money, bookingsFailed);
  const accountAlert = showMoney && showsAccountAlert(money, accountView);
  // Next action first: with something to do, the tabs lead, unless the money card
  // carries the one alert that unblocks payouts (or there is nothing to do). The
  // order is set on the first load, so accepting the last invite doesn't reshuffle the page.
  if (startedEmpty.current === null && !dataPending && !bookingsFailed) {
    startedEmpty.current = groups.todo.length === 0;
  }
  const moneyFirst = accountAlert || (startedEmpty.current ?? groups.todo.length === 0);
  // One orange "Add M-Pesa or bank" per screen: the money card's alert, or else
  // the first card that asks for it. Every other card gets a quiet link.
  const firstAccountCard = accountAlert
    ? null
    : (groups.todo.find((i) => cardView(i, viewCtx).primary === "add_account")?.b.id ?? null);
  // Below the collabs, the checklist adds nothing when its only open step is the
  // payout account and the money card or a collab card already offers it.
  const setupBelow =
    !!setupCard &&
    !((showMoney || firstAccountCard) && setup.open.every((s) => s.key === "payout"));

  const banner: RefreshBanner =
    bookingsJson === undefined
      ? null
      : !online
        ? { kind: "offline" }
        : bookingsQuery.isError
          ? {
              kind: "cached",
              updated: relativeUpdated(bookingsQuery.dataUpdatedAt, now),
              onRetry: () => void bookingsQuery.refetch(),
            }
          : null;

  const detailId = detailOpenId ?? lastDetailId.current;
  const detailItem = detailId ? (items.find((i) => i.b.id === detailId) ?? null) : null;
  const shown = groups[activeTab];

  const moneyCard = showMoney ? (
    <MoneyCard
      summary={money}
      account={accountView}
      updated={relativeUpdated(bookingsQuery.dataUpdatedAt, now)}
      firstNeedsAccountBrand={
        money.blocked.needsAccount[0]
          ? brandName(money.blocked.needsAccount[0].b, money.blocked.needsAccount[0].s)
          : null
      }
      onTile={goToTab}
      onManageAccount={() => setSheet({ kind: "payout" })}
      onRetryAccount={() => void payoutAcct.refetch()}
      onHowPayouts={() => setSheet({ kind: "how" })}
    />
  ) : null;

  return (
    <>
      <div className="space-y-6 pb-6 pt-1">
        <CollabsHeader
          summary={
            dataPending ? null : !bookingsFailed && bookings.length === 0 ? summaryLine(groups) : ""
          }
          shareKind={shareable && !unavailable ? shareable.kind : null}
          onShare={share}
        />

        {setupOnTop &&
          (setupCard ??
            (setup.allDone ? (
              <ReadyCard
                shareLabel={shareLabel}
                shareKind={shareable?.kind ?? null}
                onShare={share}
                unavailable={unavailable}
                onSwitchAvailable={switchToAvailable}
              />
            ) : null))}

        {dataPending ? (
          <>
            <CollabsBodySkeleton />
            <span role="status" className="sr-only">
              Loading your collabs
            </span>
          </>
        ) : bookingsFailed ? (
          <CollabsLoadError onRetry={() => void bookingsQuery.refetch()} />
        ) : (
          <>
            {moneyFirst && moneyCard}
            {noBookings ? (
              <FirstInviteCard />
            ) : (
              <CollabTabs
                tab={activeTab}
                counts={{
                  todo: groups.todo.length,
                  waiting: groups.waiting.length,
                  done: groups.done.length,
                }}
                onTab={setTab}
                banner={banner}
                panelRef={panelRef}
              >
                {shown.length === 0 ? (
                  <TabEmpty
                    tab={activeTab}
                    waiting={groups.waiting.length}
                    onSeeWaiting={() => setTab("waiting")}
                    shareLabel={bookings.length === 0 ? shareLabel : null}
                    onShare={share}
                  />
                ) : activeTab === "done" ? (
                  <DoneList
                    views={shown.map((i) => cardView(i, viewCtx))}
                    onOpen={(id) => setSheet({ kind: "detail", id })}
                  />
                ) : (
                  shown.map((i) => {
                    const view = withDelivering(cardView(i, viewCtx), delivering(i.b.id));
                    return (
                      <CollabCard
                        key={i.b.id}
                        view={i.b.id === firstAccountCard ? view : withQuietAccount(view)}
                        onOpen={() => setSheet({ kind: "detail", id: i.b.id })}
                        onAction={(a) => onAction(i.b, a)}
                        pending={pendingFor(i.b)}
                      />
                    );
                  })
                )}
              </CollabTabs>
            )}
            {!moneyFirst && moneyCard}
          </>
        )}

        {!setupOnTop && setupBelow && setupCard}

        <BookingPageCard
          directory={directory}
          availability={
            availabilityQuery.data
              ? {
                  state: "ready",
                  value: availabilityMut.isPending
                    ? (availabilityMut.variables ?? availabilityQuery.data.status)
                    : availabilityQuery.data.status,
                  saving: availabilityMut.isPending,
                }
              : {
                  state: availabilityQuery.isError ? "error" : "loading",
                  value: null,
                  saving: false,
                }
          }
          onAvailability={(value) => {
            // One option is always on: choosing one switches the others off.
            if (value !== availabilityQuery.data?.status) availabilityMut.mutate(value);
          }}
          onRetryAvailability={() => void availabilityQuery.refetch()}
          link={linkView}
          onShare={share}
          onCopy={() => {
            if (link) void copyLink(link);
          }}
        />

        <RatesCard
          rate={asRateRow(rateJson as Json)}
          currency={rawRateCurrency(rateJson as Json) ?? "USD"}
          state={ratesState}
          onEdit={(focus) => setSheet({ kind: "rates", focus })}
          onRetry={() => void refetchRate()}
        />
      </div>

      <CollabDetailSheet
        open={sheet?.kind === "detail" && !!detailItem}
        view={detailItem ? detailWithDelivering(detailView(detailItem, viewCtx)) : null}
        onOpenChange={(o) => !o && setSheet(null)}
        onAction={(a) => detailItem && onAction(detailItem.b, a)}
        pending={detailItem ? pendingFor(detailItem.b) : null}
        onCopy={copyText}
      />
      <RateCardSheet
        open={sheet?.kind === "rates"}
        onOpenChange={(o) => !o && setSheet(null)}
        initial={rate}
        savedCurrency={rawRateCurrency(rateJson as Json) ?? "USD"}
        focus={sheet?.kind === "rates" ? sheet.focus : undefined}
        saving={rateMut.isPending}
        onSave={(row) => rateMut.mutate(row)}
      />
      <PayoutAccountSheet
        open={sheet?.kind === "payout"}
        onOpenChange={(o) => !o && setSheet(null)}
      />
      <HowPayoutsSheet open={sheet?.kind === "how"} onOpenChange={(o) => !o && setSheet(null)} />
      <AcceptSheet
        open={!!acceptItem}
        onOpenChange={(o) => !o && setSheet(null)}
        view={acceptView}
        logo={acceptItem ? cardView(acceptItem, viewCtx) : null}
        pending={
          !!acceptItem && statusMut.isPending && statusMut.variables?.booking.id === acceptItem.b.id
        }
        onAccept={() => {
          if (!acceptItem || !needsAgreement(acceptItem.b) || !acceptView) return;
          if (statusMut.isPending || termsOutdated(acceptItem.b)) return;
          statusMut.mutate({
            booking: acceptItem.b,
            status: "accepted",
            adTerms: acceptItem.b.ad_terms.version,
            adSheet: acceptView.licence.version,
          });
        }}
      />
      <DeclineDialog
        open={!!declineFor}
        brand={
          declineFor
            ? (brandName(declineFor, escrowRowFor(declineFor, escrowState)) ?? "The brand")
            : "The brand"
        }
        onCancel={() => setDeclineFor(null)}
        onConfirm={() => {
          if (declineFor) statusMut.mutate({ booking: declineFor, status: "declined" });
          setDeclineFor(null);
        }}
      />

      {!CREATE_V2 && publishFor && (
        <CreatePostSheet
          open
          onClose={() => setPublishFor(null)}
          collab={collabContextFor(publishFor)}
        />
      )}
    </>
  );
}
