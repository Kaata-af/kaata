// All currencies of a bill together: every tally in one list, and what the
// balances come to in one currency at today's rates. Nothing here changes an
// amount of the bill. An estimate only stands beside it.
//
// Like bill-motion.js this file exists twice with the same text. The other one
// is apps/backend/internal/shared/bill_all.js, which the page on kaata.af holds
// as a plain <script>. Comments stay on lines of their own, and nothing is
// imported.

// Recording time determines which settlement covers a tally. Within each
// period show the business dates, even on bills sent by older phones.
export function mergeTallies(books, open) {
  const lists = books.map((book, from) => {
    const rows = (open ? book.all : book.current).map((row, place) => ({
      kind: "entry",
      from,
      place,
      at: row.entry.date,
      row,
      settled: book.boundary != null && row.at <= book.boundary,
    }));
    const newest = (a, b) => b.at - a.at || a.place - b.place;
    if (!open || !book.boundaries.length) return rows.sort(newest);
    rows.sort((a, b) => b.row.at - a.row.at);
    const list = [];
    let start = 0;
    for (const at of [...book.boundaries].sort((a, b) => b - a)) {
      let end = start;
      while (end < rows.length && rows[end].row.at > at) end++;
      if (end === rows.length) break;
      if (end === start && list.length) continue;
      list.push(...rows.slice(start, end).sort(newest));
      list.push({ kind: "marker", from, place: -1, at });
      start = end;
    }
    return list.concat(rows.slice(start).sort(newest));
  });
  // Merge the next available dates without crossing a currency's own markers.
  const next = lists.map(() => 0);
  const items = [];
  for (;;) {
    let best;
    lists.forEach((list, i) => {
      const item = list[next[i]];
      if (item && (!best || item.at > best.at)) best = item;
    });
    if (!best) return items;
    items.push(best);
    next[best.from]++;
  }
}

// Historical rows run oldest first. Markers refer to positions in the saved
// snapshot, so split before sorting and leave the markers in those positions.
export function historicalEntries(entries, markers) {
  const ordered = [];
  let start = 0;
  entries.forEach((entry, i) => {
    if (markers.has(i) || i === entries.length - 1) {
      ordered.push(...entries.slice(start, i + 1).sort((a, b) => a.date - b.date));
      start = i + 1;
    }
  });
  return ordered;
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
