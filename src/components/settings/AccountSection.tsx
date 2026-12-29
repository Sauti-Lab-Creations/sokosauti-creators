import { useState } from "react";
import { Link } from "@tanstack/react-router";
import {
  ChevronRight,
  LifeBuoy,
  LogOut,
  PauseCircle,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { ReportSheet } from "@/components/report/ReportSheet";
import { userFacingMessage } from "@/lib/userFacingError";
import { cn } from "@/lib/utils";
import { FIELD_INPUT, FIELD_WELL, SectionCard } from "./SettingsPrimitives";

const DELETE_WORD = "DELETE";

/** Dialog content: no zoom or fade when the system asks for reduced motion. */
const DIALOG_CONTENT =
  "max-w-[calc(100%-2rem)] rounded-3xl sm:max-w-md motion-reduce:data-[state=open]:animate-none motion-reduce:data-[state=closed]:animate-none";

type Dialog = "disable" | "delete" | null;

/**
 * Runs a dialog's action: null when it succeeded, else the message to show. A refusal or
 * failure of ours carries the true state in its message (for example, the subscription was
 * cancelled but the account was not deleted), so our sentence is kept as given; anything else
 * (a dropped connection, a technical error) shows the dialog's fallback (C37).
 */
export async function settleAction(
  action: () => Promise<void>,
  fallback: string,
): Promise<string | null> {
  try {
    await action();
    return null;
  } catch (e: unknown) {
    return userFacingMessage(e, fallback);
  }
}

/** A refusal or failure, shown in the open dialog until the next try or until it is closed. */
export function DialogError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p
      role="alert"
      className="rounded-2xl bg-destructive/10 px-3.5 py-2.5 text-sm leading-relaxed text-foreground ring-1 ring-inset ring-destructive/40"
    >
      {message}
    </p>
  );
}

export function AccountSection({
  onSignOut,
  onDisable,
  onDelete,
}: {
  onSignOut: () => Promise<void>;
  onDisable: () => Promise<void>;
  onDelete: () => Promise<void>;
}) {
  const [dialog, setDialog] = useState<Dialog>(null);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reportOpen, setReportOpen] = useState(false);

  const close = () => {
    setDialog(null);
    setTyped("");
    setError(null);
  };

  // A request in flight keeps its dialog open, so the outcome is always visible.
  const requestClose = (open: boolean) => {
    if (!open && !busy) close();
  };

  // Success closes the dialog; a refusal or failure keeps it open with the message in it.
  const run = async (action: () => Promise<void>, fallback: string) => {
    setBusy(true);
    setError(null);
    const failure = await settleAction(action, fallback);
    setBusy(false);
    if (failure) setError(failure);
    else close();
  };

  return (
    <>
      <SectionCard
        id="account"
        icon={ShieldCheck}
        title="Account"
        description="Sessions, safety and access to your account."
      >
        <button
          type="button"
          onClick={() => void onSignOut()}
          className="flex min-h-14 w-full items-center gap-3 rounded-2xl bg-surface-elevated px-4 text-left transition hover:brightness-110 active:scale-[0.99] motion-reduce:active:scale-100"
        >
          <LogOut className="h-4 w-4 shrink-0 text-foreground/80" aria-hidden />
          <span className="flex-1">
            <span className="block text-sm font-semibold">Sign out</span>
            <span className="block text-xs text-muted-foreground">
              End your session on this device
            </span>
          </span>
        </button>

        <button
          type="button"
          onClick={() => setReportOpen(true)}
          className="flex min-h-14 w-full items-center gap-3 rounded-2xl bg-surface-elevated px-4 text-left transition hover:brightness-110 active:scale-[0.99] motion-reduce:active:scale-100"
        >
          <ShieldAlert className="h-4 w-4 shrink-0 text-foreground/80" aria-hidden />
          <span className="flex-1">
            <span className="block text-sm font-semibold">Report a safety concern</span>
            <span className="block text-xs text-pretty text-muted-foreground">
              Tell our safety team about abuse, exploitation or a child at risk.
            </span>
          </span>
        </button>

        <Link
          to="/child-safety"
          className="flex min-h-14 w-full items-center gap-3 rounded-2xl bg-surface-elevated px-4 text-left transition hover:brightness-110 active:scale-[0.99] motion-reduce:active:scale-100"
        >
          <LifeBuoy className="h-4 w-4 shrink-0 text-foreground/80" aria-hidden />
          <span className="flex-1">
            <span className="block text-sm font-semibold">Child safety standards</span>
            <span className="block text-xs text-pretty text-muted-foreground">
              How we keep children safe, and how to report
            </span>
          </span>
          <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
        </Link>

        <button
          type="button"
          onClick={() => setDialog("disable")}
          className="flex min-h-14 w-full items-center gap-3 rounded-2xl bg-surface-elevated px-4 text-left transition hover:brightness-110 active:scale-[0.99] motion-reduce:active:scale-100"
        >
          <PauseCircle className="h-4 w-4 shrink-0 text-foreground/80" aria-hidden />
          <span className="flex-1">
            <span className="block text-sm font-semibold">Disable account</span>
            <span className="block text-xs text-pretty text-muted-foreground">
              Hide your profile. Sign back in to restore it.
            </span>
          </span>
        </button>

        <div className="space-y-3 rounded-2xl bg-destructive/[0.06] p-4 ring-1 ring-inset ring-destructive/25">
          <p className="text-xs font-bold uppercase tracking-wider text-destructive">Danger zone</p>
          <button
            type="button"
            onClick={() => setDialog("delete")}
            className="flex min-h-12 w-full items-center gap-3 rounded-xl bg-destructive/15 px-3.5 text-left transition hover:bg-destructive/25"
          >
            <Trash2 className="h-4 w-4 shrink-0 text-destructive" aria-hidden />
            <span className="flex-1">
              <span className="block text-sm font-semibold">Delete account</span>
              <span className="block text-xs text-pretty text-muted-foreground">
                Permanently remove your profile and data.
              </span>
            </span>
          </button>
        </div>
      </SectionCard>

      <AlertDialog open={dialog === "disable"} onOpenChange={requestClose}>
        <AlertDialogContent className={DIALOG_CONTENT}>
          <AlertDialogHeader>
            <AlertDialogTitle>Disable your account?</AlertDialogTitle>
            <AlertDialogDescription>
              Your profile will be hidden. You can restore it at any time by signing back in.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <DialogError message={error} />
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Keep my account</AlertDialogCancel>
            <AlertDialogAction
              disabled={busy}
              onClick={(e) => {
                e.preventDefault();
                void run(onDisable, "Couldn't disable account");
              }}
            >
              {busy ? "Disabling…" : "Disable account"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={dialog === "delete"} onOpenChange={requestClose}>
        <AlertDialogContent className={DIALOG_CONTENT}>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete your account?</AlertDialogTitle>
            <AlertDialogDescription>
              This permanently removes your profile, posts and creator data. It can't be undone.
              Type <span className="font-semibold text-foreground">{DELETE_WORD}</span> to confirm.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className={cn(FIELD_WELL, "my-1")}>
            <input
              aria-label={`Type ${DELETE_WORD} to confirm`}
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              autoComplete="off"
              autoCapitalize="characters"
              placeholder={DELETE_WORD}
              className={cn(FIELD_INPUT, "font-semibold tracking-wider")}
            />
          </div>
          <DialogError message={error} />
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Keep my account</AlertDialogCancel>
            <AlertDialogAction
              disabled={typed !== DELETE_WORD || busy}
              onClick={(e) => {
                e.preventDefault();
                void run(onDelete, "Couldn't delete account");
              }}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {busy ? "Deleting…" : "Delete account"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {reportOpen && (
        <ReportSheet
          subjects={[{ type: "other", id: null }]}
          onClose={() => setReportOpen(false)}
        />
      )}
    </>
  );
}
