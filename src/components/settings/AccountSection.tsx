import { useState } from "react";
import { LogOut, PauseCircle, ShieldCheck, Trash2 } from "lucide-react";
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
import { cn } from "@/lib/utils";
import { FIELD_INPUT, FIELD_WELL, SectionCard } from "./SettingsPrimitives";

const DELETE_WORD = "DELETE";

/** Dialog content: no zoom or fade when the system asks for reduced motion. */
const DIALOG_CONTENT =
  "max-w-[calc(100%-2rem)] rounded-3xl sm:max-w-md motion-reduce:data-[state=open]:animate-none motion-reduce:data-[state=closed]:animate-none";

type Dialog = "disable" | "delete" | null;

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

  const close = () => {
    setDialog(null);
    setTyped("");
  };

  // A request in flight keeps its dialog open, so the outcome is always visible.
  const requestClose = (open: boolean) => {
    if (!open && !busy) close();
  };

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    try {
      await action();
      close();
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <SectionCard
        id="account"
        icon={ShieldCheck}
        title="Account"
        description="Sessions and access to your account."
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
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Keep my account</AlertDialogCancel>
            <AlertDialogAction
              disabled={busy}
              onClick={(e) => {
                e.preventDefault();
                void run(onDisable);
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
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Keep my account</AlertDialogCancel>
            <AlertDialogAction
              disabled={typed !== DELETE_WORD || busy}
              onClick={(e) => {
                e.preventDefault();
                void run(onDelete);
              }}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {busy ? "Deleting…" : "Delete account"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
