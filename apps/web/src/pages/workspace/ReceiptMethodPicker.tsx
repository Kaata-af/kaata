import { useI18n } from "../../lib/i18n";
import type { ReceiptMethod } from "../../lib/mobile-domain";

const receiptMethods = ["cash", "bank", "other"] as const satisfies readonly ReceiptMethod[];
const receiptMethodCopy = {
  en: {
    label: "Payment method (optional)",
    cash: "Cash",
    bank: "Bank",
    other: "Other",
    hint: "Only cash and bank payments count toward collections.",
  },
  fa: {
    label: "روش پرداخت (اختیاری)",
    cash: "نقدی",
    bank: "بانک",
    other: "سایر",
    hint: "فقط پرداخت‌های نقدی و بانکی در جمع دریافتی‌ها حساب می‌شوند.",
  },
  ps: {
    label: "د تادیې طریقه (اختیاري)",
    cash: "نغدې",
    bank: "بانک",
    other: "نور",
    hint: "یوازې نغدې او بانکي تادیې د ترلاسه شویو پیسو په ټولګه کې حسابېږي.",
  },
};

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
