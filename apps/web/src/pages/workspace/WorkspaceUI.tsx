import { CornerDownLeft } from "lucide-react";
import type { ButtonHTMLAttributes, CSSProperties, HTMLAttributes, ReactNode } from "react";

const buttonLook = {
  brand: "primary",
  outline: "",
  ghost: "ghost",
  /** Filled red. Only the question before something disappears has it. */
  destructive: "danger",
  /** White with a red word, always with the bin: Delete beside other buttons. */
  dangerQuiet: "danger-quiet",
};

export function Button({
  variant = "outline",
  size,
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: keyof typeof buttonLook;
  size?: "sm" | "icon";
}) {
  const look =
    size === "icon"
      ? "workspace-icon-button"
      : `workspace-button ${buttonLook[variant]} ${size === "sm" ? "small" : ""}`;
  return <button className={`${look} ${className}`.replace(/\s+/g, " ").trim()} {...props} />;
}

// Enter submits every workspace form. Wide screens show the key on the button.
export function EnterKey() {
  return (
    <kbd className="workspace-enter" aria-hidden="true">
      <CornerDownLeft />
    </kbd>
  );
}

// The amount in a card. The styles pick a size by how many digits wide it is,
// where a comma or point takes half a digit.
export function CardAmount({ value, ...props }: HTMLAttributes<HTMLElement> & { value: string }) {
  const marks = value.replace(/[^,.]/g, "").length;
  return (
    <strong
      className="card-amount"
      style={{ "--wide": value.length - marks / 2 } as CSSProperties}
      {...props}
    />
  );
}

export function AmountLabel({ children, currency }: { children: ReactNode; currency?: string }) {
  return (
    <span>
      {children}
      {currency && (
        <>
          {" "}
          <bdi dir="ltr">({currency})</bdi>
        </>
      )}
    </span>
  );
}

export function Notice({ children, error = false }: { children: ReactNode; error?: boolean }) {
  return (
    <div className={`workspace-notice ${error ? "error" : ""}`} role={error ? "alert" : "status"}>
      <Icon name="info" />
      <span>{children}</span>
    </div>
  );
}

export function Empty({
  title,
  body,
  icon,
  children,
}: {
  title: string;
  body: string;
  icon: IconName;
  children?: ReactNode;
}) {
  return (
    <div className="workspace-empty">
      <span className="workspace-empty-icon">
        <Icon name={icon} />
      </span>
      <h3>{title}</h3>
      <p>{body}</p>
      {children}
    </div>
  );
}

export type IconName =
  | "plus"
  | "download"
  | "trash"
  | "menu"
  | "user"
  | "people"
  | "logout"
  | "refresh"
  | "down"
  | "up"
  | "book"
  | "dashboard"
  | "transactions"
  | "transfer"
  | "inventory"
  | "search"
  | "back"
  | "edit"
  | "close"
  | "info"
  | "chevron"
  | "settings"
  | "bell"
  | "subscription"
  | "check"
  | "undo"
  | "correct"
  | "bill"
  | "eye"
  | "box"
  | "signIn";
export function Icon({ name }: { name: IconName }) {
  const paths: Record<IconName, ReactNode> = {
    plus: <path d="M12 5v14M5 12h14" />,
    menu: <path d="M3 6h18M3 12h18M3 18h18" />,
    user: (
      <>
        <circle cx="12" cy="8" r="4" />
        <path d="M4 21a8 7 0 0 1 16 0" />
      </>
    ),
    download: <path d="M12 3v12m-5-5 5 5 5-5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4" />,
    trash: <path d="M3 6h18M9 6V3h6v3M5 6l1 13a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2l1-13M10 10v7m4-7v7" />,
    people: (
      <>
        <circle cx="9" cy="8" r="3" />
        <path d="M3 21v-3a6 6 0 0 1 12 0v3m1-16a3 3 0 0 1 0 6m3 10v-3a6 6 0 0 0-3-5" />
      </>
    ),
    logout: (
      <>
        <path d="M9 3H4v18h5m-1-9h13m-4-4 4 4-4 4" />
      </>
    ),
    refresh: (
      <>
        <path d="M20 7v5h-5M4 17v-5h5" />
        <path d="M20 12a8 8 0 0 0-14-6M4 12a8 8 0 0 0 14 6" />
      </>
    ),
    down: <path d="M12 4v16m-6-6 6 6 6-6" />,
    dashboard: <path d="M3 3v18h18M8 16v-5m5 5V5m5 11V8" />,
    transactions: <path d="M3 7h17m-5-5 5 5-5 5M21 17H4m5-5-5 5 5 5" />,
    transfer: <path d="M3 4h6v6H3zM15 14h6v6h-6zM13 7h7l-3-3m3 3-3 3M11 17H4l3-3m-3 3 3 3" />,
    inventory: <path d="M12 2 3 7v10l9 5 9-5V7l-9-5ZM3 7l9 5 9-5m-9 5v10M7.5 4.5l9 5V13" />,
    up: <path d="M12 20V4M6 10l6-6 6 6" />,
    book: (
      <>
        <path d="M5 3h14v18H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm-2 14h16M8 7h7m-7 4h5" />
      </>
    ),
    search: (
      <>
        <circle cx="10.5" cy="10.5" r="6.5" />
        <path d="m16 16 5 5" />
      </>
    ),
    back: <path d="m15 5-7 7 7 7" />,
    edit: (
      <>
        <path d="m15 4 5 5M3 21l5-1L21 7a2 2 0 0 0-5-5L3 15v6Z" />
      </>
    ),
    close: <path d="m6 6 12 12M6 18 18 6" />,
    chevron: <path d="m6 9 6 6 6-6" />,
    settings: <path d="M4 7h16M4 17h16M9 4v6m6 4v6" />,
    bell: <path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9m-8 12a2 2 0 0 0 4 0" />,
    subscription: <path d="M3 6h18v12H3zM3 10h18m-14 4h4" />,
    check: <path d="m5 12.5 4.5 4.5L19 7" />,
    undo: <path d="M8 5 4 9l4 4M4 9h10a5.5 5.5 0 0 1 0 11H9" />,
    correct: (
      <>
        <circle cx="6" cy="6" r="2.5" />
        <circle cx="18" cy="18" r="2.5" />
        <path d="M6 8.5V16a2 2 0 0 0 2 2h4.5m-2.5-2.5 2.5 2.5-2.5 2.5M18 15.5V8a2 2 0 0 0-2-2h-4.5M14 3.5 11.5 6 14 8.5" />
      </>
    ),
    bill: <path d="M6 3h12v18l-3-2-3 2-3-2-3 2ZM9 8h6m-6 4h6" />,
    eye: (
      <>
        <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" />
        <circle cx="12" cy="12" r="3" />
      </>
    ),
    box: <path d="M3 5h18v4H3zM5 9v11h14V9M10 13h4" />,
    signIn: <path d="M15 3h5v18h-5m1-9H3m9-4 4 4-4 4" />,
    info: (
      <>
        <circle cx="12" cy="12" r="9" />
        <path d="M12 11v6m0-10v.01" />
      </>
    ),
  };
  return (
    <svg
      aria-hidden="true"
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {paths[name]}
    </svg>
  );
}
