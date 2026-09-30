export type AvailabilityStatus = "available" | "busy" | "unavailable";

export const AVAILABILITY_OPTIONS: Array<{ value: AvailabilityStatus; label: string; dot: string; text: string }> = [
  { value: "available", label: "Available for bookings", dot: "bg-success", text: "text-success" },
  { value: "busy", label: "Limited availability", dot: "bg-warning", text: "text-warning" },
  { value: "unavailable", label: "Unavailable", dot: "bg-destructive", text: "text-destructive" },
];

export function AvailabilityBadge({ status }: { status: AvailabilityStatus | null | undefined }) {
  const opt = AVAILABILITY_OPTIONS.find((o) => o.value === status) ?? AVAILABILITY_OPTIONS[0];
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border border-current/30 bg-surface px-3 py-1 text-xs font-semibold ${opt.text}`}>
      <span className={`h-2 w-2 rounded-full ${opt.dot}`} aria-hidden />
      {opt.label}
    </span>
  );
}
