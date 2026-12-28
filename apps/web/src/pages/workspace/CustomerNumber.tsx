import { useId, useState } from "react";
import { useI18n } from "../../lib/i18n";
import { customerNumberCopy, sentenceValue } from "../../lib/mobile-domain";
import {
  nextWebCustomerNumber,
  normalizeWebCustomerNumber,
  webCustomerNumberMatches,
  webCustomerNumbersAvailable,
} from "../../lib/web-customer-numbers";
import type { WebLedger, WebPerson } from "../../lib/web-ledger";
import { canActInWebBook } from "../../lib/web-visibility";
import { asciiDigits } from "./model";
import "./CustomerNumber.css";

// Private picker text only. Never append a shop's number to the saved name or phone.
export function customerContact(person: WebPerson, showNumbers: boolean) {
  const number = showNumbers && person.customer_number;
  return [number && "#" + number, person.phone_e164].filter(Boolean).join(" · ");
}

export function useCustomerNumber(ledger: WebLedger | null, person?: WebPerson) {
  const { lang } = useI18n();
  const c = customerNumberCopy[lang];
  const help = useId();
  const [draft, setDraft] = useState<string>();
  // Retain the event the editor actually saw, even if a refresh arrives mid-edit.
  const [original] = useState(person);
  const allowed = ledger && webCustomerNumbersAvailable(ledger) &&
    canActInWebBook(ledger, original ? "vault.settings" : "person.add");
  const next = allowed && !original ? nextWebCustomerNumber(ledger) : undefined;
  const initial = original?.customer_number ?? next ?? "";
  const text = draft ?? initial;
  const value = allowed ? normalizeWebCustomerNumber(text) : null;
  const invalid = !!allowed && !!text.trim() && !value;
  const changed = !!allowed && draft !== undefined &&
    (invalid || value !== (original?.customer_number ?? null));
  const matches = allowed && (original || changed) && value
    ? webCustomerNumberMatches(ledger, value, original?.relationship_id)
    : [];
  const duplicate = matches.length > 0;
  const field = allowed && (
    <div className="customer-number">
      <label className="customer-number-field">
        <span>
          {c.label}
          <small>{next === null && draft === undefined ? c.full : c.hint}</small>
        </span>
        <input
          dir="ltr"
          inputMode="numeric"
          autoComplete="off"
          aria-label={c.short}
          aria-describedby={invalid || duplicate ? help : undefined}
          aria-invalid={invalid}
          value={text}
          onFocus={(event) => event.currentTarget.select()}
          onChange={(event) => setDraft(asciiDigits(event.target.value))}
        />
      </label>
      {invalid && (
        <div className="customer-number-notice" role="alert" id={help}>
          {c.invalid}
          <button type="button" className="workspace-button" onClick={() => setDraft(original?.customer_number ?? "")}>
            {original?.customer_number ? c.keep.replace("{number}", sentenceValue(original.customer_number)) : c.without}
          </button>
        </div>
      )}
      {duplicate && value && (
        <div className="customer-number-notice" role="status" id={help}>
          {c.taken.replace("{number}", sentenceValue(value))}
          {matches.slice(0, 3).map((row) => (
            <strong key={row.relationship_id}>
              <bdi>{row.name}</bdi>
              {row.phone_e164 && <> · <bdi dir="ltr">{row.phone_e164}</bdi></>}
              {row.archived_at != null && <> · {c.removed}</>}
            </strong>
          ))}
          {matches.length > 3 && <bdi dir="ltr">+{matches.length - 3}</bdi>}
          {c.takenHow}
        </div>
      )}
    </div>
  );
  return {
    field, invalid, changed, value, original,
    // Leave untouched suggestions to the creation operation under the write lock.
    // Omit the key entirely so the pending-write fingerprint matches on retry.
    forAdd: allowed && draft !== undefined ? { customer_number: value } : {},
    submit: duplicate && changed ? (original ? c.saveSame : c.addSame) : undefined,
  };
}
