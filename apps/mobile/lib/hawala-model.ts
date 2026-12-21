import { getCurrencyNameForLocale } from "./currency-catalog";
import { toAsciiDigits } from "./digits";
import { fromMinorUnits, parseAmountInput, toMinorUnits } from "./money";
import { isMetal } from "./receipt-method";
import { transactionUUID } from "./transaction-model";

// Journal reads and writes understand settlement independently of identity.
// The signed ledger format stays compatible with pre-journal phones.
export const HAWALA_JOURNAL_VERSION = "3";

export type HawalaParty = {
  name: string;
  father_name?: string;
  phone: string;
  relationship_id?: string;
  settlement?: "cash" | "ledger";
};

// Older slips used the presence of a linked account as the payment method.
// Keep that interpretation only when the recorded method is absent.
export function hawalaSettlement(party: HawalaParty): "cash" | "ledger" {
  return party.settlement ?? (party.relationship_id ? "ledger" : "cash");
}

export function hawalaEffect(side: "sender" | "recipient", party: HawalaParty) {
  if (hawalaSettlement(party) === "cash") return side === "sender" ? "cashIn" : "cashOut";
  return side === "sender" ? "debit" : "creditEntry";
}

function ledgerAccount(party: HawalaParty) {
  return hawalaSettlement(party) === "ledger" ? party.relationship_id : undefined;
}

export function hawalaMethod(row: HawalaInput) {
  const sender = hawalaSettlement(row.sender);
  return sender === hawalaSettlement(row.recipient) ? sender : "mixed";
}

export function hawalaCashSides(row: HawalaInput & { cancelled?: boolean }) {
  return {
    cash_in: !row.cancelled && hawalaSettlement(row.sender) === "cash" ? 1 : 0,
    cash_out: !row.cancelled && hawalaSettlement(row.recipient) === "cash" ? 1 : 0,
  };
}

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
type HawalaReference = Pick<HawalaInput, "number" | "direction">;
export type HawalaRecord = HawalaInput & {
  revision: number;
  cancelled?: boolean;
  previous_numbers?: HawalaReference[];
};
export type HawalaChange = {
  id: string;
  action: "edit" | "cancel";
  expected_revision: number;
  reason: string;
};
export type HawalaHistoryRecord = HawalaRecord & {
  action: "create" | "edit" | "cancel";
  actor: string;
  recorded_at_ms: number;
  reason: string;
};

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
  const { settlement } = value;
  if (
    !/^[0-9 +().-]*$/.test(phone) ||
    (id !== undefined && (typeof id !== "string" || !transactionUUID.test(id))) ||
    (settlement !== undefined && settlement !== "cash" && settlement !== "ledger") ||
    (settlement === "ledger" && !id)
  )
    invalid();
  return {
    name,
    ...(father ? { father_name: father } : {}),
    phone,
    ...(id ? { relationship_id: id } : {}),
    ...(settlement ? { settlement } : {}),
  };
}

function reference({ number: value, direction }: HawalaReference): HawalaReference {
  const number = toAsciiDigits(clean(value, 32));
  if (
    !/^[\p{L}\p{N}][\p{L}\p{N}._/-]*$/u.test(number) ||
    (direction !== "sent" && direction !== "received")
  )
    invalid();
  return { number, direction };
}

export function makeHawala(draft: HawalaDraft, enabled: readonly string[]): HawalaInput {
  const { number, direction } = reference(draft);
  const amount = parseAmountInput(draft.amount);
  const { id, currency, occurred_at_ms } = draft;
  const sender = party(draft.sender),
    recipient = party(draft.recipient);
  if (
    !transactionUUID.test(id) ||
    !amount ||
    !enabled.includes(currency) ||
    isMetal(currency) ||
    !/^[A-Z]{3}$/.test(currency) ||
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

export function hawalaInputOf(row: HawalaInput): HawalaInput {
  return makeHawala({ ...row, amount: String(fromMinorUnits(row.amount_minor)) }, [row.currency]);
}

export function sameHawalaInput(a: HawalaInput, b: HawalaInput) {
  function canonical(row: HawalaInput) {
    const input = hawalaInputOf(row);
    input.sender.settlement = hawalaSettlement(input.sender);
    input.recipient.settlement = hawalaSettlement(input.recipient);
    return JSON.stringify(input);
  }
  return canonical(a) === canonical(b);
}

export function hawalaRecord(value: unknown): HawalaRecord {
  const row = value as HawalaRecord;
  if (
    !row ||
    !Number.isSafeInteger(row.revision) ||
    row.revision < 1 ||
    (row.previous_numbers !== undefined && !Array.isArray(row.previous_numbers)) ||
    (row.cancelled !== undefined && typeof row.cancelled !== "boolean")
  )
    invalid();
  return {
    ...hawalaInputOf(row),
    revision: row.revision,
    ...(row.cancelled ? { cancelled: true } : {}),
    ...(row.previous_numbers?.length
      ? { previous_numbers: row.previous_numbers.map(reference) }
      : {}),
  };
}

const sameReference = (a: HawalaReference, b: HawalaReference) =>
  a.direction === b.direction && a.number === b.number;

export function hawalaNumberTaken(rows: HawalaRecord[], input: HawalaInput) {
  return rows.some(
    (row) =>
      row.id !== input.id &&
      (sameReference(row, input) || row.previous_numbers?.some((old) => sameReference(old, input))),
  );
}

// Confirmation and history responses carry a single version. Keep the old
// slip searchable immediately, then take the full list from the next page.
export function mergeHawalaHeads(previous: HawalaRecord[], incoming: HawalaRecord[]) {
  const heads = new Map(previous.map((row) => [row.id, row]));
  for (const row of incoming) {
    const old = heads.get(row.id);
    if (old && old.revision > row.revision) continue;
    if (!old || row.previous_numbers) {
      heads.set(row.id, row);
    } else if (row.revision > old.revision) {
      const refs = [...(old.previous_numbers ?? []), reference(old)].filter(
        (r) => !sameReference(row, r),
      );
      heads.set(row.id, refs.length ? { ...row, previous_numbers: refs } : row);
    }
  }
  return [...heads.values()];
}

export function hawalaHistoryRecord(value: unknown): HawalaHistoryRecord {
  const row = hawalaRecord(value);
  const { action, actor, recorded_at_ms, reason } = value as HawalaHistoryRecord;
  if (
    (action !== "create" && action !== "edit" && action !== "cancel") ||
    (action === "cancel") !== !!row.cancelled ||
    typeof actor !== "string" ||
    !Number.isSafeInteger(recorded_at_ms) ||
    recorded_at_ms <= 0 ||
    recorded_at_ms > 8_640_000_000_000_000
  )
    invalid();
  return { ...row, action, actor, recorded_at_ms, reason: clean(reason, 240, action === "create") };
}

// Only the reference belongs on customer statements. Names, phones and routing
// information stay in the permission-scoped journal. Cash never creates debt.
type HawalaPosting = {
  entry_id: string;
  relationship_id: string;
  hawala_id: string;
  hawala_change_id?: string;
  hawala_change_count?: number;
  // Before the journal, phones used this signed bit for a balance controlled
  // by another record. It locks standalone legs and excludes them from cash.
  // A transfer pair already has both protections via transfer_id.
  bill_balance?: true;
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
  const pair = ledgerAccount(input.sender) && ledgerAccount(input.recipient);
  return (["sender", "recipient"] as const).flatMap((side): HawalaPosting[] => {
    const relationship_id = ledgerAccount(input[side]);
    if (!relationship_id) return [];
    return [
      {
        entry_id: uuid(),
        relationship_id,
        hawala_id: input.id,
        ...(pair
          ? { transfer_id: input.id, transfer_side: side === "sender" ? "from" : "to" }
          : { bill_balance: true }),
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

// Keep original entries immutable. Calculate one net adjustment per account
// and currency so a correction never temporarily doubles a customer's debt.
export function hawalaDeltas(previous: HawalaRecord | null, next: HawalaInput | null) {
  const changes = new Map<
    string,
    { relationship_id: string; currency: string; amount_minor: number }
  >();
  function apply(input: HawalaInput, factor: number) {
    const { currency, amount_minor } = input;
    for (const side of ["sender", "recipient"] as const) {
      const relationship_id = ledgerAccount(input[side]);
      if (!relationship_id) continue;
      const key = relationship_id + ":" + currency;
      const delta = changes.get(key) ?? { relationship_id, currency, amount_minor: 0 };
      delta.amount_minor += factor * (side === "sender" ? amount_minor : -amount_minor);
      changes.set(key, delta);
    }
  }
  if (previous && !previous.cancelled) apply(previous, -1);
  if (next) apply(next, 1);
  return [...changes.values()].filter((d) => d.amount_minor !== 0);
}

export function hawalaCashDeltas(previous: HawalaRecord | null, next: HawalaInput | null) {
  const changes = new Map<string, { currency: string; cash_in: number; cash_out: number }>();
  function apply(input: HawalaInput, factor: number) {
    const { currency, amount_minor } = input;
    const change = changes.get(currency) ?? { currency, cash_in: 0, cash_out: 0 };
    const { cash_in, cash_out } = hawalaCashSides(input);
    change.cash_in += cash_in * factor * amount_minor;
    change.cash_out += cash_out * factor * amount_minor;
    changes.set(currency, change);
  }
  if (previous && !previous.cancelled) apply(previous, -1);
  if (next) apply(next, 1);
  return [...changes.values()].filter((d) => d.cash_in !== 0 || d.cash_out !== 0);
}

export function hawalaChangePayloads(
  previous: HawalaRecord,
  input: HawalaInput,
  change: HawalaChange,
  uuid: () => string,
  recordedAt: number,
): HawalaPosting[] {
  const cancel = change.action === "cancel";
  const unchanged = sameHawalaInput(previous, input);
  if (
    previous.cancelled ||
    previous.id !== input.id ||
    previous.revision !== change.expected_revision ||
    !transactionUUID.test(change.id) ||
    (!cancel && change.action !== "edit") ||
    clean(change.reason, 240) !== change.reason ||
    unchanged !== cancel
  )
    invalid();
  const deltas = hawalaDeltas(previous, cancel ? null : input);
  return deltas.map(({ relationship_id, currency, amount_minor }) => {
    if (Math.abs(amount_minor) > 999_999_999_999) invalid();
    return {
      entry_id: uuid(),
      relationship_id,
      hawala_id: input.id,
      hawala_change_id: change.id,
      hawala_change_count: deltas.length,
      bill_balance: true,
      type: amount_minor > 0 ? "debt" : "payment",
      amount_afn: fromMinorUnits(Math.abs(amount_minor)),
      currency,
      note: (cancel ? "لغو حواله #" : "اصلاح حواله #") + input.number,
      occurred_at_ms: input.occurred_at_ms,
      recorded_at_ms: recordedAt,
    };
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
        ...(r.previous_numbers ?? []).map((ref) => ref.number),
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
    for (const ref of [row, ...(row.previous_numbers ?? [])]) {
      if (ref.direction !== direction || !/^\d+$/.test(ref.number)) continue;
      const n = BigInt(ref.number);
      if (n >= max) {
        max = n;
        width = ref.number.length;
      }
    }
  }
  const next = String(max + 1n);
  return next.length <= 32 ? next.padStart(width, "0") : "";
}

export function hawalaTotals(rows: HawalaRecord[]) {
  const totals = new Map<string, { currency: string; sent: bigint; received: bigint }>();
  for (const row of rows) {
    if (row.cancelled) continue;
    const { currency } = row;
    const sum = totals.get(currency) ?? { currency, sent: 0n, received: 0n };
    sum[row.direction] += BigInt(row.amount_minor);
    totals.set(currency, sum);
  }
  return [...totals.values()];
}
