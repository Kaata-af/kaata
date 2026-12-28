import { useMemo, useState } from "react";
import { SelectField } from "../../components/ui/select-field";
import { useI18n } from "../../lib/i18n";
import { webCustomerNumbersAvailable } from "../../lib/web-customer-numbers";
import { customerContact } from "./CustomerNumber";
import {
  billLanguageCustomer,
  isCustomerLanguage,
  MAX_CUSTOMER_LANGUAGE_CHANGES,
  type CustomerLanguageChange,
} from "../../lib/web-bill-settings";
import type { WebLedger, WebPerson } from "../../lib/web-ledger";
import { billLanguageOptions } from "./BillLanguageDialog";
import { workspaceCopy } from "./copy";
import { peopleInView } from "./model";

const copy = {
  en: {
    hint: "Choose a different language for a customer’s bills and WhatsApp reminders.",
    inherit: "Kaata default",
    previous: "Previous",
    next: "Next",
    limit: "Save your changes before editing more customers.",
  },
  fa: {
    hint: "برای بیل‌ها و یادآوری‌های واتساپ هر مشتری زبان جداگانه انتخاب کنید.",
    inherit: "پیش‌فرض کاتا",
    previous: "قبلی",
    next: "بعدی",
    limit: "پیش از ویرایش مشتریان بیشتر، تغییرات را ذخیره کنید.",
  },
  ps: {
    hint: "د هر پېرودونکي د بلونو او واټساپ یادونو لپاره جلا ژبه وټاکئ.",
    inherit: "د کاټې اصلي ټاکنه",
    previous: "مخکینی",
    next: "بل",
    limit: "د نورو پېرودونکو له سمولو مخکې بدلونونه خوندي کړئ.",
  },
};

const PAGE_SIZE = 5;

export function CustomerBillLanguages({
  ledger,
  changes,
  disabled,
  label,
  ask,
  onChange,
}: {
  ledger: WebLedger;
  changes: CustomerLanguageChange[];
  disabled: boolean;
  label: string;
  ask: string;
  onChange: (changes: CustomerLanguageChange[]) => void;
}) {
  const { lang } = useI18n();
  const showNumbers = webCustomerNumbersAvailable(ledger);
  const c = copy[lang];
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const people = useMemo(() => {
    const customers = new Map<string, WebPerson>();
    for (const person of ledger.people) {
      if (billLanguageCustomer(person)) customers.set(person.user_id, person);
    }
    return [...customers.values()];
  }, [ledger.people]);
  const rows = useMemo(
    () =>
      peopleInView(people, new Map(), query, "all", lang, {
        sort: "name_asc",
        showNumbers,
        prefer: (person) => !!person.bill_language,
      }),
    [people, query, lang, showNumbers],
  );

  const current = Math.min(page, Math.max(0, Math.ceil(rows.length / PAGE_SIZE) - 1));
  const offset = current * PAGE_SIZE;
  const limit = changes.length >= MAX_CUSTOMER_LANGUAGE_CHANGES;
  return (
    <div className="grid min-w-0 gap-2">
      <p className="leading-relaxed text-[color:var(--neutral-600)]">{c.hint}</p>
      {(people.length > PAGE_SIZE || query) && (
        <label>
          <input
            type="search"
            aria-label={workspaceCopy[lang].search}
            placeholder={workspaceCopy[lang].search}
            value={query}
            data-latin-digits={showNumbers || undefined}
            onChange={(event) => {
              setQuery(event.target.value);
              setPage(0);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.preventDefault();
            }}
          />
        </label>
      )}
      {rows.slice(offset, offset + PAGE_SIZE).map((person) => {
        const pending = changes.find((item) => item.userID === person.user_id);
        const previous = person.bill_language ?? "default";
        return (
          <div
            key={person.user_id}
            className="flex min-w-0 flex-wrap items-center justify-between gap-2 border-t border-[color:var(--neutral-100)] pt-2"
          >
            <span className="grid min-w-0 flex-1 basis-20 gap-0.5">
              <bdi className="break-words font-medium">{person.name}</bdi>
              {customerContact(person, showNumbers) && (
                <bdi dir="ltr" className="break-all text-xs text-muted-foreground">
                  {customerContact(person, showNumbers)}
                </bdi>
              )}
            </span>
            <SelectField
              className="w-40 max-w-full"
              dir={lang === "en" ? "ltr" : "rtl"}
              aria-label={[label, person.name, customerContact(person, showNumbers)].filter(Boolean).join(" · ")}
              value={pending?.language ?? previous}
              disabled={disabled || (limit && !pending)}
              onValueChange={(language) => {
                if (language !== "default" && !isCustomerLanguage(language)) return;
                const next = changes.filter((item) => item.userID !== person.user_id);
                if (language !== previous)
                  next.push({
                    userID: person.user_id,
                    relationshipID: person.relationship_id,
                    previous,
                    language,
                  });
                onChange(next);
              }}
              options={[
                { value: "default", label: c.inherit },
                { value: "ask", label: ask },
                ...billLanguageOptions,
              ]}
            />
          </div>
        );
      })}
      {!rows.length && <span role="status">{workspaceCopy[lang].noResults}</span>}
      {rows.length > PAGE_SIZE && (
        <div className="flex items-center justify-between gap-2">
          <button
            className="workspace-inline-link disabled:opacity-40"
            type="button"
            disabled={!current}
            onClick={() => setPage(current - 1)}
          >
            {c.previous}
          </button>
          <bdi dir="ltr" role="status">
            {offset + 1}–{Math.min(offset + PAGE_SIZE, rows.length)} / {rows.length}
          </bdi>
          <button
            className="workspace-inline-link disabled:opacity-40"
            type="button"
            disabled={offset + PAGE_SIZE >= rows.length}
            onClick={() => setPage(current + 1)}
          >
            {c.next}
          </button>
        </div>
      )}
      {limit && <span role="status">{c.limit}</span>}
    </div>
  );
}
