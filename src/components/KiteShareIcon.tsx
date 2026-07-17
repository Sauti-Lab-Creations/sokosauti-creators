import type { SVGProps } from "react";

export function KiteShareIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <path
        d="M20.25 3.75 4.4 10.7c-.7.3-.68 1.3.03 1.58l5.58 2.18 2.2 5.2c.3.7 1.26.72 1.58.03l6.46-15.94Z"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinejoin="round"
      />
      <path
        d="m10.15 14.25 4.05-4.05M12.35 19.25l.3-5.05"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
      />
    </svg>
  );
}