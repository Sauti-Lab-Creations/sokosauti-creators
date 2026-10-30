import type { ReactNode } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import { ICON_BTN } from "./ui";

/**
 * The bottom sheet every Collabs panel opens in. Radix gives it the focus trap,
 * Escape, scroll lock, focus return and its accessible name.
 */
export function CollabSheet({
  open,
  onOpenChange,
  title,
  description,
  leading,
  headerExtra,
  footer,
  children,
  onEscapeKeyDown,
  onOpenAutoFocus,
  contentClassName = "bg-background",
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  /** A logo or icon left of the title. */
  leading?: ReactNode;
  /** Rows under the title, inside the fixed header. */
  headerExtra?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
  onEscapeKeyDown?: (event: KeyboardEvent) => void;
  onOpenAutoFocus?: (event: Event) => void;
  /** The sheet's surface. The create flow's sheets sit on `bg-popover`, the nav bar's colour. */
  contentClassName?: string;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[90] bg-black/70 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0 motion-reduce:animate-none" />
        <Dialog.Content
          onEscapeKeyDown={onEscapeKeyDown}
          onOpenAutoFocus={onOpenAutoFocus}
          {...(description ? {} : { "aria-describedby": undefined })}
          className={cn(
            "fixed inset-x-0 bottom-0 z-[100] mx-auto flex max-h-[92dvh] w-full max-w-[480px] flex-col rounded-t-[28px] shadow-2xl ring-1 ring-border duration-300 ease-out focus:outline-none data-[state=closed]:animate-out data-[state=closed]:slide-out-to-bottom-8 data-[state=open]:animate-in data-[state=open]:slide-in-from-bottom-8 motion-reduce:animate-none",
            contentClassName,
          )}
        >
          <div className="shrink-0 px-5 pb-3 pt-5">
            <div className={cn("flex gap-3", leading ? "items-center" : "items-start")}>
              {leading}
              <div className={cn("min-w-0 flex-1", !leading && "pt-1")}>
                <Dialog.Title className="font-display text-[20px] font-bold leading-[26px] tracking-tight">
                  {title}
                </Dialog.Title>
                {description ? (
                  <Dialog.Description
                    className={cn(
                      "mt-0.5 text-muted-foreground",
                      leading ? "line-clamp-2 text-[15px] leading-5" : "text-[13px] leading-[18px]",
                    )}
                  >
                    {description}
                  </Dialog.Description>
                ) : null}
              </div>
              <Dialog.Close className={cn(ICON_BTN, "self-start")} aria-label="Close">
                <X className="h-[18px] w-[18px]" aria-hidden />
              </Dialog.Close>
            </div>
            {headerExtra}
          </div>
          <div
            className={cn(
              "flex-1 overflow-y-auto overscroll-contain px-5",
              footer ? "pb-4" : "pb-[max(1.5rem,env(safe-area-inset-bottom))]",
            )}
          >
            {children}
          </div>
          {footer ? (
            <div className="shrink-0 border-t border-border/60 px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-3">
              {footer}
            </div>
          ) : null}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** A labelled group inside a sheet: "MONEY", "DATES", … */
export function SheetSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-t border-border/60 py-4 first:border-t-0 first:pt-1">
      <h3 className="mb-2 text-[12px] font-bold uppercase tracking-[0.12em] text-muted-foreground">
        {title}
      </h3>
      {children}
    </section>
  );
}

/** One label / value row, at least 48px tall. */
export function SheetRow({
  label,
  value,
  mono,
  action,
}: {
  label: string;
  value: ReactNode;
  mono?: boolean;
  action?: ReactNode;
}) {
  return (
    <div className="flex min-h-12 items-center justify-between gap-3 py-1">
      <dt className="min-w-0 text-[15px] text-muted-foreground">{label}</dt>
      <dd
        className={cn(
          "flex min-w-0 items-center gap-2 text-right text-[15px] font-semibold tabular-nums",
          mono && "font-mono text-[13px]",
        )}
      >
        <span className="min-w-0 [overflow-wrap:anywhere]">{value}</span>
        {action}
      </dd>
    </div>
  );
}
