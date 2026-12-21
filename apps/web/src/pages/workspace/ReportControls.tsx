import { type ReactNode } from "react";
import { Icon } from "./WorkspaceUI";
import "./ReportControls.css";

export function ReportHeading({
  id,
  title,
  hint,
  children,
}: {
  id: string;
  title: string;
  hint?: string;
  children?: ReactNode;
}) {
  return (
    <header className="report-heading">
      <h2 id={id}>{title}</h2>
      {children}
      {hint && <p>{hint}</p>}
    </header>
  );
}

export function ReportSearch({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="report-search">
      <Icon name="search" />
      <input
        type="search"
        aria-label={label}
        placeholder={label}
        dir="auto"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}

export function ReportExport({
  label,
  disabled,
  onClick,
}: {
  label: string;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="workspace-button report-export"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
    >
      <Icon name="download" />
      <span>{label}</span>
    </button>
  );
}

export function ReportLoading({ label }: { label: string }) {
  return (
    <div role="status" className="report-loading">
      <span className="sr-only">{label}</span>
      <div aria-hidden="true">
        <div />
        <div />
        <div />
        <div />
      </div>
    </div>
  );
}
