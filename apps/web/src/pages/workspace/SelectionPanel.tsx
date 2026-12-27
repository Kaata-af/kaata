import { CircleCheck, X } from "lucide-react";
import type { ReactNode } from "react";
import { useI18n } from "../../lib/i18n";
import { metalUnitLabel } from "../../lib/mobile-domain";
import { MetalMark } from "../../components/MetalMark";
import { workspaceCopy } from "./copy";
import { money } from "./model";
import { RollingNumber } from "./RollingNumber";
import { selectionCopy } from "./selection-copy";
import type { Selection } from "./use-selection";
import { Icon } from "./WorkspaceUI";
import "./SelectionPanel.css";

type SelectionTotal = {
  currency: string;
  incoming: bigint;
  outgoing: bigint;
  net: bigint;
};

export function SelectButton({
  selection,
  className = "",
  compact = false,
}: {
  selection: Selection;
  className?: string;
  compact?: boolean;
}) {
  const t = selectionCopy[useI18n().lang];
  return (
    <button
      type="button"
      className={`workspace-button ${compact ? "icon-only" : ""} ${className}`}
      aria-label={compact ? t.select : undefined}
      title={t.select}
      aria-pressed={selection.active}
      data-dock-focus=""
      onClick={() => (selection.active ? selection.stop() : selection.start())}
    >
      <CircleCheck aria-hidden="true" />
      {!compact && <span className="workspace-button-text">{t.select}</span>}
    </button>
  );
}

// The tick that turns a row's picture into a checkbox.
export function PickMark() {
  return (
    <span className="pick-mark" aria-hidden="true">
      <svg viewBox="0 0 24 24">
        <path pathLength="1" d="m6 12.5 4 4 8-9" />
      </svg>
    </span>
  );
}

export function SelectionPanel({
  selection,
  totals,
  labels,
  action,
}: {
  selection: Selection;
  totals: readonly SelectionTotal[];
  labels: { incoming: string; outgoing: string };
  action?: ReactNode;
}) {
  const { lang } = useI18n();
  const t = selectionCopy[lang];
  const c = workspaceCopy[lang];
  const count = selection.ids.size;
  const [before, after] = t.count.split("{count}");
  const sum = (amount: bigint, side?: "collect" | "pay", arrow = false) => (
    <td data-side={amount ? side : undefined}>
      {arrow && side && (
        <>
          <span className="sr-only">{side === "collect" ? c.netCollect : c.netPay} </span>
          <Icon name={side === "collect" ? "down" : "up"} />
        </>
      )}
      <bdi dir="ltr">
        <RollingNumber value={money(amount)} />
      </bdi>
    </td>
  );
  return (
    <section className="pick-panel" aria-label={t.select}>
      <button
        type="button"
        className="workspace-button icon-only pick-done"
        aria-label={t.done}
        title={t.done}
        data-dock-focus=""
        onClick={selection.stop}
      >
        <X aria-hidden="true" />
      </button>
      <p className="pick-count" role="status">
        <span>
          {before}
          <RollingNumber value={String(count)} />
          {after}
        </span>
        {!count && <small>{t.empty}</small>}
      </p>
      <button
        type="button"
        className="workspace-button pick-all"
        disabled={!selection.some}
        onClick={selection.toggleAll}
      >
        {selection.all ? t.none : t.all}
      </button>
      {count > 0 && totals.length > 0 && (
        <div className="pick-totals">
          <table>
            <thead>
              <tr>
                <th scope="col">
                  <span className="sr-only">{c.currency}</span>
                </th>
                <th scope="col" data-side="collect">
                  <Icon name="down" />
                  {labels.incoming}
                </th>
                <th scope="col" data-side="pay">
                  <Icon name="up" />
                  {labels.outgoing}
                </th>
                <th scope="col">{c.netBalance}</th>
              </tr>
            </thead>
            <tbody>
              {totals.map(({ currency, incoming, outgoing, net }) => (
                <tr key={currency}>
                  <th scope="row">
                    <MetalMark code={currency} /> <bdi>{metalUnitLabel(currency, lang)}</bdi>
                  </th>
                  {sum(incoming, "collect")}
                  {sum(outgoing, "pay")}
                  {sum(net, net < 0n ? "pay" : net > 0n ? "collect" : undefined, true)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {count > 0 && action && <div className="pick-actions">{action}</div>}
    </section>
  );
}
