import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useLocation } from "@tanstack/react-router";
import { Copy, Check } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  WEB_ORIGIN,
  currentWebHandoff,
  displayUrl,
  linkOutPath,
  parseLinkOut,
  requestWebHandoff,
  sameSiteRewrite,
  subscribeWebHandoff,
  useAppMode,
} from "@/lib/appMode";
import { useAppHidesPurchases } from "@/hooks/useAppHidesPurchases";

/** Keeps same-site links inside the app tab (decision: `sameSiteRewrite`). */
function useSameSiteLinkGuard() {
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0) return;
      const el = event.target instanceof Element ? event.target : null;
      const anchor = el?.closest("a[href]") as HTMLAnchorElement | null;
      if (!anchor) return;
      const path = sameSiteRewrite({
        href: anchor.href,
        target: anchor.getAttribute("target"),
        here: location.href,
      });
      if (path === null) return;
      event.preventDefault();
      location.assign(path);
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);
}

function WebHandoffSheet() {
  const target = useSyncExternalStore(subscribeWebHandoff, currentWebHandoff, () => null);
  const [copied, setCopied] = useState(false);
  const { pathname, searchStr: search } = useLocation();
  const copyRef = useRef<HTMLButtonElement>(null);
  // Link-outs exist only while the app hides purchases (APP_PURCHASES "play_billing").
  const linksOut = useAppHidesPurchases();

  // A `?source=web` page loaded inside the app: the intent fell back in
  // place (no Chrome), so offer the link to copy, and drop `source=web`.
  // The sheet opens once the page has loaded: opening it marks the rest of
  // the page aria-hidden, which must not land on markup still hydrating.
  // While the app signs people up itself ("web_checkout"), the page simply
  // shows here: no sheet, only the parameter goes.
  useEffect(() => {
    const params = new URLSearchParams(search);
    if (params.get("source") !== "web") return;
    const linkOut = linksOut ? parseLinkOut(pathname, search) : null;
    if (linkOut) {
      const open = () => window.setTimeout(() => requestWebHandoff(linkOut), 300);
      if (document.readyState === "complete") open();
      else window.addEventListener("load", open, { once: true });
    }
    params.delete("source");
    const rest = params.toString();
    window.history.replaceState(
      window.history.state,
      "",
      `${pathname}${rest ? `?${rest}` : ""}${window.location.hash}`,
    );
  }, [pathname, search, linksOut]);

  useEffect(() => setCopied(false), [target]);

  const link = target ? `${WEB_ORIGIN}${linkOutPath(target)}` : "";

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      /* clipboard blocked: the field is selectable */
    }
  };

  return (
    <Dialog
      open={target !== null}
      onOpenChange={(open) => {
        if (!open) requestWebHandoff(null);
      }}
    >
      <DialogContent
        className="w-[calc(100%-2rem)] max-w-[420px] rounded-3xl"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          copyRef.current?.focus();
        }}
      >
        <DialogHeader className="text-left">
          <DialogTitle>Open this page in your browser</DialogTitle>
          <DialogDescription>
            Your browser didn't open on its own. Copy the link and open it in Chrome or another
            browser.
          </DialogDescription>
        </DialogHeader>
        <Input
          readOnly
          value={target ? displayUrl(target) : ""}
          onFocus={(event) => event.currentTarget.select()}
          aria-label="Link to copy"
          className="h-11 font-mono text-sm"
        />
        <DialogFooter className="gap-2 sm:gap-0">
          <Button
            type="button"
            variant="outline"
            className="h-11"
            onClick={() => requestWebHandoff(null)}
          >
            Close
          </Button>
          <Button ref={copyRef} type="button" className="h-11 gap-2" onClick={copy}>
            {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
            {copied ? "Copied" : "Copy link"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function AppModeChrome() {
  useSameSiteLinkGuard();
  return <WebHandoffSheet />;
}

/** App-mode plumbing at the root: nothing on the web and in the PWA. */
export function AppModeRoot() {
  return useAppMode() ? <AppModeChrome /> : null;
}
