import { onlyUnusedInvitations, type WebLedger, type WebVault } from "../../lib/web-ledger";
import { limitedWebBook, webBookScope } from "../../lib/web-visibility";
import { balanceMap, ledgerCurrencies, localDateValue, minorUnits, totals } from "./model";

export const dashboardCopy = {
  en: {
    title: "Dashboard",
    all: "All my Kaatas",
    current: "This Kaata",
    week: "Private tallies · Last 7 days",
    help: "Excludes transfers and shared accounts. Select a day to see amounts.",
    noActivity: "No private tallies in this currency in the last seven days.",
    byBook: "Balances by Kaata",
    eligible: "Includes active Kaatas with full access.",
  },
  fa: {
    title: "داشبورد",
    all: "همهٔ کاتاهای من",
    current: "این کاتا",
    week: "ثبت‌های شخصی · ۷ روز گذشته",
    help: "انتقالات و حساب‌های مشترک شامل نیست. برای دیدن مبلغ، روز را انتخاب کنید.",
    noActivity: "در هفت روز گذشته به این واحد پول ثبت شخصی ندارید.",
    byBook: "بیلانس به تفکیک کاتا",
    eligible: "کاتاهای فعال با دسترسی کامل را شامل می‌شود.",
  },
  ps: {
    title: "ډشبورډ",
    all: "زما ټولې کاټې",
    current: "دا کاټه",
    week: "شخصي ثبتونه · وروستۍ ۷ ورځې",
    help: "لېږدونه او ګډ حسابونه پکې نشته. د اندازې لیدلو لپاره ورځ وټاکئ.",
    noActivity: "په تېرو اوو ورځو کې په دې پیسو شخصي ثبتونه نشته.",
    byBook: "د هرې کاټې بیلانس",
    eligible: "هغه فعالې کاټې پکې دي چې بشپړ لاسرسی ورته لرئ.",
  },
};

export function dashboardBooks(
  books: readonly WebVault[],
  active: string,
  combined: boolean,
  gold: boolean,
) {
  return books.filter(
    (book) =>
      book.archived_at_ms == null &&
      !limitedWebBook(book) &&
      (book.vault_id === active || (gold && combined)),
  );
}

export function dashboardDays(today: string) {
  return Array.from({ length: 7 }, (_, index) => {
    const date = new Date(today + "T12:00:00");
    date.setDate(date.getDate() + index - 6);
    return localDateValue(date.getTime());
  });
}

export function dashboardBook(book: WebVault, ledger: WebLedger, today: string) {
  if (
    book.archived_at_ms != null ||
    ledger.archived_at_ms != null ||
    limitedWebBook(book) ||
    webBookScope(book) !== webBookScope(ledger)
  )
    throw new Error("Dashboard access changed");
  const balances = balanceMap(ledger.entries, ledger.people);
  const outstanding = totals(ledger.people, balances, ledger.default_entry_currency);
  const dates = dashboardDays(today);
  const currencies = new Map(
    ledgerCurrencies(ledger).map((currency) => {
      const row = outstanding.find((item) => item.currency === currency);
      return [
        currency,
        {
          collect: row?.collect ?? 0n,
          pay: row?.pay ?? 0n,
          days: dates.map((date) => ({ date, gave: 0n, received: 0n })),
        },
      ];
    }),
  );
  // The ledger keeps private history in a separate list after any invitation,
  // even one cancelled before the other person joined. Use one source per customer.
  const ordinary = new Set<string>();
  const released = new Set<string>();
  for (const person of ledger.people) {
    if (person.archived_at != null) continue;
    if (onlyUnusedInvitations(person)) released.add(person.relationship_id);
    else if (!person.shared && person.read_only_reason !== "shared_tab")
      ordinary.add(person.relationship_id);
  }
  for (const [customers, entries] of [
    [ordinary, ledger.entries],
    [released, ledger.shared_private_entries ?? []],
  ] as const) {
    for (const entry of entries) {
      if (
        !customers.has(entry.relationship_id) ||
        entry.is_deleted ||
        entry.disputed_at != null ||
        entry.transfer_id ||
        entry.hawala_id
      )
        continue;
      const index = dates.indexOf(localDateValue(entry.created_at));
      if (index < 0) continue;
      const day = currencies.get(entry.currency)!.days[index];
      day[entry.type === "debt" ? "gave" : "received"] += minorUnits(String(entry.amount_afn));
    }
  }
  return {
    id: book.vault_id,
    name: book.name,
    incomplete: ledger.incomplete_people > 0,
    currencies,
  };
}

export type DashboardBook = ReturnType<typeof dashboardBook>;

export function dashboardTotals(books: readonly DashboardBook[], currency: string, today: string) {
  const days = dashboardDays(today).map((date) => ({ date, gave: 0n, received: 0n }));
  let collect = 0n;
  let pay = 0n;
  const rows = books.map((book) => {
    const values = book.currencies.get(currency);
    if (values) {
      collect += values.collect;
      pay += values.pay;
      values.days.forEach((day, index) => {
        days[index].gave += day.gave;
        days[index].received += day.received;
      });
    }
    return { id: book.id, name: book.name, collect: values?.collect ?? 0n, pay: values?.pay ?? 0n };
  });
  return { collect, pay, days, rows };
}
