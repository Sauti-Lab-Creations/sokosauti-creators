import { useId, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Link } from "@tanstack/react-router";
import { ArrowLeft, BadgeCheck, Building2, ChevronRight, Loader2, Search, Smartphone } from "lucide-react";
import { FIELD_INPUT, FIELD_WELL } from "@/components/settings/SettingsPrimitives";
import {
  payoutGet,
  payoutProviders,
  payoutRemove,
  payoutResolve,
  payoutSave,
  payoutSendCode,
  type PayoutAccount,
  type PayoutCurrency,
  type PayoutType,
} from "@/lib/payout.functions";
import { payoutAccountStatusWord } from "@/lib/collab/view";
import { userFacingMessage } from "@/lib/userFacingError";

type Kind = "bank" | "mobile";
type Country = { currency: PayoutCurrency; label: string; flag: string; bankType: PayoutType; prefix: string; mobile: boolean; resolvable: boolean };

const COUNTRIES: Country[] = [
  { currency: "KES", label: "Kenya", flag: "🇰🇪", bankType: "kepss", prefix: "+254", mobile: true, resolvable: false },
  { currency: "NGN", label: "Nigeria", flag: "🇳🇬", bankType: "nuban", prefix: "+234", mobile: false, resolvable: true },
  { currency: "GHS", label: "Ghana", flag: "🇬🇭", bankType: "ghipss", prefix: "+233", mobile: true, resolvable: true },
  { currency: "ZAR", label: "South Africa", flag: "🇿🇦", bankType: "basa", prefix: "+27", mobile: false, resolvable: false },
];

export const PAYOUT_ACCOUNT_KEY = ["payout-account"] as const;

const last4 = (n: string) => n.slice(-4);

// Paystack expects local format for mobile money, e.g. 0712345678.
function normaliseMobile(currency: PayoutCurrency, input: string): string | null {
  let d = input.replace(/\D/g, "");
  const cc = currency === "KES" ? "254" : "233";
  if (d.startsWith(cc)) d = d.slice(cc.length);
  if (!d.startsWith("0")) d = `0${d}`;
  if (currency === "KES") return /^0(7|1)\d{8}$/.test(d) ? d : null;
  return /^0\d{9}$/.test(d) ? d : null;
}

function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("");
}

type Proof = { password?: string; code?: string };

/**
 * Changing or removing a saved account needs the creator's password, or a
 * code we email them (Google sign-in has no password). The server checks it.
 */
function ConfirmItsYou({ proof, onProof }: { proof: Proof; onProof: (p: Proof) => void }) {
  const sendFn = useServerFn(payoutSendCode);
  const [mode, setMode] = useState<"password" | "code">("password");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const ids = { password: useId(), code: useId() };
  const send = useMutation({
    mutationFn: () => sendFn(),
    onSuccess: (r) => { setSentTo(r.sent_to); setMode("code"); onProof({}); },
    onError: (e: unknown) => toast.error(userFacingMessage(e, "Couldn't send a code. Try again.")),
  });
  return (
    <div className="mt-3 rounded-2xl bg-surface-elevated p-3.5">
      <p className="text-[15px] font-semibold">Confirm it's you</p>
      <p className="mt-0.5 text-[13px] text-muted-foreground">
        To keep your earnings safe, changing where you're paid needs your password or a code from your email.
      </p>
      {mode === "password" ? (
        <>
          <label htmlFor={ids.password} className="mt-3 block text-[13px] font-semibold">Password</label>
          <div className={`mt-1 ${FIELD_WELL}`}>
            <input id={ids.password} type="password" autoComplete="current-password" value={proof.password ?? ""}
              onChange={(e) => onProof({ password: e.target.value })} className={FIELD_INPUT} />
          </div>
          <button type="button" onClick={() => send.mutate()} disabled={send.isPending}
            className="-ml-1 mt-1 inline-flex min-h-11 items-center px-1 text-[15px] font-semibold text-primary disabled:opacity-50">
            {send.isPending ? "Sending…" : "No password? Email me a code"}
          </button>
        </>
      ) : (
        <>
          <label htmlFor={ids.code} className="mt-3 block text-[13px] font-semibold">
            Code sent to {sentTo ?? "your email"}
          </label>
          <div className={`mt-1 ${FIELD_WELL}`}>
            <input id={ids.code} inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={proof.code ?? ""}
              onChange={(e) => onProof({ code: e.target.value.replace(/\D/g, "") })} className={FIELD_INPUT} />
          </div>
          <div className="mt-1 flex gap-3">
            <button type="button" onClick={() => send.mutate()} disabled={send.isPending}
              className="-ml-1 inline-flex min-h-11 items-center px-1 text-[15px] font-semibold text-primary disabled:opacity-50">Send a new code</button>
            <button type="button" onClick={() => { setMode("password"); onProof({}); }}
              className="inline-flex min-h-11 items-center px-1 text-[15px] font-semibold text-muted-foreground">Use password</button>
          </div>
        </>
      )}
      <p className="mt-1 text-[13px] text-muted-foreground">Payouts to a changed account start 24 hours after the change, and we'll email you about it.</p>
    </div>
  );
}

const hasProof = (p: Proof) => !!(p.password || (p.code && p.code.length === 6));

export function usePayoutAccount(enabled = true) {
  const getFn = useServerFn(payoutGet);
  return useQuery({ queryKey: PAYOUT_ACCOUNT_KEY, queryFn: () => getFn(), enabled, retry: 1 });
}

// Shared looks for the add flow. Presentational only.
const BTN = "flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl text-[15px] font-semibold active:scale-[0.98] disabled:opacity-50 motion-reduce:active:scale-100";
const BTN_MAIN = `${BTN} bg-primary font-bold text-primary-foreground`;
const BTN_SOFT = `${BTN} bg-surface-elevated text-foreground`;

/** `bare` drops the card chrome and heading, for use inside the Get paid sheet. */
export function PayoutAccountSection({ bare = false }: { bare?: boolean } = {}) {
  const qc = useQueryClient();
  const { data, isLoading, error } = usePayoutAccount();
  const removeFn = useServerFn(payoutRemove);
  const [flow, setFlow] = useState<Kind | null>(null);
  const [removing, setRemoving] = useState(false);
  const [removeProof, setRemoveProof] = useState<Proof>({});
  const account = data?.account ?? null;

  const remove = useMutation({
    mutationFn: () => removeFn({ data: removeProof }),
    onSuccess: () => {
      qc.setQueryData(PAYOUT_ACCOUNT_KEY, { account: null, receipt_email: data?.receipt_email ?? null });
      setRemoving(false);
      setRemoveProof({});
      toast.success("Payout account removed");
    },
    onError: (e: Error) =>
      toast.error(userFacingMessage(e, "Couldn't remove this payout account. Try again.")),
  });

  const addButtons: Array<{ key: string; label: string; Icon: typeof Smartphone; onClick?: () => void; disabled?: boolean; hint?: string }> = [];
  if (!account && !isLoading && !error) {
    addButtons.push({ key: "mobile", label: "M-Pesa or mobile money", Icon: Smartphone, onClick: () => setFlow("mobile"), hint: "Kenya, Ghana" });
    addButtons.push({ key: "bank", label: "Bank account", Icon: Building2, onClick: () => setFlow("bank"), hint: "Kenya, Nigeria, Ghana, South Africa" });
  }

  return (
    <div className={bare ? "" : "mt-5 rounded-2xl bg-surface p-3"}>
      {!bare && (
        <>
          <p className="text-sm font-semibold">Payout methods</p>
          <p className="mt-0.5 text-[13px] text-muted-foreground">Where brands' payments reach you.</p>
        </>
      )}

      {flow ? (
        <AddFlow
          kind={flow}
          replacing={!!account}
          onCancel={() => setFlow(null)}
          onSaved={(acc) => {
            qc.setQueryData(PAYOUT_ACCOUNT_KEY, { account: acc, receipt_email: data?.receipt_email ?? null });
            qc.invalidateQueries({ queryKey: ["collab"] });
            setFlow(null);
          }}
        />
      ) : isLoading ? (
        <Loader2 className="mx-auto my-4 h-5 w-5 animate-spin text-primary motion-reduce:animate-none" />
      ) : error ? (
        <p className="mt-2 text-[13px] text-destructive">
          {userFacingMessage(
            error,
            "We couldn't load your payout method. Reload the page to try again.",
          )}
        </p>
      ) : account ? (
        <>
          <SavedCard
            account={account}
            removing={remove.isPending}
            onChange={() => setFlow(account.type === "mobile_money" ? "mobile" : "bank")}
            onRemove={() => setRemoving(true)}
          />
          {removing && (
            <>
              <ConfirmItsYou proof={removeProof} onProof={setRemoveProof} />
              <p className="mt-2 text-[13px] text-muted-foreground">You won't be paid until you add a new account.</p>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <button type="button" onClick={() => { setRemoving(false); setRemoveProof({}); }} className={BTN_SOFT}>Keep it</button>
                <button type="button" onClick={() => remove.mutate()} disabled={!hasProof(removeProof) || remove.isPending}
                  className={`${BTN} bg-destructive text-destructive-foreground`}>
                  {remove.isPending ? <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" /> : "Remove account"}
                </button>
              </div>
            </>
          )}
        </>
      ) : null}
      {!flow && account && data?.receipt_email ? (
        <div className="mt-3">
          <p className="text-[13px] leading-[18px] text-muted-foreground">
            Payout receipts are emailed to <span className="font-semibold text-foreground">{data.receipt_email}</span> by Paystack.
          </p>
          <Link to="/settings" className="-ml-1 inline-flex min-h-11 items-center gap-0.5 rounded-xl px-1 text-[15px] font-semibold text-primary">
            Change email<ChevronRight className="h-4 w-4" aria-hidden />
          </Link>
        </div>
      ) : null}

      {!flow && addButtons.length > 0 && (
        <>
          <p className={`${bare && !account ? "mt-1" : "mt-4"} text-[13px] font-semibold text-muted-foreground`}>Add payout method</p>
          <div className="mt-2 grid grid-cols-2 gap-2">
            {addButtons.map(({ key, label, Icon, onClick, disabled, hint }) => (
              <button key={key} type="button" onClick={onClick} disabled={disabled} className="flex min-h-[88px] min-w-0 flex-col items-start gap-1 rounded-2xl bg-surface-elevated p-3.5 text-left text-[15px] font-semibold leading-5 ring-1 ring-inset ring-border/60 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-45 motion-reduce:active:scale-100">
                <Icon className="h-5 w-5 text-primary" /><span>{label}</span>{hint && <span className="text-[13px] font-medium leading-[18px] text-muted-foreground">{hint}</span>}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function SavedCard({ account, onChange, onRemove, removing }: { account: PayoutAccount; onChange: () => void; onRemove: () => void; removing: boolean }) {
  const Icon = account.type === "mobile_money" ? Smartphone : Building2;
  return (
    <div className="mt-2 rounded-2xl bg-surface-elevated p-3.5">
      <div className="flex items-center gap-3">
        <span className="grid h-10 w-10 place-items-center rounded-full bg-primary/15 text-primary"><Icon className="h-5 w-5" /></span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[15px] font-semibold">{account.bank_name ?? "Payout account"} · •••• {account.account_last4 ?? "----"}</p>
          <p className="truncate text-[13px] text-muted-foreground">{account.account_name} · {account.currency}</p>
        </div>
        {account.status && account.status !== "verified" && account.status !== "active" ? (
          <span className="inline-flex items-center gap-1 rounded-full bg-warning/15 px-2 py-0.5 text-[13px] font-bold text-warning">
            {payoutAccountStatusWord(account.status)}
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 rounded-full bg-success/15 px-2 py-0.5 text-[13px] font-bold text-success">
            <BadgeCheck className="h-3.5 w-3.5" aria-hidden />Verified
          </span>
        )}
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <button type="button" onClick={onChange} className="min-h-11 rounded-2xl bg-surface text-[15px] font-semibold">Change</button>
        <button type="button" onClick={onRemove} disabled={removing} className="min-h-11 rounded-2xl bg-surface text-[15px] font-semibold text-destructive disabled:opacity-50">
          {removing ? <Loader2 className="mx-auto h-4 w-4 animate-spin motion-reduce:animate-none" /> : "Remove"}
        </button>
      </div>
    </div>
  );
}

function AddFlow({ kind, replacing, onCancel, onSaved }: { kind: Kind; replacing: boolean; onCancel: () => void; onSaved: (a: PayoutAccount | null) => void }) {
  const providersFn = useServerFn(payoutProviders);
  const resolveFn = useServerFn(payoutResolve);
  const saveFn = useServerFn(payoutSave);
  const countries = kind === "mobile" ? COUNTRIES.filter((c) => c.mobile) : COUNTRIES;

  const [step, setStep] = useState(0);
  const [country, setCountry] = useState<Country | null>(null);
  const [provider, setProvider] = useState<{ name: string; code: string } | null>(null);
  const [search, setSearch] = useState("");
  const [number, setNumber] = useState("");
  const [name, setName] = useState("");
  const [resolvedName, setResolvedName] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [proof, setProof] = useState<Proof>({});

  const type: PayoutType | null = country ? (kind === "mobile" ? "mobile_money" : country.bankType) : null;

  const providers = useQuery({
    queryKey: ["payout-providers", country?.currency, type],
    queryFn: () => providersFn({ data: { currency: country!.currency, type: type! } }),
    enabled: !!country && !!type && step >= 1,
    staleTime: 10 * 60_000,
    retry: 1,
  });
  const filtered = useMemo(
    () => (providers.data?.providers ?? []).filter((p) => p.name.toLowerCase().includes(search.toLowerCase())),
    [providers.data, search],
  );

  const accountNumber = kind === "mobile" && country ? normaliseMobile(country.currency, number) : number.replace(/\D/g, "");

  const resolve = useMutation({
    mutationFn: () => resolveFn({ data: { currency: country!.currency, type: type!, bank_code: provider!.code, account_number: accountNumber! } }),
    onSuccess: (r) => {
      if (r.resolvable && r.account_name) {
        setResolvedName(r.account_name);
        setName(r.account_name);
      } else {
        setResolvedName(null);
        setErr("We couldn't find this account. Check the number and bank.");
      }
    },
    onError: (e: Error) => {
      setResolvedName(null);
      setErr(userFacingMessage(e, "We couldn't check this account. Try again."));
    },
  });

  const save = useMutation({
    mutationFn: () =>
      saveFn({ data: { currency: country!.currency, type: type!, bank_code: provider!.code, account_number: accountNumber!, account_name: name.trim(), confirmed: true, ...(replacing ? proof : {}) } }),
    onSuccess: (r) => {
      toast.success(kind === "mobile" ? "Mobile money verified ✓" : "Bank account verified ✓");
      onSaved(r.account);
    },
    onError: (e: Error) =>
      setErr(userFacingMessage(e, "We couldn't save this payout account. Try again.")),
  });

  const back = () => { setErr(null); if (step === 0) onCancel(); else setStep(step - 1); };
  const ids = { number: useId(), name: useId() };
  const useLookup = kind === "bank" && !!country?.resolvable;

  const goToNumberNext = () => {
    setErr(null);
    if (kind === "mobile") {
      if (!accountNumber) { setErr(country?.currency === "KES" ? "Use the format 07XXXXXXXX or 01XXXXXXXX." : "Enter a valid 10-digit phone number."); return; }
    } else if (!/^\d{6,20}$/.test(accountNumber ?? "") || (country?.currency === "NGN" && accountNumber!.length !== 10)) {
      setErr("That account number doesn't look right. Check it and try again."); return;
    }
    setResolvedName(null);
    setName("");
    setStep(3);
    if (useLookup) resolve.mutate();
  };

  return (
    <div className="mt-2">
      <button type="button" onClick={back} className="mb-1 -ml-1 inline-flex min-h-11 items-center gap-1 px-1 text-[15px] font-semibold text-muted-foreground">
        <ArrowLeft className="h-4 w-4" />{step === 0 ? "Cancel" : "Back"}
      </button>
      <p className="text-[13px] text-muted-foreground">
        {kind === "mobile" ? "Add mobile money" : "Add bank account"} · Step {step + 1} of 5
      </p>

      {step === 0 && (
        <div className="mt-2 grid gap-2">
          <p className="text-[15px] font-semibold">Choose your country</p>
          {countries.map((c) => (
            <button key={c.currency} type="button" onClick={() => { setCountry(c); setProvider(null); setSearch(""); setStep(1); }}
              className="flex min-h-12 items-center gap-3 rounded-2xl bg-surface-elevated px-4 text-left text-[15px] active:scale-[0.99] motion-reduce:active:scale-100">
              <span className="text-lg" aria-hidden>{c.flag}</span>
              <span className="flex-1">{c.label}</span>
              <span className="text-[13px] text-muted-foreground">{c.currency}</span>
            </button>
          ))}
        </div>
      )}

      {step === 1 && (
        <div className="mt-2">
          <p className="text-[15px] font-semibold">{kind === "mobile" ? "Choose your provider" : "Choose your bank"}</p>
          <div className={`mt-2 ${FIELD_WELL}`}>
            <Search className="h-4 w-4 text-muted-foreground" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search" aria-label={kind === "mobile" ? "Search providers" : "Search banks"} className={FIELD_INPUT} />
          </div>
          <div className="mt-2 max-h-64 space-y-1 overflow-y-auto">
            {providers.isLoading && <Loader2 className="mx-auto my-4 h-5 w-5 animate-spin text-primary motion-reduce:animate-none" />}
            {providers.error && (
              <p className="text-[13px] text-destructive">
                {userFacingMessage(
                  providers.error,
                  "We couldn't load the list of banks and providers. Try again in a moment.",
                )}
              </p>
            )}
            {!providers.isLoading && !providers.error && filtered.length === 0 && <p className="py-3 text-center text-[13px] text-muted-foreground">No matches</p>}
            {filtered.map((p) => (
              <button key={p.code} type="button" onClick={() => { setProvider(p); setNumber(""); setStep(2); }}
                className="flex min-h-12 w-full items-center gap-3 rounded-2xl px-2 text-left text-[15px] hover:bg-surface-elevated">
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-primary/15 text-[12px] font-bold text-primary">{initials(p.name)}</span>
                <span className="flex-1 truncate">{p.name}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {step === 2 && country && (
        <div className="mt-2">
          <label htmlFor={ids.number} className="block text-[15px] font-semibold">{kind === "mobile" ? `${provider?.name} phone number` : "Account number"}</label>
          <div className={`mt-2 ${FIELD_WELL}`}>
            {kind === "mobile" && <span className="text-base text-muted-foreground">{country.prefix}</span>}
            <input
              id={ids.number}
              value={number}
              onChange={(e) => { setNumber(e.target.value.replace(kind === "mobile" ? /[^\d+\s]/g : /\D/g, "")); setErr(null); }}
              inputMode="numeric"
              autoComplete="off"
              placeholder={kind === "mobile" ? (country.currency === "KES" ? "0712345678" : "0241234567") : "Digits only"}
              className={FIELD_INPUT}
            />
          </div>
          <Next onClick={goToNumberNext} disabled={!number.trim()} />
        </div>
      )}

      {step === 3 && (
        <div className="mt-2">
          {useLookup ? (
            resolve.isPending ? (
              <p className="flex items-center gap-2 py-3 text-[13px] text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" />Looking up this account…</p>
            ) : resolvedName ? (
              <>
                <p className="rounded-2xl bg-surface-elevated p-3.5 text-[15px]">This account belongs to <span className="font-semibold">{resolvedName}</span>. Is this you?</p>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <button type="button" onClick={() => setStep(2)} className={BTN_SOFT}>No, go back</button>
                  <button type="button" onClick={() => { setConfirmed(false); setStep(4); }} className={BTN_MAIN}>Yes, that's me</button>
                </div>
              </>
            ) : null
          ) : (
            <>
              <label htmlFor={ids.name} className="block text-[15px] font-semibold">{kind === "mobile" ? "Enter the name registered on this wallet." : "Enter the exact account holder name."}</label>
              <div className={`mt-2 ${FIELD_WELL}`}>
                <input id={ids.name} value={name} onChange={(e) => { setName(e.target.value); setErr(null); }} placeholder="Full name" autoComplete="name"
                  className={FIELD_INPUT} />
              </div>
              <Next onClick={() => { if (name.trim().length < 2) { setErr("Enter the exact name on the account."); return; } setConfirmed(false); setStep(4); }} disabled={!name.trim()} />
            </>
          )}
        </div>
      )}

      {step === 4 && country && provider && accountNumber && (
        <div className="mt-2">
          <p className="text-[15px] font-semibold">Review your details</p>
          <dl className="mt-2 space-y-1.5 rounded-2xl bg-surface-elevated p-3.5 text-[13px]">
            <Row k="Country" v={`${country.label} · ${country.currency}`} />
            <Row k={kind === "mobile" ? "Provider" : "Bank"} v={provider.name} />
            <Row k={kind === "mobile" ? "Phone" : "Account"} v={`•••• ${last4(accountNumber)}`} />
            <Row k="Name" v={name.trim()} />
          </dl>
          <label className="mt-3 flex min-h-11 items-center gap-3 text-[13px]">
            <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} className="h-5 w-5 shrink-0 accent-[var(--primary)]" style={{ appearance: "auto", WebkitAppearance: "checkbox" }} />
            I confirm these details are mine and correct.
          </label>
          {replacing && <ConfirmItsYou proof={proof} onProof={setProof} />}
          <button type="button" onClick={() => { setErr(null); save.mutate(); }} disabled={!confirmed || (replacing && !hasProof(proof)) || save.isPending}
            className={`mt-3 ${BTN_MAIN}`}>
            {save.isPending ? (<><Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" />Verifying…</>) : "Save payout account"}
          </button>
        </div>
      )}

      {err && <p className="mt-2 text-[13px] text-destructive">{err}</p>}
    </div>
  );
}

function Next({ onClick, disabled }: { onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} className={`mt-3 ${BTN_MAIN}`}>
      Continue
    </button>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-muted-foreground">{k}</dt>
      <dd className="truncate text-right font-semibold">{v}</dd>
    </div>
  );
}
