import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState, useRef, useEffect, useId } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { ArrowLeft, Camera, Loader2, Bell, Lock, Trash2, PauseCircle, LogOut, MapPin } from "lucide-react";
import { KiteShareIcon } from "@/components/KiteShareIcon";
import { supabase } from "@/integrations/supabase/client";
import { useSession } from "@/hooks/use-session";
import { myProfile } from "@/lib/posts.functions";
import { updateProfile, disableAccount, deleteAccount } from "@/lib/account.functions";
import { updateNotifPrefs } from "@/lib/notifications.functions";
import { validateUploadedMedia } from "@/lib/mediaValidation.functions";
import { isPiEmail } from "@/lib/pi-identity";
import { BIO_MIN_CHARS, listingGaps, listingGapsText } from "@/lib/billing/listing-readiness";
import { PREMIUM_BILLING_KEY } from "@/hooks/usePremiumBilling";

import { PaystackUpgradeCard } from "@/components/PaystackUpgradeCard";

const IMAGE_EXT_ALLOW = new Set(["jpg", "jpeg", "png", "gif", "webp", "heic", "heif"]);
const IMAGE_MIME_ALLOW = new Set(["image/jpeg", "image/png", "image/gif", "image/webp", "image/heic", "image/heif"]);


export const Route = createFileRoute("/settings")({
  head: () => ({
    meta: [
      { title: "Account settings · SokoSauti Creators Hub" },
      { name: "description", content: "Manage your profile, password and notification preferences." },
      { name: "robots", content: "noindex, nofollow" },
      { property: "og:title", content: "Account settings · SokoSauti Creators Hub" },
      { property: "og:description", content: "Manage your profile, password and notification preferences." },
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
  const qc = useQueryClient();
  const profFn = useServerFn(myProfile);
  const updFn = useServerFn(updateProfile);
  const prefFn = useServerFn(updateNotifPrefs);
  const disableFn = useServerFn(disableAccount);
  const deleteFn = useServerFn(deleteAccount);

  const { data } = useQuery({ queryKey: ["my-profile", user?.id], queryFn: () => profFn(), enabled: !!user });
  const profile = data?.profile;
  const fileRef = useRef<HTMLInputElement>(null);
  const coverRef = useRef<HTMLInputElement>(null);
  const bioRef = useRef<HTMLTextAreaElement>(null);

  const [displayName, setDisplayName] = useState("");
  const [handle, setHandle] = useState("");
  const [bio, setBio] = useState("");
  const [niche, setNiche] = useState("");
  const [region, setRegion] = useState("");
  const [city, setCity] = useState("");
  const [languages, setLanguages] = useState(""); // comma-separated
  const [igHandle, setIgHandle] = useState("");
  const [ttHandle, setTtHandle] = useState("");
  const [xHandle, setXHandle] = useState("");
  const [igFollowers, setIgFollowers] = useState("");
  const [ttFollowers, setTtFollowers] = useState("");
  const [xFollowers, setXFollowers] = useState("");
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [uploading, setUploading] = useState(false);
  const [coverUploading, setCoverUploading] = useState(false);

  useEffect(() => {
    if (!profile) return;
    setDisplayName(profile.display_name ?? "");
    setHandle(profile.handle ?? "");
    setBio((profile as any).bio ?? "");
    setNiche((profile as any).niche ?? "");
    setRegion((profile as any).region ?? "");
    setCity((profile as any).city ?? "");
    setLanguages(((profile as any).languages ?? []).join(", "));
    setIgHandle((profile as any).instagram_handle ?? "");
    setTtHandle((profile as any).tiktok_handle ?? "");
    setXHandle((profile as any).x_handle ?? "");
    setIgFollowers((profile as any).instagram_followers?.toString() ?? "");
    setTtFollowers((profile as any).tiktok_followers?.toString() ?? "");
    setXFollowers((profile as any).x_followers?.toString() ?? "");
  }, [profile]);

  // "Saved" once the creator has filled the full marketplace profile at least once
  const hasSavedBefore = !!(
    (profile as any)?.niche &&
    (profile as any)?.region &&
    (profile as any)?.city &&
    ((profile as any)?.languages?.length ?? 0) > 0 &&
    (profile as any)?.bio
  );

  const saveProfile = useMutation({
    mutationFn: () => updFn({
      data: {
        display_name: displayName,
        handle,
        bio,
        niche: niche.trim() || null,
        region: region.trim() || null,
        city: city.trim() || null,
        languages: languages
          .split(",")
          .map((s) => s.trim())
          .filter((s) => s.length >= 2)
          .slice(0, 10),
      },
    }),
    onSuccess: () => {
      toast.success(hasSavedBefore ? "Profile updated" : "Profile saved");
      qc.invalidateQueries({ queryKey: ["my-profile"] });
      // The billing page's "complete your profile" checklist reads these fields too,
      // and a Premium save pushes the listing (held while the profile is incomplete).
      qc.invalidateQueries({ queryKey: [PREMIUM_BILLING_KEY] });
      qc.invalidateQueries({ queryKey: ["marketplace-listing"] });
    },
    onError: (e: any) => toast.error(e?.message ?? "Couldn't save"),
  });

  const saveSocials = useMutation({
    mutationFn: () => updFn({
      data: {
        instagram_handle: igHandle.trim() || null,
        tiktok_handle: ttHandle.trim() || null,
        x_handle: xHandle.trim() || null,
        instagram_followers: igFollowers ? Number(igFollowers) : null,
        tiktok_followers: ttFollowers ? Number(ttFollowers) : null,
        x_followers: xFollowers ? Number(xFollowers) : null,
      },
    }),
    onSuccess: () => { toast.success("Social handles saved"); qc.invalidateQueries({ queryKey: ["my-profile"] }); },
    onError: (e: any) => toast.error(e?.message ?? "Couldn't save"),
  });


  const prefMut = useMutation({
    mutationFn: (patch: { notif_likes?: boolean; notif_comments?: boolean; notif_follows?: boolean }) => prefFn({ data: patch }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["my-profile"] }),
  });

  useEffect(() => {
    if (!loading && !user) navigate({ to: "/auth" });
  }, [loading, user, navigate]);

  // Links from /billing land on #photo or #profile; the sections only exist once the session has loaded.
  const pageReady = !loading && !!user;
  useEffect(() => {
    if (!pageReady) return;
    const id = window.location.hash.slice(1);
    if (id) document.getElementById(id)?.scrollIntoView({ block: "start" });
  }, [pageReady]);

  if (loading || !user) return <div className="grid min-h-screen place-items-center"><Loader2 className="h-6 w-6 animate-spin text-primary" /></div>;


  const uploadImage = async (file: File, kind: "avatar" | "cover") => {
    if (!user) return;
    const setter = kind === "avatar" ? setUploading : setCoverUploading;
    setter(true);
    try {
      const ext = (file.name.split(".").pop() || "").toLowerCase();
      if (!IMAGE_EXT_ALLOW.has(ext) || (file.type && !IMAGE_MIME_ALLOW.has(file.type))) {
        throw new Error("Only JPEG, PNG, GIF, WebP, or HEIC images are allowed.");
      }
      if (file.size > 15 * 1024 * 1024) throw new Error("Image must be under 15 MB.");
      const safeExt = ext === "jpeg" ? "jpg" : ext;
      const path = kind === "avatar"
        ? `${user.id}/avatars/${Date.now()}.${safeExt}`
        : `${user.id}/covers/${Date.now()}.${safeExt}`;
      const { error: upErr } = await supabase.storage.from("creator-media").upload(path, file, { upsert: true, contentType: file.type });
      if (upErr) throw upErr;
      await validateUploadedMedia({ data: { path } });
      const { data: pub } = supabase.storage.from("creator-media").getPublicUrl(path);
      await updFn({ data: kind === "avatar" ? { avatar_url: pub.publicUrl } : { cover_url: pub.publicUrl } });
      toast.success(kind === "avatar" ? "Profile picture updated" : "Cover image updated");
      qc.invalidateQueries({ queryKey: ["my-profile"] });
      qc.invalidateQueries({ queryKey: [PREMIUM_BILLING_KEY] });
      qc.invalidateQueries({ queryKey: ["marketplace-listing"] });
    } catch (e: any) {
      toast.error(e?.message ?? "Upload failed");
    } finally {
      setter(false);
    }
  };


  const changePassword = async () => {
    if (pw.length < 8) return toast.error("Password must be at least 8 characters");
    if (pw !== pw2) return toast.error("Passwords don't match");
    const { error } = await supabase.auth.updateUser({ password: pw });
    if (error) toast.error(error.message);
    else { toast.success("Password updated"); setPw(""); setPw2(""); }
  };

  const onDisable = async () => {
    if (!confirm("Disable your account? You can re-enable by signing back in.")) return;
    try {
      await disableFn();
      await supabase.auth.signOut();
      qc.clear();
      toast("Account disabled");
      navigate({ to: "/" });
    } catch (e: any) {
      toast.error(e?.message ?? "Couldn't disable account");
    }
  };

  const onDelete = async () => {
    const c = prompt("Type DELETE to permanently remove your account and all data.");
    if (c !== "DELETE") return;
    try {
      await deleteFn();
      await supabase.auth.signOut();
      qc.clear();
      toast("Account deleted");
      navigate({ to: "/" });
    } catch (e: any) {
      toast.error(e?.message ?? "Couldn't delete account");
    }
  };

  const signOut = async () => { await supabase.auth.signOut(); qc.clear(); navigate({ to: "/" }); };

  return (
    <div className="mx-auto min-h-screen w-full max-w-[480px] bg-background pb-16">
      <header className="sticky top-0 z-30 flex items-center gap-3 bg-background/85 px-4 pt-5 pb-3 backdrop-blur-lg">
        <Link to="/account" aria-label="Back" className="grid h-10 w-10 place-items-center rounded-full bg-surface">
          <ArrowLeft className="h-4 w-4" />
        </Link>
        <h1 className="font-display text-xl font-bold">Settings</h1>
      </header>

      <div className="space-y-6 px-5 pt-2">
        {/* Cover image */}
        <section>
          <button
            onClick={() => coverRef.current?.click()}
            aria-label="Change cover image"
            className="relative block h-32 w-full overflow-hidden rounded-2xl bg-surface-elevated"
          >
            {(profile as any)?.cover_url ? (
              <img src={(profile as any).cover_url} alt="" className="h-full w-full object-cover" />
            ) : (
              <span className="grid h-full w-full place-items-center bg-gradient-primary/30 text-xs font-semibold text-muted-foreground">
                Tap to add a cover image
              </span>
            )}
            <span className="absolute bottom-2 right-2 inline-flex items-center gap-1 rounded-full bg-black/60 px-2.5 py-1 text-[11px] font-semibold text-white">
              {coverUploading ? <Loader2 className="h-3 w-3 animate-spin" /> : <Camera className="h-3 w-3" />}
              {coverUploading ? "Uploading" : "Cover"}
            </span>
          </button>
          <input
            ref={coverRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) uploadImage(f, "cover"); }}
          />
        </section>

        {/* Avatar */}
        <section id="photo" className="-mt-2 flex scroll-mt-20 items-center gap-4">
          <button
            onClick={() => fileRef.current?.click()}
            className="relative h-20 w-20 overflow-hidden rounded-2xl bg-surface-elevated"
            aria-label="Change profile picture"
          >
            {profile?.avatar_url ? (
              <img src={profile.avatar_url} alt="" className="h-full w-full object-cover" />
            ) : (
              <span className="grid h-full w-full place-items-center bg-gradient-primary text-2xl font-bold text-primary-foreground">
                {(profile?.display_name ?? "C").slice(0, 1).toUpperCase()}
              </span>
            )}
            <span className="absolute inset-x-0 bottom-0 grid place-items-center bg-black/50 py-1 text-white">
              {uploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Camera className="h-3.5 w-3.5" />}
            </span>
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) uploadImage(f, "avatar"); }}
          />
          <div>
            <p className="font-display text-lg font-bold">{profile?.display_name ?? "Creator"}</p>
            <p className="text-sm text-muted-foreground">@{profile?.handle}</p>
            {profile && !profile.avatar_url?.trim() && (
              <p className="mt-1 text-xs font-medium text-primary">
                No profile photo yet. Tap the tile to add one: your marketplace listing needs it.
              </p>
            )}
          </div>
        </section>

        {/* Profile + marketplace — single form, single save/update CTA */}
        <section id="profile" className="scroll-mt-20 space-y-3 rounded-2xl bg-surface p-5">
          <h2 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Profile</h2>
          <p className="text-[11px] text-muted-foreground">
            Your full profile — name, bio, niche, region and languages — is what brands see on the SokoSauti
            marketplace. Changes sync automatically once you’re premium.
          </p>
          {(() => {
            const gaps = profile ? listingGaps(profile) : [];
            if (gaps.length === 0) return null;
            return (
              <p
                role="note"
                className="rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-foreground"
              >
                Your marketplace listing still needs: {listingGapsText(gaps)}.
                {gaps.some((g) => g.anchor === "photo") && " Tap your photo above to add one."}{" "}
                SokoSauti only lists complete profiles, so nothing is sent there until then.
              </p>
            );
          })()}
          <Field label="Display name" value={displayName} onChange={setDisplayName} />
          {(() => {
            const isPiUser = isPiEmail(user?.email);
            const isBrandUser = !!(profile as Record<string, unknown> | undefined)?.is_brand;
            const last = (profile as any)?.handle_updated_at as string | null | undefined;
            let hint: string | undefined;
            let locked = false;
            if (isBrandUser) {
              hint = "Managed on SokoSauti.com — can't be changed here.";
              locked = true;
            } else if (isPiUser) {
              hint = "Linked to your Pi Network username — can't be changed here.";
              locked = true;
            } else if (last) {
              const diffMs = Date.now() - new Date(last).getTime();
              const THIRTY = 30 * 24 * 60 * 60 * 1000;
              if (diffMs < THIRTY) {
                const days = Math.ceil((THIRTY - diffMs) / (24 * 60 * 60 * 1000));
                hint = `Username can be changed once a month. Next change in ${days} day${days === 1 ? "" : "s"}.`;
                locked = true;
              } else {
                hint = "You can change your username once a month.";
              }
            } else {
              hint = "You can change your username once a month.";
            }
            return <Field label="Username" value={handle} onChange={setHandle} prefix="@" disabled={locked} hint={hint} />;
          })()}
          <div className="block">
            <label htmlFor="settings-bio" className="mb-1 block text-xs font-semibold text-muted-foreground">Bio</label>
            <textarea
              id="settings-bio"
              ref={bioRef}
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              rows={3}
              maxLength={500}
              className="block min-h-24 w-full resize-y rounded-2xl bg-surface-elevated px-4 py-3 text-base text-foreground caret-primary outline-none transition focus:ring-2 focus:ring-primary placeholder:text-muted-foreground sm:text-sm"
            />
            {bio.trim().length < BIO_MIN_CHARS && (
              <p className="mt-1 text-[11px] text-muted-foreground">
                {bio.trim().length}/{BIO_MIN_CHARS} characters minimum for the marketplace
              </p>
            )}
          </div>
          <Field label="Niche (e.g. Fashion, Tech, Food, Beauty)" value={niche} onChange={setNiche} />
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-muted-foreground">Location</span>
            <button
              type="button"
              onClick={async () => {
                if (!navigator.geolocation) {
                  toast.error("Location not supported on this device");
                  return;
                }
                const t = toast.loading("Detecting your location…");
                try {
                  const pos = await new Promise<GeolocationPosition>((resolve, reject) =>
                    navigator.geolocation.getCurrentPosition(resolve, reject, {
                      enableHighAccuracy: true,
                      timeout: 10000,
                      maximumAge: 60000,
                    })
                  );
                  const { latitude, longitude } = pos.coords;
                  const res = await fetch(
                    `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${latitude}&longitude=${longitude}&localityLanguage=en`
                  );
                  const j = await res.json();
                  const detectedCity = j.city || j.locality || j.principalSubdivision || "";
                  const detectedRegion = j.countryName || j.principalSubdivision || "";
                  if (detectedCity) setCity(detectedCity);
                  if (detectedRegion) setRegion(detectedRegion);
                  toast.success("Location detected", { id: t });
                } catch (err: any) {
                  const msg =
                    err?.code === 1
                      ? "Permission denied — allow location access to auto-detect"
                      : "Couldn't detect location. Enter manually.";
                  toast.error(msg, { id: t });
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-full bg-surface-elevated px-3 py-1.5 text-xs font-semibold text-primary hover:bg-surface-elevated/80"
            >
              <MapPin className="h-3.5 w-3.5" />
              Detect automatically
            </button>
          </div>
          <Field label="Region / Country (e.g. Kenya, Tanzania)" value={region} onChange={setRegion} />
          <Field label="City (e.g. Nairobi)" value={city} onChange={setCity} />
          <Field
            label="Languages — comma separated (e.g. English, Swahili)"
            value={languages}
            onChange={setLanguages}
          />
          <button
            onClick={() => saveProfile.mutate()}
            disabled={saveProfile.isPending}
            className="w-full rounded-full bg-primary py-3 text-sm font-bold text-primary-foreground disabled:opacity-60"
          >
            {saveProfile.isPending
              ? (hasSavedBefore ? "Updating…" : "Saving…")
              : (hasSavedBefore ? "Update profile" : "Save profile")}
          </button>
        </section>


        {/* Premium summary; plans and payments live on /billing */}
        <PaystackUpgradeCard />

        {/* Social handles */}
        <section className="space-y-3 rounded-2xl bg-surface p-5">
          <div className="flex items-center gap-2">
            <KiteShareIcon className="h-4 w-4 text-primary" />
            <h2 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
              Social handles (for marketplace listing)
            </h2>
          </div>
          <p className="text-[11px] text-muted-foreground">
            Optional. Self-reported for now — primary metric brands see is your SokoSauti follower count.
          </p>
          <SocialRow platform="Instagram" handle={igHandle} setHandle={setIgHandle} followers={igFollowers} setFollowers={setIgFollowers} />
          <SocialRow platform="TikTok" handle={ttHandle} setHandle={setTtHandle} followers={ttFollowers} setFollowers={setTtFollowers} />
          <SocialRow platform="X" handle={xHandle} setHandle={setXHandle} followers={xFollowers} setFollowers={setXFollowers} />
          <button
            onClick={() => saveSocials.mutate()}
            disabled={saveSocials.isPending}
            className="w-full rounded-full bg-primary py-3 text-sm font-bold text-primary-foreground disabled:opacity-60"
          >
            {saveSocials.isPending ? "Saving…" : "Save social handles"}
          </button>
        </section>

        {/* Notifications */}
        <section className="space-y-2">

          <h2 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-muted-foreground">
            <Bell className="h-3.5 w-3.5" /> Notifications
          </h2>
          <Toggle
            label="Likes"
            checked={(profile as any)?.notif_likes ?? true}
            onChange={(v) => prefMut.mutate({ notif_likes: v })}
          />
          <Toggle
            label="Comments"
            checked={(profile as any)?.notif_comments ?? true}
            onChange={(v) => prefMut.mutate({ notif_comments: v })}
          />
          <Toggle
            label="New followers"
            checked={(profile as any)?.notif_follows ?? true}
            onChange={(v) => prefMut.mutate({ notif_follows: v })}
          />
        </section>

        {/* Password */}
        <section className="space-y-3">
          <h2 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-muted-foreground">
            <Lock className="h-3.5 w-3.5" /> Password
          </h2>
          <input type="password" placeholder="New password" value={pw} onChange={(e) => setPw(e.target.value)}
            className="w-full rounded-2xl bg-surface px-4 py-3 text-base text-foreground caret-primary outline-none transition focus:ring-2 focus:ring-primary placeholder:text-muted-foreground sm:text-sm" />
          <input type="password" placeholder="Confirm new password" value={pw2} onChange={(e) => setPw2(e.target.value)}
            className="w-full rounded-2xl bg-surface px-4 py-3 text-base text-foreground caret-primary outline-none transition focus:ring-2 focus:ring-primary placeholder:text-muted-foreground sm:text-sm" />
          <button onClick={changePassword} className="w-full rounded-full bg-surface-elevated py-3 text-sm font-semibold">
            Update password
          </button>
        </section>

        {/* Danger zone */}
        <section className="space-y-2 rounded-2xl border border-destructive/40 bg-destructive/5 p-4">
          <h2 className="text-xs font-bold uppercase tracking-wider text-destructive">Account</h2>
          <button onClick={signOut} className="flex w-full items-center gap-3 rounded-xl bg-surface px-3 py-3 text-sm font-semibold">
            <LogOut className="h-4 w-4" /> Sign out
          </button>
          <button onClick={onDisable} className="flex w-full items-center gap-3 rounded-xl bg-surface px-3 py-3 text-sm font-semibold">
            <PauseCircle className="h-4 w-4" /> Disable account
          </button>
          <button onClick={onDelete} className="flex w-full items-center gap-3 rounded-xl bg-destructive/15 px-3 py-3 text-sm font-semibold text-destructive">
            <Trash2 className="h-4 w-4" /> Delete account
          </button>
        </section>
      </div>
    </div>
  );
}

function Field({
  label,
  value,
  onChange,
  prefix,
  disabled,
  hint,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  prefix?: string;
  disabled?: boolean;
  hint?: string;
}) {
  const reactId = useId();
  const id = `settings-field-${reactId.replace(/:/g, "")}`;
  const inputRef = useRef<HTMLInputElement>(null);
  const isLocked = !!disabled;

  return (
    <div className="block">
      <label htmlFor={id} className="mb-1 block text-xs font-semibold text-muted-foreground">
        {label}
      </label>
      <div
        role="presentation"
        onPointerDown={(event) => {
          if (event.target === inputRef.current || isLocked) return;
          inputRef.current?.focus();
        }}
        className={`flex min-h-12 items-center rounded-2xl px-4 transition focus-within:ring-2 focus-within:ring-primary ${
          isLocked ? "bg-surface-elevated/60 opacity-70" : "bg-surface-elevated"
        }`}
      >
        {prefix && <span className="text-sm text-muted-foreground">{prefix}</span>}
        <input
          ref={inputRef}
          id={id}
          type="text"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          readOnly={isLocked}
          autoComplete="off"
          autoCapitalize="words"
          className={`block min-h-12 min-w-0 flex-1 bg-transparent py-2 text-base text-foreground outline-none placeholder:text-muted-foreground sm:text-sm ${
            isLocked ? "cursor-not-allowed text-muted-foreground" : "cursor-text"
          }`}
        />
      </div>
      {hint && <p className="mt-1 text-[11px] text-muted-foreground">{hint}</p>}
    </div>
  );
}


function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <button
      type="button"
      onClick={() => onChange(!checked)}
      className="flex w-full items-center justify-between rounded-2xl bg-surface px-4 py-3 text-sm font-semibold"
    >
      <span>{label}</span>
      <span className={`relative h-6 w-10 rounded-full transition-colors ${checked ? "bg-primary" : "bg-muted"}`}>
        <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white transition-transform ${checked ? "translate-x-[18px]" : "translate-x-0.5"}`} />
      </span>
    </button>
  );
}

function SocialRow({
  platform,
  handle,
  setHandle,
  followers,
  setFollowers,
}: {
  platform: string;
  handle: string;
  setHandle: (v: string) => void;
  followers: string;
  setFollowers: (v: string) => void;
}) {
  const handleId = useId().replace(/:/g, "");
  const followersId = useId().replace(/:/g, "");
  const handleRef = useRef<HTMLInputElement>(null);
  const followersRef = useRef<HTMLInputElement>(null);

  return (
    <div className="space-y-1">
      <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{platform}</p>
      <div className="flex gap-2">
        <div
          role="presentation"
          onPointerDown={(event) => {
            if (event.target === handleRef.current) return;
            handleRef.current?.focus();
          }}
          className="flex min-h-11 flex-1 items-center rounded-2xl bg-surface-elevated px-3 transition focus-within:ring-2 focus-within:ring-primary"
        >
          <label htmlFor={`social-handle-${handleId}`} className="sr-only">{platform} handle</label>
          <span className="text-sm text-muted-foreground">@</span>
          <input
            ref={handleRef}
            id={`social-handle-${handleId}`}
            type="text"
            value={handle.replace(/^@/, "")}
            onChange={(e) => setHandle(e.target.value.replace(/^@/, ""))}
            placeholder="handle"
            autoComplete="off"
            autoCapitalize="none"
            className="block min-h-11 min-w-0 flex-1 cursor-text bg-transparent py-2 text-base text-foreground outline-none placeholder:text-muted-foreground sm:text-sm"
          />
        </div>
        <div
          role="presentation"
          onPointerDown={(event) => {
            if (event.target === followersRef.current) return;
            followersRef.current?.focus();
          }}
          className="min-h-11 w-28 rounded-2xl bg-surface-elevated transition focus-within:ring-2 focus-within:ring-primary"
        >
          <label htmlFor={`social-followers-${followersId}`} className="sr-only">{platform} followers</label>
          <input
            ref={followersRef}
            id={`social-followers-${followersId}`}
            type="text"
            value={followers}
            onChange={(e) => setFollowers(e.target.value.replace(/\D/g, ""))}
            placeholder="followers"
            inputMode="numeric"
            autoComplete="off"
            className="block min-h-11 w-full cursor-text bg-transparent px-3 py-2 text-base text-foreground outline-none placeholder:text-muted-foreground sm:text-sm"
          />
        </div>
      </div>
    </div>
  );
}

