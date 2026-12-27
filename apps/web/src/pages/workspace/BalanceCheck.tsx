import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Scale } from "lucide-react";
import { useI18n } from "../../lib/i18n";
import { balanceCheckCopy, metalUnitLabel } from "../../lib/mobile-domain";
import type { WebLedger, WebPerson } from "../../lib/web-ledger";
import type { WebTabResponse } from "../../lib/web-tabs";
import { limitedWebBook } from "../../lib/web-visibility";
import { balanceCheckRows, compareReport, type ReportedDirection } from "./balance-check-model";
import { workspaceCopy } from "./copy";
import { money } from "./model";
import { Icon } from "./WorkspaceUI";
import "./BalanceCheck.css";

type Props = {
  ledger: WebLedger;
  person: WebPerson;
  periods?: readonly WebTabResponse[];
  ready: boolean;
};

export function BalanceCheck(props: Props) {
  const { lang } = useI18n();
  const { title } = balanceCheckCopy(lang);
  const [open, setOpen] = useState(false);
  if (
    limitedWebBook(props.ledger) ||
    props.ledger.archived_at_ms != null ||
    props.person.archived_at != null
  )
    return null;
  return (
    <>
      <button
        type="button"
        className="workspace-button collapsible"
        title={title}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <Scale aria-hidden="true" />
        <span className="workspace-button-text">{title}</span>
      </button>
      {open && <BalanceCheckDialog {...props} onClose={() => setOpen(false)} />}
    </>
  );
}

function BalanceCheckDialog({
  ledger,
  person,
  periods,
  ready,
  onClose,
}: Props & { onClose: () => void }) {
  const { lang } = useI18n();
  const c = balanceCheckCopy(lang);
  const { close } = workspaceCopy[lang];
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const rows = useMemo(() => balanceCheckRows(ledger, person, periods), [ledger, person, periods]);
  useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal();
    element?.querySelector<HTMLInputElement>("input")?.focus();
    return () => element?.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="workspace-dialog balance-check"
      aria-labelledby={id}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <div className="workspace-dialog-heading">
        <div>
          <h2 id={id}>{c.title}</h2>
          <p className="workspace-dialog-person">
            <bdi dir="auto">{person.name}</bdi>
          </p>
        </div>
        <button
          type="button"
          className="workspace-icon-button"
          aria-label={close}
          onClick={onClose}
        >
          <Icon name="close" />
        </button>
      </div>
      <p className="workspace-dialog-description">{c.intro}</p>
      {!rows.length && <p role="status">{c.unavailable}</p>}
      {rows.map(({ currency, balance }) =>
        balance === null ? (
          <p key={currency} role="status">
            <bdi>{metalUnitLabel(currency, lang)}</bdi> · {c.unavailable}
          </p>
        ) : (
          <CheckRow
            key={currency + ":" + balance}
            unit={metalUnitLabel(currency, lang)}
            balance={balance}
            ready={ready}
            c={c}
          />
        ),
      )}
    </dialog>
  );
}

function CheckRow({
  unit,
  balance,
  ready,
  c,
}: {
  unit: string;
  balance: bigint;
  ready: boolean;
  c: ReturnType<typeof balanceCheckCopy>;
}) {
  const [amount, setAmount] = useState("");
  const [direction, setDirection] = useState<ReportedDirection | null>(null);
  const id = useId();
  const result = compareReport(balance, amount, direction, ready);
  return (
    <fieldset className="balance-check-row">
      <legend>
        {c.ourBalance} · {balance > 0n ? c.theyOwe : balance < 0n ? c.weOwe : c.even}{" "}
        <bdi dir="ltr">
          {money(balance)} {unit}
        </bdi>
      </legend>
      <label>
        <span>
          {c.theirBalance} · <bdi>{unit}</bdi>
        </span>
        <input
          value={amount}
          inputMode="decimal"
          dir="ltr"
          autoComplete="off"
          placeholder={c.amount}
          aria-invalid={result.state === "invalid"}
          aria-describedby={id}
          onChange={(event) => setAmount(event.target.value)}
        />
      </label>
      <div className="balance-check-sides" role="radiogroup">
        {(["theyOwe", "weOwe"] as const).map((side) => (
          <label key={side} className={side}>
            <input
              type="radio"
              name={id + "-direction"}
              checked={direction === side}
              onChange={() => setDirection(side)}
            />
            <Icon name={side === "theyOwe" ? "down" : "up"} />
            {c[side]}
          </label>
        ))}
      </div>
      <output id={id} aria-live="polite" data-state={result.state}>
        {result.state === "unavailable" && c.unavailable}
        {result.state === "invalid" && c.invalid}
        {result.state === "direction" && c.chooseDirection}
        {result.state === "matches" && c.matches}
        {result.state === "difference" && (
          <>
            {c.difference} ·{" "}
            <bdi dir="ltr">
              {money(result.difference)} {unit}
            </bdi>
          </>
        )}
      </output>
    </fieldset>
  );
}
