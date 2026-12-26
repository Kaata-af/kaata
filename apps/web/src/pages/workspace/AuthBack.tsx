import { Button } from "../../components/ui/button";

export function AuthBack({
  disabled,
  onClick,
  children,
}: {
  disabled: boolean;
  onClick: () => void;
  children: string;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="web-email-back"
      onClick={onClick}
      disabled={disabled}
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 20 20"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M16 10H4m5-5-5 5 5 5" />
      </svg>
      {children}
    </Button>
  );
}
