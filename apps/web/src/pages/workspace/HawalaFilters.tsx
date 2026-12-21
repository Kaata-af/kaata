import { useId, useState } from "react";
import { CalendarDays, ListFilter, X } from "lucide-react";
import { SelectField } from "../../components/ui/select-field";
import { useI18n } from "../../lib/i18n";
import { hawalaCopy } from "../../lib/mobile-domain";
import { workspaceCopy } from "./copy";
import { validHawalaDay, type JournalFilters } from "./hawala-journal-model";
import { ReportSearch } from "./ReportControls";
import { transactionsCopy } from "./transactions-copy";
import { HawalaDateField } from "./HawalaDateField";

export const journalCopy = {
  en: {
    routes: "Routes",
    sort: "Sort hawalas",
    recent: "Recent activity",
    oldest: "Oldest first",
    number: "Highest number",
    currencies: "All currencies",
    actions: "Actions",
    filters: "Filters",
    reference: "Reference",
    transfers: "Transfers",
  },
  fa: {
    routes: "مسیرها",
    sort: "ترتیب حواله‌ها",
    recent: "فعالیت اخیر",
    oldest: "قدیمی‌ترین اول",
    number: "بالاترین نمبر",
    currencies: "تمام واحدهای پول",
    actions: "عملیات",
    filters: "فیلترها",
    reference: "نمبر حواله",
    transfers: "حواله‌ها",
  },
  ps: {
    routes: "لارې",
    sort: "د حوالو ترتیب",
    recent: "وروستی فعالیت",
    oldest: "لومړی پخوانۍ",
    number: "تر ټولو لوړه شمېره",
    currencies: "ټول اسعار",
    actions: "کړنې",
    filters: "چاڼګرونه",
    reference: "د حوالې شمېره",
    transfers: "حوالې",
  },
};

type Props = {
  filters: JournalFilters;
  cashbook?: boolean;
  calendarChanged?: boolean;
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
  calendarChanged = false,
}: Props) {
  const { lang, isRTL } = useI18n();
  const t = hawalaCopy[lang];
  const labels = journalCopy[lang];
  const dates = transactionsCopy[lang];
  const dir = isRTL ? "rtl" : "ltr";
  const [expanded, setExpanded] = useState(false);
  const filterID = useId();
  const {
    query,
    direction,
    method,
    period,
    order,
    currency,
    calendar = lang === "en" ? "miladi" : "shamsi",
  } = filters;
  const extraCount =
    Number(method !== "all") +
    Number(!!currency) +
    Number(order !== "recent") +
    Number(calendarChanged);
  const canClear = !!(query || direction !== "all" || period !== "all" || extraCount);
  return (
    <div className="hawala-filters">
      <div className="report-toolbar hawala-filter-bar">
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
        <ReportSearch label={t.search} value={query} onChange={(query) => update({ query })} />
        <SelectField
          leadingIcon={<CalendarDays />}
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
        <button
          type="button"
          className="workspace-button hawala-filter-toggle"
          aria-expanded={expanded}
          aria-controls={filterID}
          onClick={() => setExpanded(!expanded)}
        >
          <ListFilter />
          {labels.filters}
          {extraCount > 0 && <span className="hawala-count">{extraCount}</span>}
        </button>
        {canClear && (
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
      </div>
      <div className="hawala-filter-options" id={filterID} hidden={!expanded}>
        <label>
          {t.settlement}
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
        </label>
        <label>
          {labels.sort}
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
        </label>
        <label>
          {t.calendar}
          <SelectField
            aria-label={t.calendar}
            value={calendar}
            dir={dir}
            onValueChange={(value) =>
              update({
                calendar: value as JournalFilters["calendar"],
                ...(period === "custom" && {
                  from: validHawalaDay(filters.from, today) ? filters.from : today,
                  to: validHawalaDay(filters.to, today) ? filters.to : today,
                }),
              })
            }
            options={[
              { value: "shamsi", label: t.shamsi },
              { value: "miladi", label: t.miladi },
            ]}
          />
        </label>
        {currencies.length > 1 && (
          <label>
            {t.currency}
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
          </label>
        )}
      </div>
      {period === "custom" && (
        <div className="hawala-range">
          {(["from", "to"] as const).map((key) => (
            <HawalaDateField
              key={key}
              calendar={calendar}
              label={dates[key]}
              value={filters[key]}
              today={today}
              onChange={(value) => update({ [key]: value })}
            />
          ))}
        </div>
      )}
    </div>
  );
}
