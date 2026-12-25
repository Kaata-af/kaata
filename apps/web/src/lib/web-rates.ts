import { toAsciiDigits } from "./mobile-domain";
import { getWebSession, isSameWebSession, webRequest, WebApiError } from "./web-auth";

// Exchange rates are off until someone switches them on for a kaata. Even then
// they only inform: nothing in the ledger is converted, and no rate is filled
// in without a tap.
export const rateSources = [
  "sarai-shahzada",
  "khorasan-market",
  "da-afg-bank",
  "world",
  "own",
] as const;
export type RateSource = (typeof rateSources)[number] | "off";

// What one unit of a pair's first currency costs in the second. A market buys
// at the first price and sells at the second.
export type RatePrice = { buy: string; sell: string; at: number; was?: string };
export type RatePrices = Readonly<Record<string, RatePrice>>;
export type RateSettings = {
  revision: number;
  source: RateSource;
  // Prices and the combined total are shown in this currency.
  currency: string;
  total: boolean;
  // By pair, like "USD/AFN". They win over the market's.
  own: RatePrices;
};
export type ExchangeRates = {
  settings: RateSettings;
  can_manage: boolean;
  market: { checked_at: number; failed: boolean; prices: RatePrices } | null;
  world: {
    checked_at: number;
    failed: boolean;
    at: number;
    per_dollar: Readonly<Record<string, string>>;
  } | null;
};
type RateOrigin = "own" | "market" | "world";
export type Rate = {
  buy: number;
  sell: number;
  at: number;
  origin: RateOrigin;
  // Written like this on a board, or by hand, and not worked out from others.
  exact?: boolean;
};

const PRICE = /^(?:0|[1-9]\d{0,11})(?:\.\d{1,12})?$/;
export const isPrice = (text: unknown): text is string =>
  typeof text === "string" && PRICE.test(text) && Number(text) > 0;
const CODE = /^[A-Z]{3}$/;
const PAIR = /^[A-Z]{3}\/[A-Z]{3}$/;

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Invalid exchange rates");
  return value as Record<string, unknown>;
}
function time(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0)
    throw new Error("Invalid exchange rates");
  return value;
}

// A price that can't be read is left out. The others are still good.
function prices(value: unknown): RatePrices {
  const good: Record<string, RatePrice> = {};
  for (const [pair, raw] of Object.entries(record(value))) {
    const { buy, sell, at, was } = record(raw);
    if (!PAIR.test(pair) || !isPrice(buy) || !isPrice(sell) || Number(sell) < Number(buy)) continue;
    good[pair] = { buy, sell, at: time(at), ...(isPrice(was) ? { was } : {}) };
  }
  return good;
}

export function exchangeRates(value: unknown): ExchangeRates {
  const raw = record(value);
  const settings = record(raw.settings);
  const source = [...rateSources, "off" as const].find((known) => known === settings.source);
  // A source this version doesn't know shows nothing rather than something wrong.
  const market = raw.market == null ? null : record(raw.market);
  const world = raw.world == null ? null : record(raw.world);
  const perDollar: Record<string, string> = {};
  for (const [code, rate] of Object.entries(world ? record(world.per_dollar) : {}))
    if (CODE.test(code) && Number(rate) > 0) perDollar[code] = String(rate);
  return {
    settings: {
      revision: time(settings.revision),
      source: source ?? "off",
      currency: CODE.test(String(settings.currency)) ? String(settings.currency) : "",
      total: settings.total === true,
      own: prices(settings.own),
    },
    can_manage: raw.can_manage === true,
    market: market && {
      checked_at: time(market.checked_at),
      failed: market.failed === true,
      prices: prices(market.prices),
    },
    world: world && {
      checked_at: time(world.checked_at),
      failed: world.failed === true,
      at: time(world.at),
      per_dollar: perDollar,
    },
  };
}

async function request(vaultID: string, init: RequestInit) {
  const session = getWebSession();
  if (!session) throw new WebApiError("Sign in again.", 401, "session_expired");
  const answer = exchangeRates(
    await webRequest<unknown>(`/v1/vaults/${encodeURIComponent(vaultID)}/exchange-rates`, init),
  );
  if (!isSameWebSession(getWebSession(), session))
    throw new WebApiError("The account changed.", 401, "session_changed");
  return answer;
}

export const readWebExchangeRates = (vaultID: string, signal: AbortSignal) =>
  request(vaultID, { signal });

// Settings made from older ones than the saved are refused, instead of undoing
// what somebody else just chose.
export async function saveWebExchangeRates(
  vaultID: string,
  settings: RateSettings,
  signal: AbortSignal,
) {
  const { revision, source, currency, total } = settings;
  const own = Object.fromEntries(
    Object.entries(settings.own).map(([pair, { buy, sell, at }]) => [pair, { buy, sell, at }]),
  );
  const saved = await request(vaultID, {
    method: "PUT",
    signal,
    body: JSON.stringify({ revision, source, currency, total, own }),
  });
  if (saved.settings.revision <= revision)
    throw new WebApiError("Unconfirmed exchange rates.", 502, "invalid_response");
  return saved;
}

// A typed price as a plain decimal, or null when it isn't one. Groups of three
// digits are thousands. Any other comma, or a slash, is the decimal point.
export function decimalText(typed: string): string | null {
  let text = toAsciiDigits(typed).trim().replaceAll("٬", "").replace("٫", ".");
  text = /^[1-9]\d{0,2}(,\d{3})+(\.|$)/.test(text)
    ? text.replaceAll(",", "")
    : text.replace(/[,/]/, ".");
  return /^(?:\d+\.?\d*|\.\d+)$/.test(text) ? shifted(text, 0) : null;
}

// A decimal text times a power of ten, exact: "236" for 1,000 is "0.236" each.
export function shifted(text: string, places: number): string {
  const [whole, fraction = ""] = text.split(".");
  const digits = whole + fraction;
  const point = whole.length + places;
  const padded = point <= 0 ? "0".repeat(1 - point) + digits : digits.padEnd(point, "0");
  const at = Math.max(1, point);
  return `${padded.slice(0, at).replace(/^0+(?=\d)/, "")}.${padded.slice(at)}`.replace(
    /\.?0*$/,
    "",
  );
}

// Iranian prices are kept in toman. A rial is always a tenth of it.
export function pairOf(unit: string, other: string): { pair: string; places: number } {
  const toman = (code: string) => (code === "IRR" ? "IRT" : code);
  return {
    pair: toman(unit) + "/" + toman(other),
    places: (unit === "IRR" ? 1 : 0) - (other === "IRR" ? 1 : 0),
  };
}

const spread = (rate: Rate) => rate.sell / rate.buy;
const cross = (a: Rate | null, b: Rate | null): Rate | null =>
  a &&
  b && {
    buy: a.buy * b.buy,
    sell: a.sell * b.sell,
    at: Math.min(a.at, b.at),
    origin:
      a.origin === "world" || b.origin === "world"
        ? "world"
        : a.origin === "own" || b.origin === "own"
          ? "own"
          : "market",
  };

function quoted(prices: RatePrices, a: string, b: string, origin: RateOrigin): Rate | null {
  const straight = prices[a + "/" + b];
  if (straight) {
    const { buy, sell, at } = straight;
    return { buy: Number(buy), sell: Number(sell), at, origin, exact: true };
  }
  const back = prices[b + "/" + a];
  return back
    ? { buy: 1 / Number(back.sell), sell: 1 / Number(back.buy), at: back.at, origin }
    : null;
}

function find(rates: ExchangeRates, a: string, b: string): Rate | null {
  const own = (x: string, y: string) => quoted(rates.settings.own, x, y, "own");
  const board = (x: string, y: string) =>
    rates.market ? quoted(rates.market.prices, x, y, "market") : null;
  const { world } = rates;
  const perDollar = (code: string) =>
    code === "USD"
      ? 1
      : code === "IRT"
        ? Number(world?.per_dollar.IRR ?? 0) / 10
        : Number(world?.per_dollar[code] ?? 0);
  const everywhere = (x: string, y: string): Rate | null => {
    const rate = perDollar(y) / perDollar(x);
    return world && rate > 0 && Number.isFinite(rate)
      ? { buy: rate, sell: rate, at: world.at, origin: "world" }
      : null;
  };
  const leg = (x: string, y: string) => own(x, y) ?? board(x, y);

  const mine = own(a, b);
  if (mine) return mine;
  const listed = board(a, b);
  const through = ["AFN", "USD"]
    .filter((pivot) => pivot !== a && pivot !== b)
    .map((pivot) => cross(leg(a, pivot), leg(pivot, b)))
    .filter((rate) => rate !== null)
    .sort((x, y) => spread(x) - spread(y));
  if (listed) {
    // The board writes the toman with two digits, so it is off by up to 4%. The
    // dollar's price in toman says it far better, as long as both agree.
    const middle = (rate: Rate) => (rate.buy + rate.sell) / 2;
    const finer = through.find(
      (rate) =>
        spread(rate) < spread(listed) && middle(rate) >= listed.buy && middle(rate) <= listed.sell,
    );
    return finer ?? listed;
  }
  if (through[0]) return through[0];
  // What the market doesn't quote still goes through its own dollar.
  return a === "USD" || b === "USD"
    ? everywhere(a, b)
    : cross(leg(a, "USD") ?? everywhere(a, "USD"), leg("USD", b) ?? everywhere("USD", b));
}

// How much `to` one unit of `from` is worth, as the market buys and sells it.
export function rateBetween(rates: ExchangeRates, from: string, to: string): Rate | null {
  const { pair, places } = pairOf(from, to);
  const [a, b] = pair.split("/");
  const scale = 10 ** -places;
  if (a === b) return from === to ? null : { buy: scale, sell: scale, at: 0, origin: "own" };
  const rate = find(rates, a, b);
  return rate && { ...rate, buy: rate.buy * scale, sell: rate.sell * scale };
}

export const middleRate = ({ buy, sell }: Rate) => (buy + sell) / 2;

// The market's own answer, for showing it beside a price set by hand.
export const marketRate = (rates: ExchangeRates, from: string, to: string) =>
  rateBetween({ ...rates, settings: { ...rates.settings, own: {} } }, from, to);
