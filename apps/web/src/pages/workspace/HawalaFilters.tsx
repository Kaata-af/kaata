import { X } from "lucide-react";
import { SelectField } from "../../components/ui/select-field";
import { useI18n } from "../../lib/i18n";
import { hawalaCopy } from "../../lib/mobile-domain";
import { workspaceCopy } from "./copy";
import type { JournalFilters } from "./hawala-journal-model";
import { ReportSearch } from "./ReportControls";
import { transactionsCopy } from "./transactions-copy";

export const journalCopy = {
  en: {
    routes: "Routes",
    sort: "Sort hawalas",
    recent: "Recent activity",
    oldest: "Oldest first",
    number: "Highest number",
    currencies: "All currencies",
    actions: "Share",
  },
  fa: {
    routes: "مسیرها",
    sort: "ترتیب حواله‌ها",
    recent: "فعالیت اخیر",
    oldest: "قدیمی‌ترین اول",
    number: "بالاترین نمبر",
    currencies: "تمام واحدهای پول",
    actions: "ارسال",
  },
  ps: {
    routes: "لارې",
    sort: "د حوالو ترتیب",
    recent: "وروستی فعالیت",
    oldest: "لومړی پخوانۍ",
    number: "تر ټولو لوړه شمېره",
    currencies: "ټول اسعار",
    actions: "شریکول",
  },
};

type Props = {
  filters: JournalFilters;
  cashbook?: boolean;
  currencies: string[];
  today: string;
  update: (values: Partial<JournalFilters>) => void;
  reset: () => void;
};

export function HawalaFilters({
  filters,
  currencies,
  today,
  update,
  reset,
  cashbook = false,
}: Props) {
  const { lang, isRTL } = useI18n();
  const t = hawalaCopy[lang];
  const labels = journalCopy[lang];
  const dates = transactionsCopy[lang];
  const dir = isRTL ? "rtl" : "ltr";
  const { query, direction, method, period, order, currency } = filters;
  return (
    <div className="report-toolbar hawala-filters">
      <ReportSearch label={t.search} value={query} onChange={(query) => update({ query })} />
      <div className="report-segments" role="group" aria-label={t.direction}>
        {(["all", "sent", "received"] as const).map((key) => (
          <button
            type="button"
            key={key}
            aria-pressed={direction === key}
            onClick={() => update({ direction: key })}
          >
            {t[key]}
          </button>
        ))}
      </div>
      <SelectField
        aria-label={t.settlement}
        dir={dir}
        value={method}
        onValueChange={(value) => update({ method: value as JournalFilters["method"] })}
        options={[
          { value: "all", label: t.allMethods },
          { value: "cash", label: t.cashOnly },
          ...(!cashbook ? [{ value: "ledger", label: t.ledgerOnly }] : []),
          { value: "mixed", label: t.mixed },
        ]}
      />
      <SelectField
        aria-label={labels.sort}
        dir={dir}
        value={order}
        onValueChange={(value) => update({ order: value as JournalFilters["order"] })}
        options={(["recent", "oldest", "number"] as const).map((value) => ({
          value,
          label: labels[value],
        }))}
      />
      <SelectField
        aria-label={dates.period}
        dir={dir}
        value={period}
        onValueChange={(value) =>
          update({
            period: value as JournalFilters["period"],
            ...(value === "custom" && !filters.from && !filters.to && { from: today, to: today }),
          })
        }
        options={[
          { value: "all", label: dates.all },
          { value: "today", label: workspaceCopy[lang].today },
          { value: "month", label: dates.month },
          { value: "custom", label: dates.custom },
        ]}
      />
      {currencies.length > 1 && (
        <SelectField
          aria-label={t.currency}
          dir={dir}
          value={currency}
          onValueChange={(currency) => update({ currency })}
          options={[
            { value: "", label: labels.currencies },
            ...currencies.map((value) => ({ value, label: value })),
          ]}
        />
      )}
      {(direction !== "all" || method !== "all" || period !== "all" || currency) && (
        <button
          type="button"
          className="workspace-icon-button hawala-reset"
          title={dates.clear}
          aria-label={dates.clear}
          onClick={reset}
        >
          <X />
        </button>
      )}
      {period === "custom" && (
        <div className="hawala-range">
          {(["from", "to"] as const).map((key) => (
            <label key={key}>
              {dates[key]}
              <input
                type="date"
                dir="ltr"
                min="1900-01-01"
                max="9999-12-31"
                value={filters[key]}
                onChange={(e) => update({ [key]: e.target.value })}
              />
            </label>
          ))}
        </div>
      )}
    </div>
  );
}
