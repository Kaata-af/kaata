import { ChevronRight } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { formatBillDate } from "../../lib/customer-dates";
import { useI18n } from "../../lib/i18n";
import { cashCopy, previewCount, transactionTime, type CashDay } from "../../lib/mobile-domain";
import { webCashCopy } from "./cashbook-copy";
import { workspaceCopy } from "./copy";
import { money } from "./model";
import { Icon } from "./WorkspaceUI";

const pageSize = 30;

// Earlier days in one drawer, latest first. Opening one takes the page there.
export function CashHistory({
  days,
  currency,
  onOpen,
  onClose,
}: {
  days: readonly CashDay[];
  currency: string;
  onOpen: (day: CashDay) => void;
  onClose: () => void;
}) {
  const { lang } = useI18n();
  const cash = cashCopy[lang];
  const [limit, setLimit] = useState(pageSize);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  const figure = (label: string, value: bigint, signed = false) => (
    <span>
      {label}{" "}
      <bdi dir="ltr">
        {value < 0n ? "−" : signed && value > 0n ? "+" : ""}
        {money(value)}
      </bdi>
    </span>
  );
  return (
    <dialog
      ref={dialog}
      className="workspace-dialog cash-history"
      aria-labelledby="cash-history-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <div className="workspace-dialog-heading">
        <h2 id="cash-history-title">
          {cash.history} · <bdi dir="ltr">{currency}</bdi>
        </h2>
        <button
          type="button"
          className="workspace-icon-button"
          aria-label={workspaceCopy[lang].close}
          onClick={onClose}
        >
          <Icon name="close" />
        </button>
      </div>
      {!days.length ? (
        <p className="workspace-dialog-description">{cash.noHistory}</p>
      ) : (
        <ul role="list">
          {days.slice(0, limit).map((day) => {
            const { net, expected, difference } = previewCount(
              day,
              day.explicitOpening,
              day.counted,
            );
            return (
              <li key={day.date}>
                <button type="button" onClick={() => onOpen(day)}>
                  <strong>{formatBillDate(transactionTime(day.date), lang, "gregorian")}</strong>
                  <span>
                    {figure(cash.net, net, true)}
                    {day.sales > 0n && figure(cash.sales, day.sales)}
                    {day.counted !== null
                      ? figure(cash.counted, BigInt(day.counted))
                      : expected !== null && figure(cash.expected, expected)}
                    {!!difference && (
                      <span data-difference>
                        {day.unclassified > 0 || day.incompleteCarry
                          ? cash.tentative
                          : difference < 0n
                            ? cash.short
                            : cash.over}{" "}
                        <bdi dir="ltr">{money(difference)}</bdi>
                      </span>
                    )}
                  </span>
                  <ChevronRight aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {days.length > limit && (
        <button
          type="button"
          className="workspace-button"
          onClick={() => setLimit(limit + pageSize)}
        >
          {webCashCopy[lang].showAll}
        </button>
      )}
    </dialog>
  );
}
