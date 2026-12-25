import "./ReportControls.css";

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
