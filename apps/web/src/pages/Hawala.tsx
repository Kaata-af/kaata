import { useRef, useState } from "react";
import {
  ArrowDownLeft,
  ArrowLeft,
  ArrowLeftRight,
  ArrowUpRight,
  Check,
  Copy,
  ReceiptText,
  RotateCcw,
} from "lucide-react";
import { OpenProduct, ProductLanding } from "../components/ProductLanding";
import { SelectField } from "../components/ui/select-field";
import { useI18n } from "../lib/i18n";
import {
  calculateExample,
  exampleCurrencies,
  exampleSlip,
  initialHawala,
  sampleNotice,
  type Example,
} from "../lib/hawala-example";
import { counterCopy } from "./hawala-copy";
import "./Hawala.css";

function defaults(english: boolean) {
  return english ? initialHawala : { ...initialHawala, sender: "احمد", recipient: "فرید" };
}

const currencyOptions = exampleCurrencies.map((value) => ({ value, label: value }));
const figures = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });

function SampleSlip({ slip, message }: ReturnType<typeof exampleSlip>) {
  const { lang } = useI18n();
  const copy = counterCopy[lang];
  const [status, setStatus] = useState<"ready" | "copied" | "failed">("ready");

  async function copyText() {
    try {
      await navigator.clipboard.writeText(message);
      setStatus("copied");
    } catch {
      setStatus("failed");
    }
  }

  return (
    <div className="counter-preview">
      <div className="counter-slip" lang="fa" dir="rtl">
        <div className="counter-pair">
          <strong>{slip.title}</strong>
          <bdi dir="ltr">{slip.number}</bdi>
        </div>
        <div className="counter-pair">
          <span>
            از {slip.origin} به {slip.destination}
          </span>
          <span>{slip.date}</span>
        </div>
        <div className="counter-payout">
          <bdi dir="ltr">{slip.displayAmount}</bdi> {slip.currencyName}
        </div>
        <dl>
          <div className="counter-pair">
            <dt>فرستنده</dt>
            <dd>
              <bdi>{slip.sender.name}</bdi>
            </dd>
          </div>
          <div className="counter-pair">
            <dt>گیرنده</dt>
            <dd>
              <bdi>{slip.recipient.name}</bdi>
            </dd>
          </div>
        </dl>
        <p>{sampleNotice}</p>
      </div>
      <p className="counter-note">{copy.privacy}</p>
      <div className="counter-actions">
        <button type="button" className="counter-secondary" onClick={copyText} aria-live="polite">
          {status === "copied" ? <Check aria-hidden /> : <Copy aria-hidden />}
          {status === "copied" ? copy.copied : copy.copy}
        </button>
        <OpenProduct product="hawala">{copy.start}</OpenProduct>
      </div>
      {status === "failed" && (
        <label role="status" className="counter-copy">
          {copy.copyError}
          <textarea
            readOnly
            lang="fa"
            dir="rtl"
            value={message}
            onFocus={(e) => e.target.select()}
          />
        </label>
      )}
    </div>
  );
}

function Counter() {
  const { lang, isRTL } = useI18n();
  const copy = counterCopy[lang];
  const [fields, setFields] = useState(() => defaults(!isRTL));
  const [preview, setPreview] = useState(false);
  const panel = useRef<HTMLHeadingElement>(null);
  const result = calculateExample(fields);
  const error = result.error;
  const invalid = error === "excess" ? "recipientAmount" : error;
  const cities = fields.reversed ? [copy.herat, copy.kabul] : [copy.kabul, copy.herat];

  function change<K extends keyof Example>(key: K, value: Example[K]) {
    setFields((current) => ({ ...current, [key]: value }));
  }
  function changeView(next: boolean) {
    setPreview(next);
    panel.current?.focus({ preventScroll: true });
    panel.current?.scrollIntoView({ block: "nearest" });
  }

  return (
    <section className="counter" id="hawala-demo" aria-labelledby="counter-title">
      <div className="counter-pair counter-heading">
        <h2 id="counter-title" tabIndex={-1} ref={panel}>
          {preview ? copy.receipt : copy.demo}
        </h2>
        <button
          className="counter-light"
          type="button"
          onClick={() => {
            if (preview) changeView(false);
            else setFields(defaults(!isRTL));
          }}
        >
          {preview ? (
            <ArrowLeft className="rtl:-scale-x-100" aria-hidden />
          ) : (
            <RotateCcw aria-hidden />
          )}
          {preview ? copy.edit : copy.reset}
        </button>
      </div>
      {preview && !error ? (
        <SampleSlip {...exampleSlip(result.row)} />
      ) : (
        <form
          autoComplete="off"
          onSubmit={(event) => {
            event.preventDefault();
            if (invalid) {
              event.currentTarget.querySelector<HTMLInputElement>('[aria-invalid="true"]')?.focus();
            } else changeView(true);
          }}
        >
          <div className="counter-route" aria-live="polite">
            <span>{cities[0]}</span>
            <button
              type="button"
              aria-label={copy.reverse}
              title={copy.reverse}
              onClick={() => change("reversed", !fields.reversed)}
            >
              <ArrowLeftRight aria-hidden />
            </button>
            <span>{cities[1]}</span>
          </div>
          <div className="counter-fields">
            {(["sender", "recipient", "senderAmount", "recipientAmount"] as const).map((key) => {
              const amount = key === "senderAmount" || key === "recipientAmount";
              const Icon = key === "senderAmount" ? ArrowDownLeft : ArrowUpRight;
              return (
                <label key={key}>
                  <span>
                    {amount && (
                      <Icon
                        aria-hidden
                        className={key === "senderAmount" ? "counter-in" : "counter-out"}
                      />
                    )}
                    {copy[key]}
                  </span>
                  <input
                    dir={amount ? "ltr" : "auto"}
                    maxLength={amount ? 20 : 48}
                    inputMode={amount ? "decimal" : "text"}
                    value={fields[key]}
                    onChange={(event) => change(key, event.target.value)}
                    onFocus={(event) => event.target.select()}
                    aria-invalid={invalid === key}
                    aria-describedby={invalid === key ? "counter-error" : undefined}
                  />
                </label>
              );
            })}
          </div>
          {error && (
            <p className="counter-error" id="counter-error" role="alert">
              {copy.errors[error]}
            </p>
          )}
          <div className="counter-pair counter-total">
            <span>{copy.commission}</span>
            <output dir="ltr" aria-label={copy.commission}>
              {error ? "—" : figures.format(result.amounts.commission / 100)}
              <span className="sr-only"> {fields.currency}</span>
            </output>
            <SelectField
              aria-label={copy.currency}
              value={fields.currency}
              options={currencyOptions}
              onValueChange={(code) => change("currency", code)}
            />
          </div>
          <button type="submit" className="market-download">
            <ReceiptText aria-hidden />
            {copy.preview}
          </button>
          <p className="counter-note">{copy.sample}</p>
        </form>
      )}
    </section>
  );
}

export function Hawala() {
  const { lang } = useI18n();
  return (
    <ProductLanding product="hawala" copy={counterCopy[lang]}>
      <Counter />
    </ProductLanding>
  );
}
