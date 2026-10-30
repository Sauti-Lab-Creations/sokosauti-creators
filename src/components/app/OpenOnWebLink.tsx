import { forwardRef, type AnchorHTMLAttributes, type MouseEvent } from "react";
import { openOnWebHref, watchHandoff, type LinkOut } from "@/lib/appMode";

type Props = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href" | "target"> & {
  target: LinkOut;
};

/**
 * The one control for every link out of the Android app: a plain link to a
 * Chrome intent URL that opens the web page in the phone's browser. If the
 * browser doesn't open, the copy-link sheet (AppModeRoot) takes over.
 * Render it only in app mode while the app hides purchases
 * (`APP_PURCHASES = "play_billing"`, src/lib/appPurchases.ts).
 */
export const OpenOnWebLink = forwardRef<HTMLAnchorElement, Props>(function OpenOnWebLink(
  { target, onClick, children, ...rest },
  ref,
) {
  return (
    <a
      ref={ref}
      {...rest}
      href={openOnWebHref(target)}
      onClick={(event: MouseEvent<HTMLAnchorElement>) => {
        onClick?.(event);
        watchHandoff(target);
      }}
    >
      {children}
    </a>
  );
});
