import { getCurrencyNameForLocale } from "./currency-catalog";
import { toAsciiDigits } from "./digits";
import { fromMinorUnits, parseAmountInput, toMinorUnits } from "./money";
import { isMetal } from "./receipt-method";
import { transactionUUID } from "./transaction-model";

export type HawalaParty = {
  name: string;
  father_name?: string;
  phone: string;
  relationship_id?: string;
};
export type HawalaInput = {
  id: string;
  number: string;
  direction: "sent" | "received";
  origin: string;
  destination: string;
  district: string;
  sender: HawalaParty;
  recipient: HawalaParty;
  amount_minor: number;
  currency: string;
  occurred_at_ms: number;
};
export type HawalaDraft = Omit<HawalaInput, "amount_minor"> & { amount: string };
export type HawalaRecord = HawalaInput & { revision: number };

function invalid(): never {
  throw new Error("invalid");
}
function clean(value: string, limit: number, optional = false) {
  if (typeof value !== "string" || /[\p{Cc}\p{Cs}\u2028-\u202e\u2066-\u2069]/u.test(value))
    invalid();
  const text = value.trim();
  if ((!optional && !text) || Array.from(text).length > limit) invalid();
  return text;
}
function party(value: HawalaParty): HawalaParty {
  const name = clean(value.name, 100);
  const father = value.father_name === undefined ? "" : clean(value.father_name, 100, true);
  const phone = toAsciiDigits(clean(value.phone, 32, true));
  const id = value.relationship_id;
  if (!/^[0-9 +().-]*$/.test(phone) || (id !== undefined && !transactionUUID.test(id))) invalid();
  return {
    name,
    ...(father ? { father_name: father } : {}),
    phone,
    ...(id ? { relationship_id: id } : {}),
  };
}

export function makeHawala(draft: HawalaDraft, enabled: readonly string[]): HawalaInput {
  const number = toAsciiDigits(clean(draft.number, 32));
  const amount = parseAmountInput(draft.amount);
  const { id, direction, currency, occurred_at_ms } = draft;
  const sender = party(draft.sender),
    recipient = party(draft.recipient);
  if (
    !transactionUUID.test(id) ||
    !/^[\p{L}\p{N}][\p{L}\p{N}._/-]*$/u.test(number) ||
    !amount ||
    !enabled.includes(currency) ||
    isMetal(currency) ||
    !/^[A-Z]{3}$/.test(currency) ||
    (direction !== "sent" && direction !== "received") ||
    !Number.isSafeInteger(occurred_at_ms) ||
    occurred_at_ms <= 0 ||
    occurred_at_ms > 8_640_000_000_000_000 ||
    (sender.relationship_id && sender.relationship_id === recipient.relationship_id)
  )
    invalid();
  return {
    id,
    number,
    direction,
    origin: clean(draft.origin, 80, true),
    destination: clean(draft.destination, 80),
    district: clean(draft.district, 80, true),
    sender,
    recipient,
    amount_minor: toMinorUnits(amount),
    currency,
    occurred_at_ms,
  };
}

export function hawalaRecord(value: unknown): HawalaRecord {
  const row = value as HawalaRecord;
  if (!row || !Number.isSafeInteger(row.revision) || row.revision < 1) invalid();
  const input = makeHawala({ ...row, amount: String(fromMinorUnits(row.amount_minor)) }, [
    row.currency,
  ]);
  return { ...input, revision: row.revision };
}

// Only the reference belongs on customer statements. Names, phones and routing
// information stay in the permission-scoped journal. Cash never creates debt.
type HawalaPosting = {
  entry_id: string;
  relationship_id: string;
  hawala_id: string;
  transfer_id?: string;
  transfer_side?: "from" | "to";
  type: "debt" | "payment";
  amount_afn: number;
  currency: string;
  note: string;
  occurred_at_ms: number;
  recorded_at_ms: number;
};
export function hawalaPayloads(
  input: HawalaInput,
  uuid: () => string,
  recordedAt: number,
): HawalaPosting[] {
  const pair = input.sender.relationship_id && input.recipient.relationship_id;
  return (["sender", "recipient"] as const).flatMap((side): HawalaPosting[] => {
    const relationship_id = input[side].relationship_id;
    if (!relationship_id) return [];
    return [
      {
        entry_id: uuid(),
        relationship_id,
        hawala_id: input.id,
        ...(pair
          ? { transfer_id: input.id, transfer_side: side === "sender" ? "from" : "to" }
          : {}),
        type: side === "sender" ? "debt" : "payment",
        amount_afn: fromMinorUnits(input.amount_minor),
        currency: input.currency,
        note: "حواله #" + input.number,
        occurred_at_ms: input.occurred_at_ms,
        recorded_at_ms: recordedAt,
      },
    ];
  });
}

export function hawalaMessage(input: HawalaInput) {
  const amount = fromMinorUnits(input.amount_minor);
  const place = [input.destination, input.district].filter(Boolean).join("، ");
  const currency = getCurrencyNameForLocale(input.currency, "fa");
  return `${input.number} حواله نمبر\n${input.sender.name} برای ${input.recipient.name} مبلغ ${amount}/${currency} ${place}`;
}

export type HawalaWhatsAppTarget = "recipient" | "sender" | "choose";

// Only infer a country code for Afghan mobile numbers. Keep the stored
// contact untouched and leave ambiguous numbers to WhatsApp's chat picker.
export function hawalaWhatsAppPhone(phone: string): string | null {
  const value = toAsciiDigits(phone.trim()).replace(/[ ().-]/g, "");
  const mobile = /^(?:0|93)?(7\d{8})$/.exec(value);
  if (mobile) return "93" + mobile[1];
  const international = /^(?:\+|00)([1-9]\d{7,14})$/.exec(value)?.[1];
  if (!international) return null;
  if (international.startsWith("93") && !/^93[1-9]\d{8}$/.test(international)) return null;
  return international;
}

function hawalaShareLink(
  input: HawalaInput,
  app: "whatsapp" | "telegram",
  target: HawalaWhatsAppTarget,
  native: boolean,
) {
  const text = encodeURIComponent(hawalaMessage(input));
  if (app === "telegram") {
    return (native ? "tg://msg_url" : "https://t.me/share/url") + "?url=&text=" + text;
  }
  const phone = target === "choose" ? null : hawalaWhatsAppPhone(input[target].phone);
  if (native) return "whatsapp://send?" + (phone ? "phone=" + phone + "&" : "") + "text=" + text;
  return "https://wa.me/" + (phone ?? "") + "?text=" + text;
}

export function hawalaLink(
  input: HawalaInput,
  app: "whatsapp" | "telegram",
  target: HawalaWhatsAppTarget = "recipient",
) {
  return hawalaShareLink(input, app, target, false);
}

export function hawalaNativeLink(
  input: HawalaInput,
  app: "whatsapp" | "telegram",
  target: HawalaWhatsAppTarget = "recipient",
) {
  return hawalaShareLink(input, app, target, true);
}

// A standalone, printable slip with no remote dependencies or private contacts.
export function hawalaReceipt(row: HawalaInput) {
  const esc = (s: string) =>
    s
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#39;");
  const date = new Date(row.occurred_at_ms);
  const dateLabel = [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("/");
  return (
    '<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8"><title>حواله ' +
    esc(row.number) +
    "</title><style>@page{margin:8mm}body{margin:0 auto;max-width:110mm;font:16px/1.9 sans-serif;color:#161616;overflow-wrap:anywhere}header,footer{display:flex;justify-content:space-between;gap:8px;font-size:13px}p{font-size:18px;white-space:pre-wrap;border-block:1px dashed #777;padding:12px 0;margin:8px 0}</style></head><body><header><strong>کاتا · حوالهٔ " +
    (row.direction === "sent" ? "ارسالی" : "دریافتی") +
    "</strong><bdi>" +
    dateLabel +
    "</bdi></header><p>" +
    esc(hawalaMessage(row)) +
    "</p><footer><span>" +
    (row.origin ? "از " + esc(row.origin) + " " : "") +
    "به " +
    esc(row.destination) +
    "</span><bdi>" +
    esc(row.currency) +
    "</bdi></footer></body></html>"
  );
}

export function normalizeHawalaText(text: string) {
  return toAsciiDigits(text)
    .toLowerCase()
    .replace(/[ىي]/g, "ی")
    .replace(/ك/g, "ک")
    .replace(/٫/g, ".")
    .replace(/\s+/g, " ")
    .trim();
}

// A Kabul–Mazar route includes both the outward and return journey. Keep
// direction on each record and sort the endpoints only for grouping.
export function hawalaRoute(row: HawalaInput) {
  return [...new Set([row.origin, row.destination].filter(Boolean).map(normalizeHawalaText))]
    .sort()
    .join(" ↔ ");
}

export function filterHawalas(
  rows: HawalaRecord[],
  query: string,
  route: string,
  direction: HawalaInput["direction"] | "all",
) {
  const words = normalizeHawalaText(query).split(" ").filter(Boolean);
  return rows.filter((r) => {
    if ((direction !== "all" && r.direction !== direction) || (route && hawalaRoute(r) !== route))
      return false;
    if (!words.length) return true;
    const haystack = normalizeHawalaText(
      [
        r.number,
        r.sender.name,
        r.sender.father_name,
        r.sender.phone,
        r.sender.phone.replace(/\D/g, ""),
        r.recipient.name,
        r.recipient.father_name,
        r.recipient.phone,
        r.recipient.phone.replace(/\D/g, ""),
        r.origin,
        r.destination,
        r.district,
        r.currency,
        fromMinorUnits(r.amount_minor),
      ].join(" "),
    );
    return words.every((word) => haystack.includes(word));
  });
}

export function hawalaNumber(rows: HawalaRecord[], direction: HawalaInput["direction"]) {
  let max = 0n,
    width = 0;
  for (const row of rows) {
    if (row.direction !== direction || !/^\d+$/.test(row.number)) continue;
    const n = BigInt(row.number);
    if (n >= max) {
      max = n;
      width = row.number.length;
    }
  }
  const next = String(max + 1n);
  return next.length <= 32 ? next.padStart(width, "0") : "";
}

export function hawalaTotals(rows: HawalaRecord[]) {
  const totals = new Map<string, { currency: string; sent: bigint; received: bigint }>();
  for (const row of rows) {
    const { currency } = row;
    const sum = totals.get(currency) ?? { currency, sent: 0n, received: 0n };
    sum[row.direction] += BigInt(row.amount_minor);
    totals.set(currency, sum);
  }
  return [...totals.values()];
}
