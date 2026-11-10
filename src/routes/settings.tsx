import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Bell, Loader2, Share2, UserRound } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useSession } from "@/hooks/use-session";
import { myProfile } from "@/lib/posts.functions";
import { updateProfile, disableAccount, deleteAccount } from "@/lib/account.functions";
import { updateNotifPrefs } from "@/lib/notifications.functions";
import { validateUploadedMedia } from "@/lib/mediaValidation.functions";
import {
  UserFacingError,
  errorKind,
  isUserFacingError,
  userFacingMessage,
} from "@/lib/userFacingError";
import { listingGaps, type ListingGap, type ListingGapKey } from "@/lib/billing/listing-readiness";
import { PREMIUM_BILLING_KEY } from "@/hooks/usePremiumBilling";
import { useAppHidesPurchases } from "@/hooks/useAppHidesPurchases";
import { uploadActions } from "@/lib/upload/manager";
import { endShareSession } from "@/components/chat/storyShare";
import {
  handleLock,
  profileForm,
  profileSavePayload,
  sameForm,
  socialForm,
  socialSavePayload,
  type ProfileForm,
  type SettingsProfile,
  type SocialForm,
} from "@/lib/settings/settings-rules";
import { PaystackUpgradeCard } from "@/components/PaystackUpgradeCard";
import { SettingsHeader } from "@/components/settings/SettingsHeader";
import { ProfileHero } from "@/components/settings/ProfileHero";
import { ProfileFields } from "@/components/settings/ProfileFields";
import { SocialFields } from "@/components/settings/SocialFields";
import { NotificationRows, type NotifPrefs } from "@/components/settings/NotificationRows";
import { SecuritySection } from "@/components/settings/SecuritySection";
import { AccountSection } from "@/components/settings/AccountSection";
import { SaveBar } from "@/components/settings/SaveBar";
import { SectionCard } from "@/components/settings/SettingsPrimitives";
import { uploadType } from "@/lib/media/uploadType";

const IMAGE_EXT_ALLOW = new Set(["jpg", "jpeg", "png", "gif", "webp", "heic", "heif"]);
const IMAGE_MIME_ALLOW = new Set([
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
  "image/heic",
  "image/heif",
]);

/** Where each missing listing item is edited on this page. */
const GAP_TARGET: Record<ListingGapKey, string> = {
  avatar: "settings-avatar",
  display_name: "settings-display-name",
  bio: "settings-bio",
  niche: "settings-niche",
  region: "settings-region",
  city: "settings-city",
  languages: "settings-languages",
};

/**
 * The profile section's line. The app's under Play Billing (APP_PURCHASES = "play_billing")
 * drops the Premium sync clause (no purchase steering); today the app reads the web's.
 */
const PROFILE_DESCRIPTION =
  "What brands see in the SokoSauti Creator Directory. Changes sync automatically once you're premium, and only complete profiles are listed.";
const APP_PROFILE_DESCRIPTION =
  "What brands see in the SokoSauti Creator Directory. Only complete profiles are listed.";
/** A brand account's line: it is never listed in the Creator Directory, Premium or not. */
const BRAND_PROFILE_DESCRIPTION =
  "Your public brand profile on SokoSauti Creators. Brand accounts aren't listed in the Creator Directory.";

/**
 * The social section's line. The handles reach brands only through the Creator Directory, where a
 * brand account is never listed, so a brand's line doesn't say brands see them.
 */
const SOCIAL_DESCRIPTION =
  "Show brands where else you create. Optional, and self-reported for now.";
const BRAND_SOCIAL_DESCRIPTION =
  "Where else your brand posts. Optional, and self-reported for now.";

/** The alert named in the message when its switch cannot be saved. */
const ALERT_NAMES: Record<keyof NotifPrefs, string> = {
  notif_likes: "your like alerts",
  notif_comments: "your comment alerts",
  notif_follows: "your follower alerts",
};

export const Route = createFileRoute("/settings")({
  head: () => ({
    meta: [
      { title: "Account settings · SokoSauti Creators Hub" },
      {
        name: "description",
        content: "Manage your profile, directory listing, alerts and password.",
      },
      { name: "robots", content: "noindex, nofollow" },
      { property: "og:title", content: "Account settings · SokoSauti Creators Hub" },
      {
        property: "og:description",
        content: "Manage your profile, directory listing, alerts and password.",
      },
      { property: "og:url", content: "https://creators.sokosauti.com/settings" },
      { property: "og:type", content: "website" },
    ],
    links: [{ rel: "canonical", href: "https://creators.sokosauti.com/settings" }],
  }),
  component: SettingsPage,
});

function SettingsPage() {
  const { user, loading } = useSession();
  const navigate = useNavigate();
  const readOnly = useAppHidesPurchases();
  const qc = useQueryClient();
  const profFn = useServerFn(myProfile);
  const updFn = useServerFn(updateProfile);
  const prefFn = useServerFn(updateNotifPrefs);
  const disableFn = useServerFn(disableAccount);
  const deleteFn = useServerFn(deleteAccount);

  const profileKey = ["my-profile", user?.id] as const;
  const { data, isError, isFetching, refetch } = useQuery({
    queryKey: profileKey,
    queryFn: () => profFn(),
    enabled: !!user,
  });
  const profile = data?.profile as SettingsProfile | undefined;

  // What the creator is editing, and what is saved. Dirty means they differ.
  const [form, setForm] = useState<ProfileForm | null>(null);
  const [saved, setSaved] = useState<ProfileForm | null>(null);
  const [socials, setSocials] = useState<SocialForm | null>(null);
  const [savedSocials, setSavedSocials] = useState<SocialForm | null>(null);
  // Bumps when the form is replaced from outside the editing (Discard, or the server's copy), so field UI state restarts.
  const [formEpoch, setFormEpoch] = useState(0);
  const [uploading, setUploading] = useState({ avatar: false, cover: false });
  const [detecting, setDetecting] = useState(false);

  // Load the forms once, from the first profile the page receives.
  useEffect(() => {
    if (!profile || form) return;
    const f = profileForm(profile);
    const s = socialForm(profile);
    setForm(f);
    setSaved(f);
    setSocials(s);
    setSavedSocials(s);
  }, [profile, form]);

  // A refetch brings in the server's copy, but only where nothing is unsaved, so it
  // never overwrites what the creator is typing. The server can store a value in a
  // different form (a username it lowercased), and the page should show that.
  const seenProfile = useRef<SettingsProfile | undefined>(undefined);
  useEffect(() => {
    if (!profile || profile === seenProfile.current) return;
    seenProfile.current = profile;
    if (form && saved && sameForm(form, saved)) {
      const f = profileForm(profile);
      if (f.niche !== form.niche) setFormEpoch((e) => e + 1);
      setForm(f);
      setSaved(f);
    }
    if (socials && savedSocials && sameForm(socials, savedSocials)) {
      const s = socialForm(profile);
      setSocials(s);
      setSavedSocials(s);
    }
  }, [profile, form, saved, socials, savedSocials]);

  // "Saved before" decides the wording of the first save.
  const hasSavedBefore = !!(
    profile?.niche &&
    profile?.region &&
    profile?.city &&
    (profile?.languages?.length ?? 0) > 0 &&
    profile?.bio
  );

  const saveProfile = useMutation({
    mutationFn: (f: ProfileForm) => updFn({ data: profileSavePayload(f) }),
    onSuccess: (_result, f) => {
      setSaved(f);
      toast.success(hasSavedBefore ? "Profile updated" : "Profile saved");
      qc.invalidateQueries({ queryKey: ["my-profile"] });
      // The billing page's checklist reads these fields too, and a Premium save pushes the listing.
      qc.invalidateQueries({ queryKey: [PREMIUM_BILLING_KEY] });
      qc.invalidateQueries({ queryKey: ["directory-listing"] });
    },
    onError: (e: Error) => toast.error(userFacingMessage(e, "Couldn't save. Try again.")),
  });

  const saveSocials = useMutation({
    mutationFn: (s: SocialForm) => updFn({ data: socialSavePayload(s) }),
    onSuccess: (_result, s) => {
      setSavedSocials(s);
      toast.success("Social handles saved");
      qc.invalidateQueries({ queryKey: ["my-profile"] });
    },
    onError: (e: Error) => toast.error(userFacingMessage(e, "Couldn't save. Try again.")),
  });

  // The switch moves at once and snaps back with a message if the save fails.
  const prefMut = useMutation({
    mutationFn: (patch: Partial<NotifPrefs>) => prefFn({ data: patch }),
    onMutate: async (patch) => {
      await qc.cancelQueries({ queryKey: ["my-profile"] });
      const previous = qc.getQueryData<{ profile: SettingsProfile }>(profileKey);
      qc.setQueryData<{ profile: SettingsProfile }>(profileKey, (old) =>
        old ? { ...old, profile: { ...old.profile, ...patch } } : old,
      );
      return { previous };
    },
    onError: (_error, patch, context) => {
      if (context?.previous) qc.setQueryData(profileKey, context.previous);
      const key = Object.keys(patch)[0] as keyof NotifPrefs | undefined;
      toast.error(`Couldn't update ${key ? ALERT_NAMES[key] : "your alerts"}. Try again.`);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ["my-profile"] }),
  });

  useEffect(() => {
    if (!loading && !user) navigate({ to: "/auth" });
  }, [loading, user, navigate]);

  // Links from /billing land on #photo or #profile. Those sections render only once
  // the profile has loaded, so jump after that (once per visit, not on every render).
  const ready = !!form && !!socials && !!profile;
  const jumpedToHash = useRef(false);
  useEffect(() => {
    if (!ready || jumpedToHash.current) return;
    jumpedToHash.current = true;
    const id = window.location.hash.slice(1);
    if (id) document.getElementById(id)?.scrollIntoView({ block: "start" });
  }, [ready]);

  // Focus moves to fields that sit under the sticky header or the Save bar: keep them clear.
  useEffect(() => {
    const root = document.documentElement.style;
    const before = { top: root.scrollPaddingTop, bottom: root.scrollPaddingBottom };
    root.scrollPaddingTop = "8.5rem";
    root.scrollPaddingBottom = "6rem";
    return () => {
      root.scrollPaddingTop = before.top;
      root.scrollPaddingBottom = before.bottom;
    };
  }, []);

  if (loading || !user) {
    return (
      <div className="grid min-h-screen place-items-center">
        <Loader2 className="h-6 w-6 animate-spin text-primary" aria-hidden />
        <span role="status" className="sr-only">
          Loading
        </span>
      </div>
    );
  }

  const profileDirty = !!form && !!saved && !sameForm(form, saved);
  const socialDirty = !!socials && !!savedSocials && !sameForm(socials, savedSocials);
  const dirty = profileDirty || socialDirty;
  const saving = saveProfile.isPending || saveSocials.isPending;

  // The listing rule, read from what the creator has typed so far (the photo comes from the saved profile).
  // A brand account is never listed in the Creator Directory: no listing rule, no meter.
  const isBrand = !!profile?.is_brand;
  const gaps: ListingGap[] =
    form && profile && !isBrand
      ? listingGaps({
          display_name: form.displayName,
          avatar_url: profile.avatar_url,
          bio: form.bio,
          niche: form.niche,
          region: form.region,
          city: form.city,
          languages: form.languages,
        })
      : [];
  const missing = new Set<ListingGapKey>(gaps.map((g) => g.key));
  const lock = handleLock({
    isBrand,
    handleUpdatedAt: profile?.handle_updated_at,
    now: new Date(),
  });

  const notifPrefs: NotifPrefs = {
    notif_likes: profile?.notif_likes ?? true,
    notif_comments: profile?.notif_comments ?? true,
    notif_follows: profile?.notif_follows ?? true,
  };

  const patchForm = (patch: Partial<ProfileForm>) => setForm((f) => (f ? { ...f, ...patch } : f));
  const patchSocials = (patch: Partial<SocialForm>) =>
    setSocials((s) => (s ? { ...s, ...patch } : s));

  // Each save reports its own failure, and a failed profile save does not stop the social save.
  const save = async () => {
    if (form && profileDirty) await saveProfile.mutateAsync(form).catch(() => undefined);
    if (socials && socialDirty) await saveSocials.mutateAsync(socials).catch(() => undefined);
  };

  const discard = () => {
    if (saved) setForm(saved);
    if (savedSocials) setSocials(savedSocials);
    setFormEpoch((e) => e + 1);
  };

  const uploadImage = async (file: File, kind: "avatar" | "cover") => {
    setUploading((u) => ({ ...u, [kind]: true }));
    try {
      const ext = (file.name.split(".").pop() || "").toLowerCase();
      if (!IMAGE_EXT_ALLOW.has(ext) || (file.type && !IMAGE_MIME_ALLOW.has(file.type))) {
        throw new UserFacingError(
          "Only JPEG, PNG, GIF, WebP, or HEIC images are allowed.",
          "invalid",
        );
      }
      if (file.size > 15 * 1024 * 1024) {
        throw new UserFacingError("Image must be under 15 MB.", "too_large");
      }
      const safeExt = ext === "jpeg" ? "jpg" : ext;
      const path =
        kind === "avatar"
          ? `${user.id}/avatars/${Date.now()}.${safeExt}`
          : `${user.id}/covers/${Date.now()}.${safeExt}`;
      const { error: upErr } = await supabase.storage
        .from("creator-media")
        .upload(path, file, { upsert: true, contentType: uploadType(file) });
      if (upErr) {
        // Storage's own words ("Bucket not found", a policy, a size limit) stay in the console.
        console.error("[settings] photo upload failed", upErr);
        throw upErr;
      }
      await validateUploadedMedia({ data: { path } });
      const { data: pub } = supabase.storage.from("creator-media").getPublicUrl(path);
      await updFn({
        data: kind === "avatar" ? { avatar_url: pub.publicUrl } : { cover_url: pub.publicUrl },
      });
      toast.success(kind === "avatar" ? "Profile picture updated" : "Cover image updated");
      qc.invalidateQueries({ queryKey: ["my-profile"] });
      qc.invalidateQueries({ queryKey: [PREMIUM_BILLING_KEY] });
      qc.invalidateQueries({ queryKey: ["directory-listing"] });
    } catch (e: unknown) {
      toast.error(
        !isUserFacingError(e) && errorKind(e) === "too_large"
          ? "That photo is too large. Choose a smaller one."
          : userFacingMessage(e, "Upload failed. Try again."),
      );
    } finally {
      setUploading((u) => ({ ...u, [kind]: false }));
    }
  };

  const detectLocation = async () => {
    if (!navigator.geolocation) {
      toast.error("Location not supported on this device");
      return;
    }
    const t = toast.loading("Detecting your location…");
    setDetecting(true);
    try {
      const pos = await new Promise<GeolocationPosition>((resolve, reject) =>
        navigator.geolocation.getCurrentPosition(resolve, reject, {
          enableHighAccuracy: true,
          timeout: 10000,
          maximumAge: 60000,
        }),
      );
      const { latitude, longitude } = pos.coords;
      const res = await fetch(
        `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${latitude}&longitude=${longitude}&localityLanguage=en`,
      );
      const j = await res.json();
      const detectedCity: string = j.city || j.locality || j.principalSubdivision || "";
      const detectedRegion: string = j.countryName || j.principalSubdivision || "";
      patchForm({
        ...(detectedCity ? { city: detectedCity } : {}),
        ...(detectedRegion ? { region: detectedRegion } : {}),
      });
      toast.success("Location detected", { id: t });
    } catch (err: unknown) {
      const denied =
        typeof err === "object" && err !== null && (err as { code?: number }).code === 1;
      toast.error(
        denied
          ? "Permission denied: allow location access to auto-detect"
          : "Couldn't detect location. Enter manually.",
        { id: t },
      );
    } finally {
      setDetecting(false);
    }
  };

  const focusGap = (gap: ListingGap) => {
    const target = document.getElementById(GAP_TARGET[gap.key]);
    if (!target) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    target.scrollIntoView({ block: "center", behavior: reduce ? "auto" : "smooth" });
    target.focus({ preventScroll: true });
  };

  // A post still on its way is ended before the session goes, while it can still delete what was
  // uploaded; it never carries on under the next creator who signs in on this phone. A story
  // being shared (or one that failed, with its file) is forgotten the same way.
  const signOut = async () => {
    await uploadActions.endSession();
    endShareSession();
    await supabase.auth.signOut();
    qc.clear();
    navigate({ to: "/" });
  };

  const onDisable = async () => {
    try {
      await disableFn();
      await uploadActions.endSession();
      endShareSession();
      await supabase.auth.signOut();
      qc.clear();
      toast("Account disabled");
      navigate({ to: "/" });
    } catch (e: unknown) {
      toast.error(userFacingMessage(e, "Couldn't disable your account. Try again."));
    }
  };

  // A refusal or failure throws with the true state in its message (for example, the
  // subscription was cancelled but the account was not deleted). AccountSection keeps the
  // dialog open and shows that message in it, rather than in a toast that times out.
  const onDelete = async () => {
    await deleteFn();
    // The account is gone: nothing of its posts is kept for a next sign-in.
    await uploadActions.endSession({ forget: true });
    endShareSession();
    await supabase.auth.signOut();
    qc.clear();
    toast("Account deleted");
    navigate({ to: "/" });
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
      className="relative mx-auto min-h-screen w-full max-w-[520px] bg-background pb-40"
    >
      <SettingsHeader ready={ready} />

      {form && socials && profile ? (
        <div className="space-y-5 px-4 pt-5 sm:px-5">
          <ProfileHero
            name={form.displayName || profile.display_name || ""}
            handle={form.handle}
            avatarUrl={profile.avatar_url ?? null}
            coverUrl={profile.cover_url ?? null}
            gaps={gaps}
            unsaved={profileDirty}
            uploadingAvatar={uploading.avatar}
            uploadingCover={uploading.cover}
            onPickAvatar={(file) => void uploadImage(file, "avatar")}
            onPickCover={(file) => void uploadImage(file, "cover")}
            onFocusGap={focusGap}
            listing={!isBrand}
            premium={!!profile.is_premium}
            readOnly={readOnly}
          />

          <SectionCard
            id="profile"
            icon={UserRound}
            title="Profile"
            description={
              isBrand
                ? BRAND_PROFILE_DESCRIPTION
                : readOnly
                  ? APP_PROFILE_DESCRIPTION
                  : PROFILE_DESCRIPTION
            }
          >
            <ProfileFields
              form={form}
              formEpoch={formEpoch}
              onChange={patchForm}
              handleLock={lock}
              missing={missing}
              detecting={detecting}
              onDetect={() => void detectLocation()}
              listing={!isBrand}
            />
          </SectionCard>

          <SectionCard
            id="social"
            icon={Share2}
            title="Social"
            description={isBrand ? BRAND_SOCIAL_DESCRIPTION : SOCIAL_DESCRIPTION}
          >
            <SocialFields form={socials} onChange={patchSocials} listing={!isBrand} />
          </SectionCard>

          <div id="premium" tabIndex={-1} className="scroll-mt-36 focus:outline-none">
            <PaystackUpgradeCard />
          </div>

          <SectionCard
            id="alerts"
            icon={Bell}
            title="Alerts"
            description="Choose what we tell you about."
          >
            <NotificationRows prefs={notifPrefs} onChange={(patch) => prefMut.mutate(patch)} />
          </SectionCard>

          <SecuritySection />

          <AccountSection onSignOut={signOut} onDisable={onDisable} onDelete={onDelete} />
        </div>
      ) : isError ? (
        <SettingsLoadError retrying={isFetching} onRetry={() => void refetch()} />
      ) : (
        <SettingsSkeleton />
      )}

      <SaveBar dirty={dirty && ready} saving={saving} onDiscard={discard} />
    </form>
  );
}

function SettingsLoadError({ retrying, onRetry }: { retrying: boolean; onRetry: () => void }) {
  return (
    <div
      role="alert"
      className="mx-4 mt-5 rounded-3xl bg-surface p-6 text-center shadow-card ring-1 ring-inset ring-border/60 sm:mx-5"
    >
      <p className="font-display text-lg font-bold">We couldn't load your settings</p>
      <p className="mt-1 text-sm text-muted-foreground">Check your connection, then try again.</p>
      <button
        type="button"
        onClick={onRetry}
        disabled={retrying}
        aria-busy={retrying}
        className="mt-5 inline-flex min-h-11 items-center gap-2 rounded-xl bg-primary px-5 text-sm font-bold text-primary-foreground transition active:scale-[0.98] disabled:opacity-60"
      >
        {retrying && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
        {retrying ? "Trying again…" : "Try again"}
      </button>
    </div>
  );
}

function SettingsSkeleton() {
  return (
    <div aria-busy="true" className="space-y-5 px-4 pt-5 sm:px-5">
      <span role="status" className="sr-only">
        Loading settings
      </span>
      <div className="h-36 motion-safe:animate-pulse rounded-3xl bg-surface" />
      <div className="-mt-12 ml-1 h-24 w-24 motion-safe:animate-pulse rounded-[28px] bg-surface-elevated ring-4 ring-background" />
      <div className="h-72 motion-safe:animate-pulse rounded-3xl bg-surface" />
      <div className="h-48 motion-safe:animate-pulse rounded-3xl bg-surface" />
    </div>
  );
}
