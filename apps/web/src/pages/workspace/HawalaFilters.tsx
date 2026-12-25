import { SlidersHorizontal } from "lucide-react";
import { useI18n } from "../../lib/i18n";
import { hawalaCopy, hawalaDate } from "../../lib/mobile-domain";
import { workspaceCopy } from "./copy";
import { validHawalaDay, type JournalFilters } from "./hawala-journal-model";
import { HawalaDateField } from "./HawalaDateField";
import { FilterChip, FilterMenu, SearchField } from "./ListToolbar";
import { ActionMenu, MenuChoices } from "./MenuSheet";
import { transactionsCopy } from "./transactions-copy";

export const journalCopy = {
  en: {
    routes: "Routes",
    sort: "Sort hawalas",
    recent: "Recent activity",
    oldest: "Oldest first",
    number: "Highest number",
    currencies: "All currencies",
    display: "Order and calendar",
    found: "{count} found",
  },
  fa: {
    routes: "مسیرها",
    sort: "ترتیب حواله‌ها",
    recent: "فعالیت اخیر",
    oldest: "قدیمی‌ترین اول",
    number: "بالاترین نمبر",
    currencies: "تمام واحدهای پول",
    display: "ترتیب و تقویم",
    found: "{count} حواله پیدا شد",
  },
  ps: {
    routes: "لارې",
    sort: "د حوالو ترتیب",
    recent: "وروستی فعالیت",
    oldest: "لومړی پخوانۍ",
    number: "تر ټولو لوړه شمېره",
    currencies: "ټول اسعار",
    display: "ترتیب او جنتري",
    found: "{count} حوالې وموندل شوې",
  },
};

type Props = {
  filters: JournalFilters;
  // The Daybook lists only cash, and its own tabs take the place of ours.
  cashbook?: boolean;
  currencies: string[];
  today: string;
  found: number;
  invalid: boolean;
  update: (values: Partial<JournalFilters>) => void;
};

export function HawalaFilters({
  filters,
  currencies,
  today,
  found,
  invalid,
  update,
  cashbook = false,
}: Props) {
  const { lang } = useI18n();
  const t = hawalaCopy[lang];
  const labels = journalCopy[lang];
  const dates = transactionsCopy[lang];
  const {
    query,
    direction,
    method,
    period,
    from,
    to,
    order,
    currency,
    calendar = lang === "en" ? "miladi" : "shamsi",
  } = filters;
  const directions = { all: t.all, sent: t.sent, received: t.received };
  const methods = { all: t.allMethods, cash: t.cashOnly, ledger: t.ledgerOnly, mixed: t.mixed };
  const periods = {
    all: dates.all,
    today: workspaceCopy[lang].today,
    month: dates.month,
    custom: dates.custom,
  };
  const options = (values: Record<string, string>) =>
    Object.entries(values).map(([value, label]) => ({ value, label }));
  const day = (value: string) =>
    hawalaDate({ occurred_at_ms: new Date(value + "T12:00:00").getTime(), calendar }, lang);
  const chips: { label: string; clear: Partial<JournalFilters> }[] = [];
  if (cashbook && direction !== "all")
    chips.push({ label: directions[direction], clear: { direction: "all" } });
  if (period !== "all")
    chips.push({
      label:
        period !== "custom" || invalid
          ? periods[period]
          : from === to
            ? day(from)
            : day(from) + " – " + day(to),
      clear: { period: "all", from: "", to: "" },
    });
  if (method !== "all") chips.push({ label: methods[method], clear: { method: "all" } });
  if (currency) chips.push({ label: currency, clear: { currency: "" } });

  return (
    <header className="workspace-toolbar plain">
      {!cashbook && (
        <div className="workspace-segments" role="group" aria-label={t.direction}>
          {(["all", "sent", "received"] as const).map((key) => (
            <button
              type="button"
              key={key}
              aria-pressed={direction === key}
              onClick={() => update({ direction: key })}
            >
              {directions[key]}
            </button>
          ))}
        </div>
      )}
      <SearchField label={t.search} value={query} onChange={(query) => update({ query })} />
      <FilterMenu count={chips.length}>
        {(close) => {
          const choose = (values: Partial<JournalFilters>) => {
            update(values);
            close();
          };
          return (
            <>
              {cashbook && (
                <MenuChoices
                  title={t.direction}
                  value={direction}
                  options={options(directions)}
                  onChange={(value) => choose({ direction: value as JournalFilters["direction"] })}
                />
              )}
              <MenuChoices
                title={dates.period}
                value={period}
                options={options(periods)}
                onChange={(value) => {
                  update({
                    period: value as JournalFilters["period"],
                    ...(value === "custom" && !from && !to && { from: today, to: today }),
                  });
                  if (value !== "custom") close();
                }}
              />
              {period === "custom" && (
                <div className="nav-menu-dates hawala-range">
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
                  {invalid && (
                    <p className="nav-menu-error" role="alert">
                      {dates.invalidRange}
                    </p>
                  )}
                </div>
              )}
              <MenuChoices
                title={t.settlement}
                value={method}
                options={options(methods).filter(({ value }) => !cashbook || value !== "ledger")}
                onChange={(value) => choose({ method: value as JournalFilters["method"] })}
              />
              {currencies.length > 1 && (
                <MenuChoices
                  title={t.currency}
                  value={currency}
                  options={[
                    { value: "", label: labels.currencies },
                    ...currencies.map((value) => ({ value, label: value })),
                  ]}
                  onChange={(currency) => choose({ currency })}
                />
              )}
            </>
          );
        }}
      </FilterMenu>
      <ActionMenu
        className="workspace-more"
        label={labels.display}
        icon={<SlidersHorizontal aria-hidden="true" />}
      >
        {(close) => (
          <>
            <MenuChoices
              title={labels.sort}
              value={order}
              options={(["recent", "oldest", "number"] as const).map((value) => ({
                value,
                label: labels[value],
              }))}
              onChange={(value) => {
                update({ order: value as JournalFilters["order"] });
                close();
              }}
            />
            <MenuChoices
              title={t.calendar}
              value={calendar}
              options={(["shamsi", "miladi"] as const).map((value) => ({
                value,
                label: t[value],
              }))}
              onChange={(value) => {
                update({
                  calendar: value as JournalFilters["calendar"],
                  // A half-typed date can't be shown in the other calendar.
                  ...(period === "custom" && {
                    from: validHawalaDay(from, today) ? from : today,
                    to: validHawalaDay(to, today) ? to : today,
                  }),
                });
                close();
              }}
            />
          </>
        )}
      </ActionMenu>
      {(!!query || chips.length > 0) && (
        <div className="workspace-chips">
          <span role="status">{labels.found.replace("{count}", String(found))}</span>
          {chips.map(({ label, clear }) => (
            <FilterChip key={label} label={label} onClear={() => update(clear)} />
          ))}
          <button
            type="button"
            className="workspace-button ghost small"
            onClick={() => update(Object.assign({ query: "" }, ...chips.map((chip) => chip.clear)))}
          >
            {dates.clear}
          </button>
        </div>
      )}
    </header>
  );
}
