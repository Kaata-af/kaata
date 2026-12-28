import { Info } from "lucide-react";
import type { ReactNode } from "react";
import "./report-ui.css";

// Tremor produces the hex-based Tailwind classes at runtime.
// bg-[#171717] text-[#171717] fill-[#171717] stroke-[#171717]
// bg-[#525252] text-[#525252] fill-[#525252] stroke-[#525252]
// bg-[#737373] text-[#737373] fill-[#737373] stroke-[#737373]
// bg-[#8f8f8f] text-[#8f8f8f] fill-[#8f8f8f] stroke-[#8f8f8f]
export const reportShade = {
  ink: "#171717",
  dark: "#525252",
  middle: "#737373",
  light: "#8f8f8f",
};

export function ReportFigures({
  label,
  figures,
}: {
  label: string;
  figures: readonly { label: string; value: ReactNode; detail?: ReactNode }[];
}) {
  return (
    <dl className="report-figures" data-count={figures.length} aria-label={label}>
      {figures.map((figure) => (
        <div key={figure.label}>
          <dt>{figure.label}</dt>
          <dd>{figure.value}</dd>
          {figure.detail && <dd className="report-figure-note">{figure.detail}</dd>}
        </div>
      ))}
    </dl>
  );
}

export function ReportHelp({ title, children }: { title: ReactNode; children: ReactNode }) {
  return (
    <details className="report-help">
      <summary>
        <Info size={14} aria-hidden />
        {title}
      </summary>
      <div>{children}</div>
    </details>
  );
}
