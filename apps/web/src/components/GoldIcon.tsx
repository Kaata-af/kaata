import type { ComponentProps } from "react";

// Kaata Gold is a small stack of gold bars. This one takes the colour of the
// text beside it, like every other icon.
export function GoldIcon(props: ComponentProps<"svg">) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="24"
      height="24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      <path d="M7.6 11.1 9.2 5.4h5.6l1.6 5.7ZM1.9 19.3l1.6-5.7h5.6l1.6 5.7ZM13.3 19.3l1.6-5.7h5.6l1.6 5.7Z" />
    </svg>
  );
}

export function GoldBars(props: ComponentProps<"svg">) {
  return (
    <svg viewBox="0 0 48 41" width="48" height="41" aria-hidden="true" {...props}>
      {["12.5 3", "0.7 21.5", "24.3 21.5"].map((place) => (
        <g key={place} transform={`translate(${place})`}>
          <path fill="#f4bc3b" d="M0 16.5 2.99 4.95h17.02L23 16.5Z" />
          <path fill="#dfa024" d="m18.4 16.5-.46-11.55h2.07L23 16.5Z" />
          <path fill="#ffe59c" d="M2.99 4.95 5.52 0h11.96l2.53 4.95Z" />
        </g>
      ))}
    </svg>
  );
}
