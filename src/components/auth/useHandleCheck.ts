import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { availabilityMemo, freeHandles, HANDLE_MIN, normalizeHandle } from "@/lib/auth/handle";

/**
 * Where a username stands on sign-up step 1 (creators-social SPEC §4.4): `short` under 3 characters,
 * `empty` after Continue with nothing typed, `taken` with up to two free names to tap, `race` when it
 * was taken between step 1 and Create account, `error` when the check couldn't be made.
 */
export type HandleStatus =
  | "idle"
  | "short"
  | "empty"
  | "checking"
  | "available"
  | "taken"
  | "race"
  | "error";

/** How long typing settles before the availability check (as before the redesign). */
export const HANDLE_DEBOUNCE_MS = 400;

/**
 * The @username field's state, kept by the page so step 2 and Back keep it: the value cleaned on
 * every keystroke, a debounced `checkHandleAvailable`, the free names when it is taken, and a fresh
 * re-check before the account is created. Answers are remembered for 30 s (`availabilityMemo`), so a
 * tapped suggestion is available at once.
 */
export function useHandleCheck(
  check: (handle: string) => Promise<boolean>,
  /** Where the field starts (tests render step 2 with an available username). */
  initial: { handle: string; status: HandleStatus } = { handle: "", status: "idle" },
) {
  const checkRef = useRef(check);
  checkRef.current = check;
  const memo = useMemo(() => availabilityMemo((h) => checkRef.current(h)), []);
  const [handle, setValue] = useState(initial.handle);
  const [status, setStatus] = useState<HandleStatus>(initial.status);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  // Each new value or check gets a number; an answer for an older one is dropped.
  const seq = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => () => clearTimeout(timer.current), []);

  /** Asks about `h`; when taken, finds the free names before saying so (one announcement). */
  const run = useCallback(
    async (h: string, taken: "taken" | "race" = "taken", fresh = false) => {
      const id = ++seq.current;
      setStatus("checking");
      setSuggestions([]);
      try {
        const free = await memo.isFree(h, fresh);
        if (id !== seq.current) return;
        if (free) {
          setStatus("available");
          return;
        }
        const names = await freeHandles(h, (x) => memo.isFree(x));
        if (id !== seq.current) return;
        setSuggestions(names);
        setStatus(taken);
      } catch {
        if (id === seq.current) setStatus("error");
      }
    },
    [memo],
  );

  /** A keystroke: clean the value, then check it once typing settles. */
  const setHandle = useCallback(
    (raw: string) => {
      const h = normalizeHandle(raw);
      clearTimeout(timer.current);
      seq.current++;
      setValue(h);
      setSuggestions([]);
      if (!h) return setStatus("idle");
      if (h.length < HANDLE_MIN) return setStatus("short");
      setStatus("checking");
      timer.current = setTimeout(() => void run(h), HANDLE_DEBOUNCE_MS);
    },
    [run],
  );

  /** A free name was tapped: it was checked a moment ago, so it fills the field as available. */
  const pick = useCallback(
    (h: string) => {
      clearTimeout(timer.current);
      seq.current++;
      setValue(h);
      setSuggestions([]);
      if (memo.peek(h) === true) setStatus("available");
      else void run(h);
    },
    [memo, run],
  );

  /** "Check again" after a failed check, or Continue on one. */
  const recheck = useCallback(() => {
    clearTimeout(timer.current);
    if (handle.length >= HANDLE_MIN) void run(handle);
  }, [handle, run]);

  /** Continue with nothing typed. */
  const flagEmpty = useCallback(() => setStatus("empty"), []);

  /** Just before the account is created: ask again, never from memory. Throws when it can't ask. */
  const confirmFree = useCallback(() => memo.isFree(handle, true), [memo, handle]);

  /** The name went between step 1 and Create account: say so, with free names to tap. */
  const lost = useCallback(() => run(handle, "race"), [handle, run]);

  return { handle, status, suggestions, setHandle, pick, recheck, flagEmpty, confirmFree, lost };
}

export type HandleCheck = ReturnType<typeof useHandleCheck>;
