import { useId, useMemo, useState } from "react";
import { Input } from "../../components/ui/input";
import { useI18n } from "../../lib/i18n";
import { balanceCheckCopy, metalUnitLabel } from "../../lib/mobile-domain";
import type { WebLedger, WebPerson } from "../../lib/web-ledger";
import type { WebTabResponse } from "../../lib/web-tabs";
import { limitedWebBook } from "../../lib/web-visibility";
import { balanceCheckRows, compareReport, type ReportedDirection } from "./balance-check-model";
import { money } from "./model";
import { Icon } from "./WorkspaceUI";
import "./BalanceCheck.css";

export function BalanceCheck({
  ledger,
  person,
  periods,
  ready,
}: {
  ledger: WebLedger;
  person: WebPerson;
  periods?: readonly WebTabResponse[];
  ready: boolean;
}) {
  const { lang } = useI18n();
  const c = balanceCheckCopy(lang);
  const [open, setOpen] = useState(false);
  const id = useId();
  const rows = useMemo(
    () => (open ? balanceCheckRows(ledger, person, periods) : []),
    [open, ledger, person, periods],
  );
  if (limitedWebBook(ledger) || ledger.archived_at_ms != null || person.archived_at != null)
    return null;
  return (
    <div className="balance-check">
      <button
        type="button"
        className="workspace-button"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}
      >
        {c.title}
        <Icon name={open ? "close" : "chevron"} />
      </button>
      {open && (
        <div className="balance-check-body" id={id}>
          <p>{c.intro}</p>
          {!rows.length && <p role="status">{c.unavailable}</p>}
          {rows.map(({ currency, balance }) =>
            balance === null ? (
              <p key={currency} role="status">
                <bdi>{metalUnitLabel(currency)}</bdi> · {c.unavailable}
              </p>
            ) : (
              <CheckRow
                key={currency + ":" + balance}
                unit={metalUnitLabel(currency)}
                balance={balance}
                ready={ready}
                c={c}
              />
            ),
          )}
        </div>
      )}
    </div>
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
      <label htmlFor={id}>
        {c.theirBalance} · <bdi>{unit}</bdi>
      </label>
      <div className="balance-check-controls">
        <Input
          id={id}
          value={amount}
          inputMode="decimal"
          dir="ltr"
          autoComplete="off"
          placeholder={c.amount}
          aria-invalid={result.state === "invalid"}
          aria-describedby={id + "-result"}
          onChange={(event) => setAmount(event.target.value)}
        />
        {(["theyOwe", "weOwe"] as const).map((side) => (
          <label key={side}>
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
      <output id={id + "-result"} aria-live="polite" data-state={result.state}>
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
