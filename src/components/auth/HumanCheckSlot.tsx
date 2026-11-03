import { Hand } from "lucide-react";
import { cn } from "@/lib/utils";
import { t } from "./copy";
import { Banner } from "./parts";
import { TurnstileWidget } from "./TurnstileWidget";
import type { HumanCheckFailure, HumanCheckHandle } from "./useHumanCheck";

/**
 * Where the human check draws its box: inside the form, between the banner and the one orange
 * button. Nothing at all while the check is off. While no tap is needed it takes no room (it cancels
 * the form's 18 px gap and is 0 px tall, never display:none, which the widget needs to measure);
 * when one is, "Tap the box to confirm you're human." comes with it, announced.
 */
export function HumanCheckSlot({
  human,
  ...rest
}: { human: HumanCheckHandle } & Record<`data-${string}`, string | undefined>) {
  if (!human.on) return null;
  const open = human.status === "interactive";
  return (
    <div
      className={cn("flex flex-col", open ? "gap-2" : "-mt-[18px] gap-0")}
      data-human-check=""
      data-open={open ? "" : undefined}
      {...rest}
    >
      {/* In the tree (empty) from the start, so the line is announced when it fills. */}
      <p role="status" className="m-0 text-[14px] font-semibold leading-[1.45] text-foreground">
        {open && (
          <span className="flex items-center gap-2">
            <Hand aria-hidden className="h-4 w-4 flex-none text-primary-cta" />
            {t("check.tap")}
          </span>
        )}
      </p>
      <TurnstileWidget key={human.widgetKey} {...human.widgetProps} className="w-full empty:h-0" />
    </div>
  );
}

/** The human check gave no token: what the banner above the button says. */
export function HumanCheckBanner({ failure }: { failure: HumanCheckFailure }) {
  switch (failure) {
    case "timeout":
      return <Banner title={t("check.slow.title")} body={t("check.slow.body")} />;
    case "blocked":
      return <Banner title={t("check.blocked.title")} body={t("check.blocked.body")} />;
    case "unsupported":
      return <Banner title={t("check.unsupported.title")} body={t("check.unsupported.body")} />;
    default:
      return <Banner title={t("check.failed.title")} body={t("check.failed.body")} />;
  }
}

/** Supabase Auth refused the request's human check (sign-in, sign-up or forgot). */
export function HumanRefusedBanner() {
  return <Banner title={t("err.human.title")} body={t("err.human.body")} />;
}
