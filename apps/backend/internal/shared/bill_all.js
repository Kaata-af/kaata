// All currencies of a bill together: every tally in one list, and what the
// balances come to in one currency at today's rates. Nothing here changes an
// amount of the bill. An estimate only stands beside it.
//
// Like bill-motion.js this file exists twice with the same text. The other one
// is apps/backend/internal/shared/bill_all.js, which the page on kaata.af holds
// as a plain <script>. Comments stay on lines of their own, and nothing is
// imported.

// `books` has each currency's tallies: `current` is what the bill shows of it,
// `all` has the settled ones too. A closed list goes by date, like the list of
// one currency. An open one goes by when a tally was recorded, because the
// lines that rule off settled tallies stand in that order.
export function mergeTallies(books, open) {
  const items = [];
  books.forEach((book, from) => {
    (open ? book.all : book.current).forEach((row, place) => {
      const settled = book.boundary != null && row.at <= book.boundary;
      const at = open ? row.at : row.entry.date;
      items.push({ kind: "entry", from, place, at, row, settled });
    });
    if (open) book.boundaries.forEach((at) => items.push({ kind: "marker", from, place: -1, at }));
  });
  items.sort((a, b) => b.at - a.at || a.from - b.from || a.place - b.place);
  // A line without older tallies of its currency rules off nothing, and two in
  // a row say the same thing.
  const last = {};
  const ruled = {};
  items.forEach((item, index) => {
    if (item.kind === "entry") last[item.from] = index;
  });
  return items.filter((item, index) => {
    const kept = item.kind === "entry" || (index < last[item.from] && !ruled[item.from]);
    ruled[item.from] = item.kind === "marker";
    return kept;
  });
}

// `rates` is the answer of GET /v1/shared/rates: what `count` of `unit` come to
// in `other`. The price is used as it is written, so anyone can check the sum.
function rateOf(from, to, rates) {
  return rates.find(
    (rate) =>
      (rate.unit === from && rate.other === to) || (rate.unit === to && rate.other === from),
  );
}
function converted(amount, from, rate) {
  const price = Number(rate.price);
  return from === rate.unit ? (amount * price) / rate.count : (amount * rate.count) / price;
}
// Cents say nothing beside thousands. A half goes away from zero, also one that
// the computer holds as 0.4999…, so a calculator gives the same.
function rounded(amount, whole) {
  const steps = whole ? 1 : 100;
  const size = Math.round(Number((Math.abs(amount) * steps).toPrecision(14))) / steps;
  return amount < 0 ? -size : size;
}

/** One amount in another currency, or null when nothing useful can be said. */
export function aboutAmount(amount, from, to, rates) {
  const rate = from !== to && rateOf(from, to, rates);
  if (!rate) return null;
  const value = converted(amount, from, rate);
  return rounded(value, Math.abs(value) >= 1000) || null;
}

// Every balance in one currency. The sum is made of the parts as they are
// shown. A currency without a rate stays out of it, and `without` names it. One
// with nothing left is named only when there is no estimate at all to show.
export function aboutTotal(balances, to, rates) {
  const used = [];
  const without = [];
  const idle = [];
  const exact = balances.map(({ code, balance }) => {
    if (code === to) return balance;
    const rate = rateOf(code, to, rates);
    if (!rate) {
      (balance ? without : idle).push(code);
      return null;
    }
    used.push(rate);
    return converted(balance, code, rate);
  });
  const whole = exact.some((amount) => Math.abs(amount || 0) >= 1000);
  const parts = exact.map((amount) => (amount === null ? null : rounded(amount, whole)));
  const sum = rounded(
    parts.reduce((total, part) => total + (part || 0), 0),
    whole,
  );
  return { parts, sum, used, without: used.length ? without : without.concat(idle) };
}

/** The rates in an answer that can be used. Others are left out. */
export function readRates(answer) {
  return answer.rates.filter(
    ({ unit, other, count, price }) => unit && other && count > 0 && Number(price) > 0,
  );
}

/** Rates of one source and one minute stand together, so both are said once. */
export function bySource(rates) {
  const groups = [];
  rates.forEach((rate) => {
    const minute = Math.floor(rate.at / 6e4);
    const same = groups.find((one) => one.source === rate.source && one.minute === minute);
    if (same) same.rates.push(rate);
    else groups.push({ source: rate.source, at: rate.at, minute, rates: [rate] });
  });
  return groups;
}

/** A price as people write it, with Latin digits. */
export function priceText(price) {
  const number = Number(price);
  return number.toLocaleString("en-US", {
    minimumFractionDigits: number < 1000 && number % 1 ? 2 : 0,
    maximumFractionDigits: 12,
  });
}

/** How many days ago a time was: 0 is today and 1 is yesterday. */
export function daysAgo(time, now) {
  const day = (at) => {
    const date = new Date(at);
    return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 864e5;
  };
  return day(now) - day(time);
}
