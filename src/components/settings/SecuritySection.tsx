import { useState, type KeyboardEvent } from "react";
import { Check, ChevronDown, Eye, EyeOff, Lock } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import {
  PASSWORD_MIN_LENGTH,
  passwordChecks,
  passwordStrength,
} from "@/lib/settings/settings-rules";
import { cn } from "@/lib/utils";
import { passwordChangeError } from "./passwordChangeError";
import { SectionCard, TextField } from "./SettingsPrimitives";

const STRENGTH_STYLE = {
  1: { label: "Weak", bars: 1, tone: "bg-destructive" },
  2: { label: "Fair", bars: 2, tone: "bg-warning" },
  3: { label: "Strong", bars: 3, tone: "bg-success" },
} as const;

export function SecuritySection() {
  // Closed by default: most creators open Settings to edit their profile, not their password.
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [visible, setVisible] = useState(false);
  const [saving, setSaving] = useState(false);

  const checks = passwordChecks(password, confirm);
  const strength = passwordStrength(password);
  const strengthInfo =
    strength === 0
      ? null
      : password.length < PASSWORD_MIN_LENGTH
        ? { ...STRENGTH_STYLE[1], label: "Too short" }
        : STRENGTH_STYLE[strength];
  const mismatch = confirm.length > 0 && !checks.matches;
  // One polite live region, mounted at all times, carries what the visible strength and match lines say.
  const announcement = [
    strengthInfo ? `Password strength: ${strengthInfo.label}.` : "",
    checks.matches ? "Passwords match." : "",
  ]
    .filter(Boolean)
    .join(" ");

  const submit = async () => {
    if (!checks.longEnough)
      return toast.error(`Password must be at least ${PASSWORD_MIN_LENGTH} characters`);
    if (!checks.matches) return toast.error("Passwords don't match");
    setSaving(true);
    const { error } = await supabase.auth.updateUser({ password });
    setSaving(false);
    if (error) toast.error(passwordChangeError(error));
    else {
      toast.success("Password updated");
      setPassword("");
      setConfirm("");
    }
  };

  // Enter in a password field updates the password. It must not reach the page form,
  // which would save the profile instead.
  const onFieldKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "Enter" || !(e.target instanceof HTMLInputElement)) return;
    e.preventDefault();
    if (checks.ready && !saving) void submit();
  };

  const reveal = (
    <button
      type="button"
      onClick={() => setVisible((v) => !v)}
      aria-label="Show passwords"
      aria-pressed={visible}
      className="grid h-11 w-11 place-items-center rounded-full text-muted-foreground transition hover:bg-black/20 hover:text-foreground"
    >
      {visible ? (
        <EyeOff className="h-4 w-4" aria-hidden />
      ) : (
        <Eye className="h-4 w-4" aria-hidden />
      )}
    </button>
  );

  return (
    <SectionCard
      id="security"
      icon={Lock}
      title="Security"
      description="Use a password you don't use anywhere else."
    >
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? "security-password" : undefined}
        onClick={() => setOpen((o) => !o)}
        className="flex min-h-14 w-full items-center gap-3 rounded-2xl bg-surface-elevated px-4 text-left transition hover:brightness-110 active:scale-[0.99] motion-reduce:active:scale-100"
      >
        <span className="flex-1 text-sm font-semibold">Change password</span>
        <ChevronDown
          className={cn(
            "h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-200 motion-reduce:transition-none",
            open && "rotate-180",
          )}
          aria-hidden
        />
      </button>

      {open && (
        <div id="security-password" onKeyDown={onFieldKeyDown} className="space-y-5">
          <div className="space-y-3">
            <TextField
              id="settings-new-password"
              label="New password"
              type={visible ? "text" : "password"}
              value={password}
              onChange={setPassword}
              autoComplete="new-password"
              trailing={reveal}
            />
            {strengthInfo && (
              <div className="flex items-center gap-3" aria-hidden>
                <div className="flex flex-1 gap-1.5">
                  {[1, 2, 3].map((n) => (
                    <span
                      key={n}
                      className={cn(
                        "h-1.5 flex-1 rounded-full transition-colors duration-300 motion-reduce:transition-none",
                        n <= strengthInfo.bars ? strengthInfo.tone : "bg-surface-elevated",
                      )}
                    />
                  ))}
                </div>
                <span className="w-16 text-right text-xs font-semibold text-muted-foreground">
                  {strengthInfo.label}
                </span>
              </div>
            )}
          </div>

          <div className="space-y-3">
            <TextField
              id="settings-confirm-password"
              label="Confirm new password"
              type={visible ? "text" : "password"}
              value={confirm}
              onChange={setConfirm}
              autoComplete="new-password"
              hint={mismatch ? "Doesn't match yet" : undefined}
            />
            {checks.matches && (
              <p className="flex items-center gap-1.5 text-xs font-semibold text-success">
                <Check className="h-3.5 w-3.5" aria-hidden />
                Passwords match
              </p>
            )}
          </div>

          <p aria-live="polite" className="sr-only">
            {announcement}
          </p>

          <button
            type="button"
            onClick={() => void submit()}
            disabled={!checks.ready || saving}
            aria-describedby={!checks.ready && !saving ? "password-reason" : undefined}
            className={cn(
              "w-full rounded-2xl py-3.5 text-sm font-bold transition duration-200 active:scale-[0.99] motion-reduce:active:scale-100",
              checks.ready
                ? "bg-primary text-primary-foreground shadow-glow"
                : "bg-surface-elevated text-muted-foreground",
              "disabled:cursor-not-allowed",
            )}
          >
            {saving ? "Updating…" : "Update password"}
          </button>
          {!checks.ready && !saving && (
            <p id="password-reason" className="-mt-2 text-xs text-muted-foreground">
              {checks.longEnough
                ? "Confirm the same password to continue."
                : `Use at least ${PASSWORD_MIN_LENGTH} characters.`}
            </p>
          )}
        </div>
      )}
    </SectionCard>
  );
}
