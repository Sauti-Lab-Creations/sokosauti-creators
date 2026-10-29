// In-app reports: what can be reported, and why. Shared by the Report sheet, the server function
// (src/lib/reports.functions.ts) and the public child safety page. The lists match the CHECKs on
// public.content_reports (migration 0017).

export const REPORT_TARGETS = [
  "post",
  "comment",
  "profile",
  "message",
  "conversation",
  "story",
  "other",
] as const;
export type ReportTarget = (typeof REPORT_TARGETS)[number];

export const REPORT_REASONS = [
  {
    id: "child_safety",
    label: "Child sexual abuse or exploitation",
    hint: "Sexual content involving anyone under 18, grooming, or a child at risk",
  },
  {
    id: "sexual",
    label: "Nudity or sexual content",
    hint: "Adult content, sexual messages or requests",
  },
  {
    id: "harassment",
    label: "Harassment, bullying or hate",
    hint: "Threats, insults or attacks on a person or group",
  },
  {
    id: "violence",
    label: "Violence or dangerous acts",
    hint: "Violence, self-harm or illegal activity",
  },
  {
    id: "scam",
    label: "Scam, fraud or spam",
    hint: "Fake offers, payment requests or repeated spam",
  },
  { id: "impersonation", label: "Impersonation", hint: "Pretending to be someone else or a brand" },
  { id: "other", label: "Something else", hint: "Anything else that breaks our Terms" },
] as const;
export type ReportReason = (typeof REPORT_REASONS)[number]["id"];
export const REPORT_REASON_IDS = REPORT_REASONS.map((r) => r.id) as [
  ReportReason,
  ...ReportReason[],
];

export const REPORT_DETAILS_MAX = 1000;

/** What a report is about, in the Report sheet's title. */
export const REPORT_TARGET_LABEL: Record<ReportTarget, string> = {
  post: "post",
  comment: "comment",
  profile: "account",
  message: "message",
  conversation: "chat",
  story: "story",
  other: "safety concern",
};

export function reportReasonLabel(reason: string): string {
  return REPORT_REASONS.find((r) => r.id === reason)?.label ?? reason;
}

/** The public safety inbox, on the child safety page and in the Report sheet. */
/** How long a moderator's evidence link works (src/lib/reports.server.ts signs them). */
export const EVIDENCE_LINK_SECONDS = 15 * 60;

export const SAFETY_EMAIL = "support@sokosauti.com";
export const SAFETY_MAILTO = `mailto:${SAFETY_EMAIL}?subject=${encodeURIComponent("Child safety report")}`;

/** Where the published standards live (Google Play's "Safety standards URL"). */
export const CHILD_SAFETY_URL = "https://creators.sokosauti.com/child-safety";
