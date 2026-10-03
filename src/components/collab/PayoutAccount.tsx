import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Link } from "@tanstack/react-router";
import { ArrowLeft, BadgeCheck, Building2, Loader2, Search, Smartphone, Wallet } from "lucide-react";
import {
  payoutGet,
  payoutProviders,
  payoutRemove,
  payoutResolve,
  payoutSave,
  type PayoutAccount,
  type PayoutCurrency,
  type PayoutType,
} from "@/lib/payout.functions";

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

export function usePayoutAccount(enabled = true) {
  const getFn = useServerFn(payoutGet);
  return useQuery({ queryKey: PAYOUT_ACCOUNT_KEY, queryFn: () => getFn(), enabled, retry: 1 });
}

export function PayoutAccountSection() {
  const qc = useQueryClient();
  const { data, isLoading, error } = usePayoutAccount();
  const removeFn = useServerFn(payoutRemove);
  const [flow, setFlow] = useState<Kind | null>(null);
  const account = data?.account ?? null;

  const remove = useMutation({
    mutationFn: () => removeFn(),
    onSuccess: () => {
      qc.setQueryData(PAYOUT_ACCOUNT_KEY, { account: null, receipt_email: data?.receipt_email ?? null });
      toast.success("Payout account removed");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const addButtons: Array<{ key: string; label: string; Icon: typeof Wallet; onClick?: () => void; disabled?: boolean; hint?: string }> = [];
  if (!account && !isLoading && !error) {
    addButtons.push({ key: "bank", label: "Bank account", Icon: Building2, onClick: () => setFlow("bank") });
    addButtons.push({ key: "mobile", label: "Mobile money", Icon: Smartphone, onClick: () => setFlow("mobile") });
  }
  addButtons.push({ key: "pi", label: "Pi wallet", Icon: Wallet, disabled: true, hint: "Coming soon" });

  return (
    <div className="mt-5 rounded-2xl bg-surface p-3">
      <p className="text-sm font-semibold">Payout methods</p>
      <p className="mt-0.5 text-[11px] text-muted-foreground">Where brands' payments reach you.</p>

      {flow ? (
        <AddFlow
          kind={flow}
          onCancel={() => setFlow(null)}
          onSaved={(acc) => {
            qc.setQueryData(PAYOUT_ACCOUNT_KEY, { account: acc, receipt_email: data?.receipt_email ?? null });
            qc.invalidateQueries({ queryKey: ["collab"] });
            setFlow(null);
          }}
        />
      ) : isLoading ? (
        <Loader2 className="mx-auto my-4 h-5 w-5 animate-spin text-primary" />
      ) : error ? (
        <p className="mt-2 text-xs text-destructive">{(error as Error).message}</p>
      ) : account ? (
        <SavedCard
          account={account}
          removing={remove.isPending}
          onChange={() => setFlow(account.type === "mobile_money" ? "mobile" : "bank")}
          onRemove={() => {
            if (confirm("Remove this payout account? You won't be paid until you add a new one.")) remove.mutate();
          }}
        />
      ) : null}
      {!flow && account && data?.receipt_email ? (
        <p className="mt-2 text-[11px] text-muted-foreground">
          Payout receipts are emailed to <span className="font-semibold text-foreground">{data.receipt_email}</span> by Paystack.{" "}
          <Link to="/settings" className="font-semibold text-primary underline-offset-2 hover:underline">Change email</Link>
        </p>
      ) : null}

      {!flow && addButtons.length > 0 && (
        <>
          <p className="mt-3 text-xs font-medium text-muted-foreground">Add payout method</p>
          <div className="mt-2 grid grid-cols-3 gap-2">
            {addButtons.map(({ key, label, Icon, onClick, disabled, hint }) => (
              <button key={key} type="button" onClick={onClick} disabled={disabled} className="flex min-w-0 flex-col items-center gap-1 rounded-xl bg-surface-elevated px-1 py-3 text-xs font-semibold active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-45">
                <Icon className="h-5 w-5 text-primary" /><span>{label}</span>{hint && <span className="text-[9px] font-medium text-muted-foreground">{hint}</span>}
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
    <div className="mt-2 rounded-xl bg-surface-elevated p-3">
      <div className="flex items-center gap-3">
        <span className="grid h-10 w-10 place-items-center rounded-full bg-primary/15 text-primary"><Icon className="h-5 w-5" /></span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">{account.bank_name ?? "Payout account"} · •••• {account.account_last4 ?? "----"}</p>
          <p className="truncate text-xs text-muted-foreground">{account.account_name} · {account.currency}</p>
        </div>
        <span className="inline-flex items-center gap-1 rounded-full bg-primary/15 px-2 py-0.5 text-[10px] font-bold text-primary">
          <BadgeCheck className="h-3 w-3" />{account.status && account.status !== "verified" && account.status !== "active" ? account.status : "Verified"}
        </span>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <button type="button" onClick={onChange} className="rounded-full bg-surface py-2 text-xs font-semibold">Change</button>
        <button type="button" onClick={onRemove} disabled={removing} className="rounded-full bg-surface py-2 text-xs font-semibold text-destructive disabled:opacity-50">
          {removing ? <Loader2 className="mx-auto h-4 w-4 animate-spin" /> : "Remove"}
        </button>
      </div>
    </div>
  );
}

function AddFlow({ kind, onCancel, onSaved }: { kind: Kind; onCancel: () => void; onSaved: (a: PayoutAccount | null) => void }) {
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
    onError: (e: Error) => { setResolvedName(null); setErr(e.message); },
  });

  const save = useMutation({
    mutationFn: () =>
      saveFn({ data: { currency: country!.currency, type: type!, bank_code: provider!.code, account_number: accountNumber!, account_name: name.trim(), confirmed: true } }),
    onSuccess: (r) => {
      toast.success(kind === "mobile" ? "Mobile money verified ✓" : "Bank account verified ✓");
      onSaved(r.account);
    },
    onError: (e: Error) => setErr(e.message),
  });

  const back = () => { setErr(null); if (step === 0) onCancel(); else setStep(step - 1); };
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
      <button type="button" onClick={back} className="mb-2 inline-flex items-center gap-1 text-xs text-muted-foreground">
        <ArrowLeft className="h-3.5 w-3.5" />{step === 0 ? "Cancel" : "Back"}
      </button>
      <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
        {kind === "mobile" ? "Add mobile money" : "Add bank account"} · step {step + 1} of 5
      </p>

      {step === 0 && (
        <div className="mt-2 grid gap-2">
          <p className="text-xs font-medium">Choose your country</p>
          {countries.map((c) => (
            <button key={c.currency} type="button" onClick={() => { setCountry(c); setProvider(null); setSearch(""); setStep(1); }}
              className="flex items-center gap-3 rounded-xl bg-surface-elevated px-3 py-2.5 text-left text-sm active:scale-[0.99]">
              <span className="text-lg" aria-hidden>{c.flag}</span>
              <span className="flex-1">{c.label}</span>
              <span className="text-xs text-muted-foreground">{c.currency}</span>
            </button>
          ))}
        </div>
      )}

      {step === 1 && (
        <div className="mt-2">
          <p className="text-xs font-medium">{kind === "mobile" ? "Choose your provider" : "Choose your bank"}</p>
          <div className="mt-2 flex items-center gap-2 rounded-xl bg-surface-elevated px-3">
            <Search className="h-4 w-4 text-muted-foreground" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search" className="w-full bg-transparent py-2 text-sm outline-none" />
          </div>
          <div className="mt-2 max-h-64 space-y-1 overflow-y-auto">
            {providers.isLoading && <Loader2 className="mx-auto my-4 h-5 w-5 animate-spin text-primary" />}
            {providers.error && <p className="text-xs text-destructive">{(providers.error as Error).message}</p>}
            {!providers.isLoading && !providers.error && filtered.length === 0 && <p className="py-3 text-center text-xs text-muted-foreground">No matches</p>}
            {filtered.map((p) => (
              <button key={p.code} type="button" onClick={() => { setProvider(p); setNumber(""); setStep(2); }}
                className="flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left text-sm hover:bg-surface-elevated">
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-primary/15 text-[10px] font-bold text-primary">{initials(p.name)}</span>
                <span className="flex-1 truncate">{p.name}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {step === 2 && country && (
        <div className="mt-2">
          <p className="text-xs font-medium">{kind === "mobile" ? `${provider?.name} phone number` : "Account number"}</p>
          <div className="mt-2 flex items-center gap-2 rounded-xl bg-surface-elevated px-3 focus-within:ring-2 focus-within:ring-primary">
            {kind === "mobile" && <span className="text-sm text-muted-foreground">{country.prefix}</span>}
            <input
              value={number}
              onChange={(e) => { setNumber(e.target.value.replace(kind === "mobile" ? /[^\d+\s]/g : /\D/g, "")); setErr(null); }}
              inputMode="numeric"
              autoComplete="off"
              placeholder={kind === "mobile" ? (country.currency === "KES" ? "0712345678" : "0241234567") : "Digits only"}
              className="w-full bg-transparent py-2 text-sm outline-none"
            />
          </div>
          <Next onClick={goToNumberNext} disabled={!number.trim()} />
        </div>
      )}

      {step === 3 && (
        <div className="mt-2">
          {useLookup ? (
            resolve.isPending ? (
              <p className="flex items-center gap-2 py-3 text-xs text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Looking up this account…</p>
            ) : resolvedName ? (
              <>
                <p className="rounded-xl bg-surface-elevated p-3 text-sm">This account belongs to <span className="font-semibold">{resolvedName}</span>. Is this you?</p>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <button type="button" onClick={() => setStep(2)} className="rounded-full bg-surface-elevated py-2 text-xs font-semibold">No, go back</button>
                  <button type="button" onClick={() => { setConfirmed(false); setStep(4); }} className="rounded-full bg-primary py-2 text-xs font-semibold text-primary-foreground">Yes, that's me</button>
                </div>
              </>
            ) : null
          ) : (
            <>
              <p className="text-xs font-medium">{kind === "mobile" ? "Enter the name registered on this wallet." : "Enter the exact account holder name."}</p>
              <input value={name} onChange={(e) => { setName(e.target.value); setErr(null); }} placeholder="Full name" autoComplete="name"
                className="mt-2 w-full rounded-xl bg-surface-elevated px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-primary" />
              <Next onClick={() => { if (name.trim().length < 2) { setErr("Enter the exact name on the account."); return; } setConfirmed(false); setStep(4); }} disabled={!name.trim()} />
            </>
          )}
        </div>
      )}

      {step === 4 && country && provider && accountNumber && (
        <div className="mt-2">
          <p className="text-xs font-medium">Review your details</p>
          <dl className="mt-2 space-y-1 rounded-xl bg-surface-elevated p-3 text-xs">
            <Row k="Country" v={`${country.label} · ${country.currency}`} />
            <Row k={kind === "mobile" ? "Provider" : "Bank"} v={provider.name} />
            <Row k={kind === "mobile" ? "Phone" : "Account"} v={`•••• ${last4(accountNumber)}`} />
            <Row k="Name" v={name.trim()} />
          </dl>
          <label className="mt-3 flex items-start gap-2 text-xs">
            <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} className="mt-0.5" />
            I confirm these details are mine and correct.
          </label>
          <button type="button" onClick={() => { setErr(null); save.mutate(); }} disabled={!confirmed || save.isPending}
            className="mt-3 flex w-full items-center justify-center gap-2 rounded-full bg-primary py-2.5 text-xs font-semibold text-primary-foreground disabled:opacity-50">
            {save.isPending ? (<><Loader2 className="h-4 w-4 animate-spin" />Verifying…</>) : "Save payout account"}
          </button>
        </div>
      )}

      {err && <p className="mt-2 text-[11px] text-destructive">{err}</p>}
    </div>
  );
}

function Next({ onClick, disabled }: { onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} className="mt-3 w-full rounded-full bg-primary py-2 text-xs font-semibold text-primary-foreground disabled:opacity-50">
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
