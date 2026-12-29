// A Premium creator's availability for bookings (`profiles.availability_status`).
//
// Owner, 2 Nov 2026: "Available for booking should only be available to the creators profile on
// the creator directory and not in the SokoSauti creators app". So this app never DISPLAYS anyone's
// availability: no pill on a profile (yours or anyone else's), card, search row, chat or story.
// It is only a setting, in Collabs ("Your booking page"), and its words say where it shows: on the
// creator's profile in SokoSauti's Creator Directory, which reads it from the listing push
// (src/lib/directory.server.ts sends `availability_status`). tests/collab/availabilityNotShown.test.ts
// keeps every other file in src/ free of availability wording.

export type AvailabilityStatus = "available" | "busy" | "unavailable";

export interface AvailabilityOption {
  value: AvailabilityStatus;
  /** The setting's segment label in Collabs. */
  label: string;
  /** The word SokoSauti's Creator Directory shows brands (its booking.availability.* keys). */
  directoryWord: string;
  dot: string;
}

export const AVAILABILITY_OPTIONS: readonly AvailabilityOption[] = [
  { value: "available", label: "Available", directoryWord: "Available", dot: "bg-success" },
  { value: "busy", label: "Busy", directoryWord: "Busy", dot: "bg-warning" },
  {
    value: "unavailable",
    label: "Unavailable",
    directoryWord: "Not taking work",
    dot: "bg-destructive",
  },
];

const en = {
  /** Under the setting: where the choice shows, and that it shows nowhere in this app. */
  caption:
    "Brands see “{word}” on your SokoSauti Creator Directory profile. It isn't shown in this app.",
  saved: "Saved. Your Creator Directory profile shows “{word}”.",
  savedLater: "Saved. Your Creator Directory profile on SokoSauti will update shortly.",
} as const;

export type AvailabilityCopyKey = keyof typeof en;

/** Swahili drafts for the translator pass. Not shown yet: `availabilityText` reads `en`. */
const sw: Record<AvailabilityCopyKey, string> = {
  caption:
    "Chapa zinaona “{word}” kwenye wasifu wako wa Saraka ya Watayarishi ya SokoSauti. Haionyeshwi kwenye programu hii.",
  saved: "Imehifadhiwa. Wasifu wako wa Saraka ya Watayarishi unaonyesha “{word}”.",
  savedLater:
    "Imehifadhiwa. Wasifu wako wa Saraka ya Watayarishi kwenye SokoSauti utasasishwa hivi punde.",
};

export const availabilityCopy = { en, sw } as const;

export function availabilityOption(value: AvailabilityStatus | null | undefined) {
  return AVAILABILITY_OPTIONS.find((o) => o.value === value) ?? null;
}

/** The English line for `key`, with `{word}` set to the directory's word for `value`. */
export function availabilityText(
  key: AvailabilityCopyKey,
  value: AvailabilityStatus | null | undefined,
): string {
  const word = availabilityOption(value)?.directoryWord ?? "";
  return en[key].replace("{word}", word);
}
