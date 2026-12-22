import { useRef, useState } from "react";
import { SelectField } from "../../components/ui/select-field";
import { useI18n, type Lang } from "../../lib/i18n";
import { BILL_MESSAGE_MAX, defaultBillTemplate, type BillLanguage } from "../../lib/mobile-domain";
import {
  customerChangesCurrent,
  resolveBillLanguage,
  sameBillSettings,
  validBillMessage,
  webBillSettings,
  type CustomerLanguageChange,
  type WebBillSettings,
  type WebBillSettingsUpdate,
} from "../../lib/web-bill-settings";
import type { WebLedger } from "../../lib/web-ledger";
import { billLanguageOptions } from "./BillLanguageDialog";
import { CustomerBillLanguages } from "./CustomerBillLanguages";
import { whatsAppReminderBody } from "./whatsapp-message";

const copy = {
  en: {
    title: "Bills",
    links: "Send bill links",
    privacy:
      "Anyone with the link can see the bill, entry notes and any included files. Turning this off stops new links. Existing links stay active.",
    language: "Bill and reminder language",
    auto: "Use app language",
    ask: "Ask each time",
    byCustomer: "Language by customer",
    edit: "Edit message in",
    message: "Default WhatsApp message",
    help: "Insert details below. Balances appear at the end if you leave them out.",
    name: "Customer name",
    kaata: "Kaata name",
    balances: "Balances",
    preview: "Example message",
    invalid: "Enter a message of up to 1,000 characters or restore the default.",
    restore: "Restore default",
    save: "Save bill settings",
    saving: "Saving…",
    saved: "Bill settings saved.",
    failed: "Could not save bill settings. Try again.",
    stale: "Bill settings changed on another device.",
    reload: "Load latest settings",
  },
  fa: {
    title: "بیل‌ها",
    links: "ارسال لینک بیل",
    privacy:
      "هر کسی که لینک را داشته باشد می‌تواند بیل، یادداشت‌های ثبت و پیوست‌های شامل آن را ببیند. با خاموش کردن این گزینه، لینک تازه ساخته نمی‌شود و لینک‌های قبلی فعال می‌مانند.",
    language: "زبان بیل و یادآوری",
    auto: "زبان برنامه",
    ask: "هر بار بپرس",
    byCustomer: "زبان هر مشتری",
    edit: "زبان پیام برای ویرایش",
    message: "پیام پیش‌فرض واتساپ",
    help: "جزئیات را از پایین بیفزایید. اگر بیلانس‌ها را نگذارید، در پایان پیام می‌آیند.",
    name: "نام مشتری",
    kaata: "نام کاتا",
    balances: "بیلانس‌ها",
    preview: "نمونهٔ پیام",
    invalid: "پیامی تا ۱۰۰۰ نویسه وارد کنید یا متن اصلی را بازگردانید.",
    restore: "بازگرداندن متن اصلی",
    save: "ذخیره تنظیمات بیل",
    saving: "در حال ذخیره…",
    saved: "تنظیمات بیل ذخیره شد.",
    failed: "تنظیمات بیل ذخیره نشد. دوباره کوشش کنید.",
    stale: "تنظیمات بیل در دستگاه دیگری تغییر کرده است.",
    reload: "بارگذاری آخرین تنظیمات",
  },
  ps: {
    title: "بلونه",
    links: "د بشپړ حساب لینک",
    privacy:
      "هر څوک چې لینک ولري، بل، د ثبت یادښتونه او ورسره شریکې شوې ضمیمې لیدلی شي. په بندولو سره یې نوي لینکونه نه جوړېږي او پخواني لینکونه فعال پاتې کېږي.",
    language: "د بل او یادونې ژبه",
    auto: "د اپلېکېشن ژبه",
    ask: "هر ځل وپوښته",
    byCustomer: "د هر پېرېدونکي ژبه",
    edit: "د سمولو لپاره د پیغام ژبه",
    message: "د واټساپ اصلي پیغام",
    help: "لاندې معلومات ورزیات کړئ. که بیلانسونه پرېږدئ، د پیغام په پای کې راځي.",
    name: "د پېرېدونکي نوم",
    kaata: "د کاټې نوم",
    balances: "بیلانسونه",
    preview: "د پیغام بېلګه",
    invalid: "تر ۱۰۰۰ تورو پورې پیغام ولیکئ یا اصلي متن بېرته راوړئ.",
    restore: "اصلي متن بېرته راوړئ",
    save: "د بل تنظیمات خوندي کړئ",
    saving: "خوندي کېږي…",
    saved: "د بل تنظیمات خوندي شول.",
    failed: "د بل تنظیمات خوندي نشول. بیا هڅه وکړئ.",
    stale: "د بل تنظیمات په بل وسیله بدل شوي.",
    reload: "وروستي تنظیمات راواخلئ",
  },
};

type Draft = { base: WebBillSettings; value: WebBillSettings };

export function BillSettings({
  ledger,
  disabled,
  saving,
  onSave,
  inline = false,
}: {
  ledger: WebLedger;
  disabled: boolean;
  saving: boolean;
  onSave: (value: WebBillSettingsUpdate) => Promise<void>;
  inline?: boolean;
}) {
  const { lang } = useI18n();
  const c = copy[lang];
  const [draft, setDraft] = useState<Draft | null>(null);
  const [customerChanges, setCustomerChanges] = useState<CustomerLanguageChange[]>([]);
  const [showCustomers, setShowCustomers] = useState(false);
  const [notice, setNotice] = useState<"stale" | "saved" | "failed" | null>(null);
  const [editing, setEditing] = useState<Lang | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const saved = webBillSettings(ledger);
  const initial = {
    ...saved,
    messages: {
      en: saved.messages.en || defaultBillTemplate("en"),
      fa: saved.messages.fa || defaultBillTemplate("fa"),
      ps: saved.messages.ps || defaultBillTemplate("ps"),
    },
  };
  const value = draft?.value ?? initial;
  const language = editing ?? resolveBillLanguage(value.language, lang) ?? lang;
  const message = value.messages[language];
  const length = [...message].length;
  const invalid = !validBillMessage(message);
  const preview =
    !invalid &&
    whatsAppReminderBody({
      lang: language,
      person: { name: language === "en" ? "Ahmad" : "احمد", phone_e164: null },
      shop: ledger.name,
      balances: [{ currency: ledger.default_entry_currency, balance: 100000n }],
      template: message,
    });
  const dirty = !!draft || customerChanges.length > 0;
  const stale =
    notice === "stale" ||
    (!!draft && !sameBillSettings(draft.base, saved)) ||
    !customerChangesCurrent(ledger, customerChanges);
  const blocked = disabled || stale || saving;
  const dir = lang === "en" ? "ltr" : "rtl";

  function change(next: WebBillSettings) {
    setDraft(sameBillSettings(next, initial) ? null : { base: draft?.base ?? saved, value: next });
    setNotice(null);
  }
  function changeMessage(text: string) {
    // Keep the active draft visible even if the app language changes.
    setEditing(language);
    change({ ...value, messages: { ...value.messages, [language]: text } });
  }
  function insert(token: string) {
    const area = field.current;
    if (!area) return;
    area.focus();
    area.setRangeText(`{${token}}`, area.selectionStart, area.selectionEnd, "end");
    changeMessage(area.value);
  }

  const form = (
    <form
      className={inline ? "settings-card-stack vault-settings-bills" : "mt-3 grid gap-3"}
      onSubmit={async (event) => {
        event.preventDefault();
        if (!dirty || blocked || !Object.values(value.messages).every(validBillMessage)) return;
        setNotice(null);
        try {
          await onSave({ ...(draft ? value : saved), customerChanges });
          setDraft(null);
          setCustomerChanges([]);
          setNotice("saved");
        } catch (error) {
          setNotice(
            error instanceof Error && "code" in error && error.code === "stale_bills"
              ? "stale"
              : "failed",
          );
        }
      }}
    >
      <section className={inline ? "settings-card" : "contents"}>
        <div className={inline ? "settings-card-body" : "contents"}>
          <label>
            <span className="flex items-center gap-2">
              <input
                type="checkbox"
                className="size-4 shrink-0 accent-black"
                checked={value.linksEnabled}
                disabled={blocked}
                onChange={(event) => change({ ...value, linksEnabled: event.target.checked })}
              />
              <span className={inline ? "vault-settings-field-title" : undefined}>{c.links}</span>
            </span>
            <small>{c.privacy}</small>
          </label>
        </div>
      </section>
      <section className={inline ? "settings-card" : "contents"}>
        <div className={inline ? "settings-card-body vault-settings-bill-language" : "contents"}>
          <label>
            <span className={inline ? "vault-settings-field-title" : undefined}>{c.language}</span>
            <SelectField
              dir={dir}
              aria-label={c.language}
              value={value.language}
              disabled={blocked || invalid}
              onValueChange={(language) => {
                setEditing(null);
                change({ ...value, language: language as BillLanguage });
              }}
              options={[
                { value: "auto", label: c.auto },
                { value: "ask", label: c.ask },
                ...billLanguageOptions,
              ]}
            />
          </label>
          {ledger.can_manage_customer_bill_languages === true && (
            <details
              className="min-w-0 rounded-lg border border-neutral-200 p-3 text-xs"
              onToggle={(event) => setShowCustomers(event.currentTarget.open)}
            >
              <summary className="cursor-pointer font-medium">{c.byCustomer}</summary>
              {showCustomers && (
                <CustomerBillLanguages
                  ledger={ledger}
                  disabled={blocked}
                  changes={customerChanges}
                  label={c.byCustomer}
                  ask={c.ask}
                  onChange={(next) => {
                    setCustomerChanges(next);
                    setNotice(null);
                  }}
                />
              )}
            </details>
          )}
        </div>
      </section>
      <section className={inline ? "settings-card" : "contents"}>
        <div className={inline ? "settings-card-body vault-settings-bill-message" : "contents"}>
          {inline && <h2>{c.message}</h2>}
          <div
            role="group"
            aria-label={c.edit}
            className={inline ? "vault-settings-message-language" : "grid grid-cols-3 gap-2"}
          >
            <span className={inline ? "text-xs font-medium" : "col-span-3 text-xs font-medium"}>
              {c.edit}
            </span>
            <div className={inline ? "report-segments" : "contents"}>
              {billLanguageOptions.map(({ value, label }) => (
                <button
                  key={value}
                  type="button"
                  lang={value}
                  className={
                    inline
                      ? undefined
                      : language === value
                        ? "workspace-button primary"
                        : "workspace-button"
                  }
                  disabled={invalid}
                  aria-pressed={language === value}
                  onClick={() => setEditing(value)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <label>
            <span className={inline ? "sr-only" : undefined}>{c.message}</span>
            <textarea
              key={language}
              ref={field}
              dir="auto"
              lang={language}
              rows={5}
              disabled={blocked}
              value={message}
              aria-invalid={invalid}
              onChange={(event) => changeMessage(event.target.value)}
            />
            {invalid ? (
              <span role="alert" className="text-red-700">
                {c.invalid}
              </span>
            ) : (
              <small>{c.help}</small>
            )}
          </label>
          <div className="flex flex-wrap gap-1">
            {(["name", "kaata", "balances"] as const).map((token) => (
              <button
                type="button"
                key={token}
                className="rounded-full border border-neutral-200 px-2 py-1 text-xs hover:bg-neutral-50"
                disabled={blocked || length > BILL_MESSAGE_MAX}
                onClick={() => insert(token)}
              >
                + {c[token]}
              </button>
            ))}
          </div>
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              className="workspace-inline-link disabled:opacity-40"
              disabled={blocked || message === defaultBillTemplate(language)}
              onClick={() => changeMessage(defaultBillTemplate(language))}
            >
              {c.restore}
            </button>
            <span
              dir="ltr"
              className={invalid ? "text-xs text-red-700" : "text-xs text-neutral-500"}
            >
              {length}/{BILL_MESSAGE_MAX}
            </span>
          </div>
          {preview && (
            <details className="rounded-lg bg-neutral-50 p-3 text-xs">
              <summary className="cursor-pointer font-medium">{c.preview}</summary>
              <p
                lang={language}
                dir="auto"
                className="mt-2 break-words whitespace-pre-wrap leading-relaxed"
              >
                {preview}
              </p>
            </details>
          )}
        </div>
      </section>
      <div
        className={
          inline
            ? "settings-card-footer vault-settings-bill-actions" +
              (dirty ? " vault-settings-bill-actions-dirty" : "")
            : "contents"
        }
      >
        {stale && !saving ? (
          <>
            <p role="alert" className="workspace-form-error">
              {c.stale}
            </p>
            <button
              type="button"
              className="workspace-inline-link justify-self-start"
              onClick={() => {
                setDraft(null);
                setCustomerChanges([]);
                setNotice(null);
              }}
            >
              {c.reload}
            </button>
          </>
        ) : (
          <>
            {notice === "saved" && (
              <p role="status" className="workspace-dialog-description">
                {c.saved}
              </p>
            )}
            {notice === "failed" && (
              <p role="alert" className="workspace-form-error">
                {c.failed}
              </p>
            )}
            <button
              type="submit"
              className={`workspace-button primary justify-self-end${!inline && customerChanges.length ? " sticky bottom-0" : ""}`}
              disabled={!dirty || blocked || invalid}
            >
              {saving ? c.saving : c.save}
            </button>
          </>
        )}
      </div>
    </form>
  );
  return inline ? (
    form
  ) : (
    <details className="mt-5 border-t border-neutral-200 pt-4">
      <summary className="cursor-pointer text-sm font-semibold">{c.title}</summary>
      {form}
    </details>
  );
}
