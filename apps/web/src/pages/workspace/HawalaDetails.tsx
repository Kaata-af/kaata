import { useEffect, useState } from "react";
import { ArrowDownLeft, ArrowRight, ArrowUpRight } from "lucide-react";
import { useI18n } from "../../lib/i18n";
import {
  hawalaAmounts,
  hawalaCommissionCopy,
  hawalaCopy,
  hawalaDate,
  hawalaEffect,
  hawalaRecord,
  hawalaSettlement,
  transferCopy,
  type HawalaInput,
  type HawalaCalendar,
  type HawalaHistoryRecord,
  type HawalaRecord,
} from "../../lib/mobile-domain";
import { WebApiError } from "../../lib/web-auth";
import { readWebHawalaHistory } from "../../lib/web-ledger";
import { localTimeValue, money } from "./model";
import type { HawalaReview } from "./hawala-review";

export function HawalaSummary({
  row,
  cancelled,
  calendar,
}: {
  row: HawalaInput;
  cancelled?: boolean;
  calendar?: HawalaCalendar;
}) {
  const { lang } = useI18n();
  const t = hawalaCopy[lang];
  const fee = hawalaCommissionCopy[lang];
  const amounts = hawalaAmounts(row);
  return (
    <div className="hawala-summary">
      <div className="hawala-summary-head">
        <div>
          <strong className={`hawala-summary-direction ${row.direction}`}>
            {row.direction === "sent" ? (
              <ArrowUpRight aria-hidden="true" />
            ) : (
              <ArrowDownLeft aria-hidden="true" />
            )}
            {t[row.direction]} <bdi>#{row.number}</bdi>
          </strong>
          <small>
            <bdi>{hawalaDate(row, lang, calendar)}</bdi> ·{" "}
            {t[row.calendar ?? calendar ?? (lang === "en" ? "miladi" : "shamsi")]}
          </small>
        </div>
        <bdi className="hawala-summary-amount" dir="ltr">
          {money(BigInt(row.amount_minor))} {row.currency}
        </bdi>
      </div>
      <dl className="hawala-summary-data">
        <div>
          <dt>{t.route}</dt>
          <dd className="hawala-summary-route">
            {row.origin && (
              <>
                <bdi>{row.origin}</bdi>
                <ArrowRight aria-hidden="true" />
              </>
            )}
            <bdi>{row.destination}</bdi>
            {row.district && (
              <small>
                · <bdi>{row.district}</bdi>
              </small>
            )}
          </dd>
        </div>
        {row.address && (
          <div>
            <dt>{t.address}</dt>
            <dd>
              <bdi>{row.address}</bdi>
            </dd>
          </div>
        )}
        {row.commission_payer && (
          <div>
            <dt>
              {fee.commission} ·{" "}
              {row.commission_payer === "recipient" ? fee.deducted : fee.separate}
            </dt>
            <dd dir="ltr">
              <bdi>
                {money(BigInt(amounts.commission))} {row.currency}
              </bdi>
            </dd>
          </div>
        )}
      </dl>
      {(["sender", "recipient"] as const).map((side) => {
        const party = row[side];
        const method = hawalaSettlement(party);
        const effect = t[hawalaEffect(side, party)];
        return (
          <div className="hawala-summary-party" key={side}>
            <span>
              <small>
                {t[side]} · {party.relationship_id ? t.savedAccount : t.walkIn}
              </small>
              <bdi>{party.name}</bdi>
              {party.father_name && (
                <small className="hawala-contact-private">
                  {t.fatherName} · <bdi>{party.father_name}</bdi>
                </small>
              )}
              {party.phone && (
                <bdi className="hawala-contact-private" dir="ltr">
                  {party.phone}
                </bdi>
              )}
            </span>
            <span>
              <small>{t[method]}</small>
              {!cancelled && effect}
              {amounts.commission > 0 && (
                <strong dir="ltr">
                  {money(BigInt(amounts[side]))} {row.currency}
                </strong>
              )}
            </span>
          </div>
        );
      })}
    </div>
  );
}

export function HawalaImpacts({
  review,
  calendar,
}: {
  review: HawalaReview;
  calendar?: HawalaCalendar;
}) {
  const { lang } = useI18n();
  const t = hawalaCopy[lang];
  const { accounts, cash } = review;
  function balance(value: bigint, currency: string) {
    return (
      <>
        {value > 0n ? t.debt : value < 0n ? t.payment : transferCopy[lang].settled}{" "}
        <bdi dir="ltr">
          {money(value)} {currency}
        </bdi>
      </>
    );
  }
  return (
    <div className="hawala-impact">
      {!accounts.length && !cash.length && <strong>{t.noBalanceChange}</strong>}
      {!!accounts.length && <strong>{t.accountChanges}</strong>}
      {accounts.map(({ relationship_id, name, currency, before, after }) => (
        <div key={relationship_id + currency}>
          <span>
            <bdi>{name}</bdi>
            <small>
              {after > before ? t.debitChange : t.creditChange}{" "}
              <bdi dir="ltr">
                {money(after - before)} {currency}
              </bdi>
            </small>
          </span>
          <span>
            <small>{t.previous}</small>
            {balance(before, currency)}
          </span>
          <span>
            <small>{t.current}</small>
            {balance(after, currency)}
          </span>
        </div>
      ))}
      {!!cash.length && <strong>{t.cashChanges}</strong>}
      {cash.map(({ date, cash_in, cash_out, currency }) => (
        <div key={date + currency}>
          <bdi>
            {date &&
              hawalaDate(
                { occurred_at_ms: new Date(date + "T12:00:00").getTime() },
                lang,
                calendar,
              )}
          </bdi>
          {[
            { label: t.cashIn, amount: cash_in },
            { label: t.cashOut, amount: cash_out },
          ].map(({ label, amount }) => (
            <span key={label}>
              <small>{label}</small>
              {amount ? (
                <bdi dir="ltr">
                  {amount > 0 ? "+" : "−"}
                  {money(BigInt(amount))} {currency}
                </bdi>
              ) : (
                "—"
              )}
            </span>
          ))}
        </div>
      ))}
    </div>
  );
}

export function HawalaVersions({
  vault,
  row,
  calendar,
  onDenied,
  onLatest,
}: {
  vault: string;
  row: HawalaRecord;
  calendar?: HawalaCalendar;
  onDenied?: () => void;
  onLatest?: (row: HawalaRecord) => void;
}) {
  const { lang } = useI18n();
  const t = hawalaCopy[lang];
  const [attempt, setAttempt] = useState(0);
  const [versions, setVersions] = useState<HawalaHistoryRecord[]>();
  const [error, setError] = useState<"upgrade" | "failed" | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    setError(null);
    setVersions(undefined);
    void readWebHawalaHistory(vault, row.id, controller.signal)
      .then((records) => {
        if (controller.signal.aborted) return;
        const last = records[records.length - 1];
        if (last.revision < row.revision) throw new Error("Stale history");
        if (last.revision > row.revision) onLatest?.(hawalaRecord(last));
        setVersions(records);
      })
      .catch((cause) => {
        if (controller.signal.aborted) return;
        if (cause instanceof WebApiError && [401, 403, 404, 410].includes(cause.status))
          onDenied?.();
        setError(
          cause instanceof WebApiError && cause.code === "hawala_upgrade_required"
            ? "upgrade"
            : "failed",
        );
      });
    return () => controller.abort();
  }, [vault, row.id, row.revision, attempt, onDenied, onLatest]);

  if (error)
    return (
      <p role="alert">
        {t[error]}{" "}
        <button type="button" className="workspace-button" onClick={() => setAttempt(attempt + 1)}>
          {t.retry}
        </button>
      </p>
    );
  if (!versions) return <p role="status">{t.loading}</p>;
  return (
    <ol className="hawala-versions">
      {versions.map((version) => (
        <li key={version.revision}>
          <div>
            <strong>
              {version.action === "cancel"
                ? t.cancelled
                : version.action === "edit"
                  ? t.edited
                  : t.created}
            </strong>
            <bdi>
              {hawalaDate(
                { occurred_at_ms: version.recorded_at_ms, calendar: version.calendar },
                lang,
                calendar,
              )}{" "}
              · <bdi dir="ltr">{localTimeValue(version.recorded_at_ms)}</bdi>
            </bdi>
          </div>
          {version.actor && (
            <small>
              {t.changedBy} · <bdi>{version.actor}</bdi>
            </small>
          )}
          {version.reason && (
            <p>
              {t.reason} · <bdi>{version.reason}</bdi>
            </p>
          )}
          <HawalaSummary row={version} cancelled={version.cancelled} calendar={calendar} />
        </li>
      ))}
    </ol>
  );
}
