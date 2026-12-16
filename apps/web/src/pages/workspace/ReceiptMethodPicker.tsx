import { useI18n } from "../../lib/i18n";
import { receiptMethodCopy, receiptMethods, type ReceiptMethod } from "../../lib/mobile-domain";

export function ReceiptMethodPicker({
  value,
  onChange,
  disabled,
}: {
  value: ReceiptMethod | null;
  onChange: (method: ReceiptMethod | null) => void;
  disabled: boolean;
}) {
  const { lang } = useI18n();
  const c = receiptMethodCopy[lang];
  return (
    <div className="workspace-method" role="group" aria-label={c.label}>
      <span>{c.label}</span>
      <div className="workspace-direction-toggle">
        {receiptMethods.map((method) => (
          <button
            key={method}
            type="button"
            disabled={disabled}
            aria-pressed={value === method}
            className={value === method ? "received" : ""}
            onClick={() => onChange(value === method ? null : method)}
          >
            {value === method && <span aria-hidden="true">✓ </span>}
            {c[method]}
          </button>
        ))}
      </div>
      <small>{c.hint}</small>
    </div>
  );
}
