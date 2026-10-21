import { PayoutAccountSection } from "./PayoutAccount";
import { CollabSheet } from "./CollabSheet";
import { HowPayoutsBody } from "./HowPayoutsSheet";

/** "Get paid": where SokoSauti sends the money. The add/change/remove flow is PayoutAccountSection, unchanged. */
export function PayoutAccountSheet({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <CollabSheet
      open={open}
      onOpenChange={onOpenChange}
      title="Get paid"
      description="Where SokoSauti sends your money when a collab pays out."
    >
      <PayoutAccountSection bare />
      <div className="mt-6 border-t border-border/60 pt-4">
        <h3 className="mb-3 text-[12px] font-bold uppercase tracking-[0.12em] text-muted-foreground">
          How you get paid
        </h3>
        <HowPayoutsBody only={[1, 3, 5]} />
        <p className="mt-4 text-[13px] leading-[18px] text-muted-foreground">
          Only the last 4 digits of your number are shown here.
        </p>
      </div>
    </CollabSheet>
  );
}
