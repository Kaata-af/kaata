import { useI18n } from "../../lib/i18n";
import { getCurrencyNameForLocale } from "../../lib/mobile-domain";
import type { WebPendingUnitChange } from "../../lib/web-ledger";
import { workspaceCopy } from "./copy";
import { unsentCopy } from "./unsent-copy";
import { Notice } from "./WorkspaceUI";

export function PendingUnitNotice({ change, busy, onRemove }: {
  change: WebPendingUnitChange;
  busy: boolean;
  onRemove: () => void;
}) {
  const { lang } = useI18n();
  const c = workspaceCopy[lang];
  return (
    <Notice>
      <strong><bdi>{change.book}</bdi></strong>
      {change.lines.map(({ name, amount, currency }, index) => (
        <span key={index} className="block">
          {name && <bdi>{name}</bdi>}
          {name && amount && " · "}
          {amount && <bdi dir="ltr">{amount}</bdi>}{" "}
          {currency && <bdi>{getCurrencyNameForLocale(currency, lang)}</bdi>}
        </span>
      ))}
      <span className="block">{change.stockOnly ? c.stockUnitChanged : c.bookChanged}</span>
      <button type="button" className="workspace-button" disabled={busy} onClick={onRemove}>
        {unsentCopy[lang].remove}
      </button>
    </Notice>
  );
}
