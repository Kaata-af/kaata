import { getCurrencyNameForLocale } from "./currency-catalog";
import { fromTo } from "./from-to";
import { toAsciiDigits } from "./digits";
import { formatCalendarDate, type DateLocale } from "./jalali";
import {
  fromMinorUnits,
  MAX_ENTRY_AMOUNT,
  normalizeAmountInput,
  parseAmountInput,
  toMinorUnits,
} from "./money";
import { isMetal } from "./receipt-method";
import { transactionUUID } from "./transaction-model";

// Version 5 adds exact commission amounts without changing the signed entry format.
export const HAWALA_JOURNAL_VERSION = "5";
const maxMinor = toMinorUnits(MAX_ENTRY_AMOUNT);

export type HawalaCalendar = "shamsi" | "miladi";
export type HawalaAmountMode = "commission" | "sides";
export type HawalaSettings = {
  revision: number;
  format: "image" | "text";
  calendar: HawalaCalendar;
  amount_mode?: HawalaAmountMode;
  company: string;
  phones: string;
  office: string;
  note: string;
  logo: string;
  include_contacts: boolean;
};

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
  const { sender, recipient } = hawalaAmounts(row);
  return {
    cash_in: !row.cancelled && hawalaSettlement(row.sender) === "cash" ? sender : 0,
    cash_out: !row.cancelled && hawalaSettlement(row.recipient) === "cash" ? recipient : 0,
  };
}

export type HawalaInput = {
  id: string;
  number: string;
  direction: "sent" | "received";
  origin: string;
  destination: string;
  district: string;
  address?: string;
  calendar?: HawalaCalendar;
  sender: HawalaParty;
  recipient: HawalaParty;
  amount_minor: number;
  commission_minor?: number;
  commission_payer?: "sender" | "recipient";
  currency: string;
  occurred_at_ms: number;
};
type Commission = Pick<HawalaInput, "commission_minor" | "commission_payer">;
export type HawalaDraft = Omit<HawalaInput, "amount_minor" | keyof Commission> & {
  amount: string;
  amountMode?: HawalaAmountMode;
  commission?: string;
  deductCommission?: boolean;
  senderAmount?: string;
  recipientAmount?: string;
};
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

// The face amount is the journal volume. Commission changes one settlement
// leg, and therefore must never create a separate cash movement.
export function hawalaAmounts(row: Pick<HawalaInput, "amount_minor" | keyof Commission>) {
  const { amount_minor: amount, commission_minor: fee, commission_payer: payer } = row;
  if (
    !Number.isSafeInteger(amount) ||
    amount <= 0 ||
    amount > maxMinor ||
    (fee === undefined
      ? payer !== undefined
      : !Number.isSafeInteger(fee) || fee <= 0 || (payer !== "sender" && payer !== "recipient"))
  )
    invalid();
  const commission = fee ?? 0;
  const sender = amount + (payer === "sender" ? commission : 0);
  const recipient = amount - (payer === "recipient" ? commission : 0);
  if (sender > maxMinor || recipient <= 0) invalid();
  return { sender, recipient, commission };
}

function draftFee(draft: HawalaDraft): Commission {
  const text = normalizeAmountInput(draft.commission ?? "");
  if (!text || /^(?:0+(?:\.0{0,2})?|\.0{1,2})$/.test(text)) return {};
  const amount = parseAmountInput(text);
  if (amount === null) invalid();
  return {
    commission_minor: toMinorUnits(amount),
    commission_payer: draft.deductCommission === false ? "sender" : "recipient",
  };
}

function enteredSides(draft: HawalaDraft) {
  const sender = parseAmountInput(draft.senderAmount ?? "");
  const recipient = parseAmountInput(draft.recipientAmount ?? "");
  if (sender === null || recipient === null) invalid();
  const collected = toMinorUnits(sender);
  const paid = toMinorUnits(recipient);
  if (paid > collected) invalid();
  return { sender: collected, recipient: paid, commission: collected - paid };
}

export function previewHawalaAmounts(draft: HawalaDraft) {
  if (draft.amountMode === "sides")
    return draft.senderAmount?.trim() && draft.recipientAmount?.trim() ? enteredSides(draft) : null;
  if (!draft.amount.trim()) return null;
  const amount = parseAmountInput(draft.amount);
  if (amount === null) invalid();
  return hawalaAmounts({ amount_minor: toMinorUnits(amount), ...draftFee(draft) });
}

/** In screen order. The write itself still goes through makeHawala. */
export function firstHawalaProblem(draft: HawalaDraft): string | null {
  try { reference(draft); } catch { return "number"; }
  const sides = draft.amountMode === "sides";
  if (!parseAmountInput(sides ? draft.senderAmount ?? "" : draft.amount)) return "amount";
  try {
    if (!previewHawalaAmounts(draft)) return sides ? "recipientAmount" : "amount";
  } catch {
    return sides ? "recipientAmount" : "commission";
  }
  try { clean(draft.destination, 80); } catch { return "destination"; }
  for (const side of ["sender", "recipient"] as const) {
    try { clean(draft[side].name, 100); } catch { return side; }
    try { party(draft[side]); } catch { return side + "Phone"; }
  }
  return null;
}

export function makeHawala(draft: HawalaDraft, enabled: readonly string[]): HawalaInput {
  const { number, direction } = reference(draft);
  const rowAmounts = draft.amountMode === "sides" ? enteredSides(draft) : null;
  // A separately charged slip keeps its original face amount when edited.
  const separate = draft.deductCommission === false;
  const amount = rowAmounts
    ? fromMinorUnits(separate ? rowAmounts.recipient : rowAmounts.sender)
    : parseAmountInput(draft.amount);
  const { id, currency, occurred_at_ms } = draft;
  const address = draft.address === undefined ? "" : clean(draft.address, 240, true);
  const { calendar } = draft;
  const sender = party(draft.sender),
    recipient = party(draft.recipient);
  if (
    !transactionUUID.test(id) ||
    (calendar !== undefined && calendar !== "shamsi" && calendar !== "miladi") ||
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
  const amount_minor = toMinorUnits(amount);
  let fee: Commission = {};
  if (!rowAmounts) {
    fee = draftFee(draft);
  } else if (rowAmounts.commission) {
    fee = {
      commission_minor: rowAmounts.commission,
      commission_payer: separate ? "sender" : "recipient",
    };
  }
  hawalaAmounts({ amount_minor, ...fee });
  return {
    id,
    number,
    direction,
    origin: clean(draft.origin, 80, true),
    destination: clean(draft.destination, 80),
    district: clean(draft.district, 80, true),
    ...(address ? { address } : {}),
    ...(calendar ? { calendar } : {}),
    sender,
    recipient,
    amount_minor,
    ...fee,
    currency,
    occurred_at_ms,
  };
}

export function hawalaInputOf(row: HawalaInput): HawalaInput {
  const { commission } = hawalaAmounts(row);
  return makeHawala(
    {
      ...row,
      amount: String(fromMinorUnits(row.amount_minor)),
      amountMode: "commission",
      commission: commission ? String(fromMinorUnits(commission)) : "",
      deductCommission: row.commission_payer !== "sender",
    },
    [row.currency],
  );
}

export function hawalaEditDraft(row: HawalaInput, amountMode: HawalaAmountMode): HawalaDraft {
  const { amount_minor, commission_minor, commission_payer, ...original } = hawalaInputOf(row);
  const { sender, recipient } = hawalaAmounts(row);
  return {
    ...original,
    amountMode,
    amount: String(fromMinorUnits(amount_minor)),
    commission: commission_minor ? String(fromMinorUnits(commission_minor)) : "",
    deductCommission: commission_payer !== "sender",
    senderAmount: String(fromMinorUnits(sender)),
    recipientAmount: String(fromMinorUnits(recipient)),
  };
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
  const amounts = hawalaAmounts(input);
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
        amount_afn: fromMinorUnits(amounts[side]),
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
    const { currency } = input;
    const amounts = hawalaAmounts(input);
    for (const side of ["sender", "recipient"] as const) {
      const relationship_id = ledgerAccount(input[side]);
      if (!relationship_id) continue;
      const key = relationship_id + ":" + currency;
      const delta = changes.get(key) ?? { relationship_id, currency, amount_minor: 0 };
      delta.amount_minor += factor * (side === "sender" ? amounts.sender : -amounts.recipient);
      changes.set(key, delta);
    }
  }
  if (previous && !previous.cancelled) apply(previous, -1);
  if (next && !(next as HawalaRecord).cancelled) apply(next, 1);
  return [...changes.values()].filter((d) => d.amount_minor !== 0);
}

export function hawalaCashDeltas(previous: HawalaRecord | null, next: HawalaInput | null) {
  const changes = new Map<string, { currency: string; cash_in: number; cash_out: number }>();
  function apply(input: HawalaInput, factor: number) {
    const { currency } = input;
    const change = changes.get(currency) ?? { currency, cash_in: 0, cash_out: 0 };
    const { cash_in, cash_out } = hawalaCashSides(input);
    change.cash_in += cash_in * factor;
    change.cash_out += cash_out * factor;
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
    if (Math.abs(amount_minor) > maxMinor) invalid();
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

export function hawalaSettings(raw: unknown, fallback: HawalaCalendar): HawalaSettings {
  const s = raw as HawalaSettings;
  if (!s || !Number.isSafeInteger(s.revision) || s.revision < 0) invalid();
  if (s.revision === 0 && Object.keys(s).length === 1) {
    return {
      revision: 0,
      format: "image",
      calendar: fallback,
      include_contacts: true,
      company: "",
      phones: "",
      office: "",
      note: "",
      logo: "",
    };
  }
  if (
    (s.format !== "text" && s.format !== "image") ||
    (s.calendar !== "shamsi" && s.calendar !== "miladi") ||
    (s.amount_mode !== undefined && s.amount_mode !== "commission" && s.amount_mode !== "sides") ||
    typeof s.include_contacts !== "boolean" ||
    typeof s.logo !== "string" ||
    s.logo.length > 180000 ||
    (s.logo && !/^data:image\/(?:jpeg|png);base64,[A-Za-z0-9+/]+={0,2}$/.test(s.logo))
  )
    invalid();
  return {
    revision: s.revision,
    format: s.format,
    calendar: s.calendar,
    ...(s.amount_mode ? { amount_mode: s.amount_mode } : {}),
    include_contacts: s.include_contacts,
    company: clean(s.company, 100, true),
    phones: clean(s.phones, 100, true),
    office: clean(s.office, 180, true),
    note: clean(s.note, 140, true),
    logo: s.logo,
  };
}

export function hawalaDate(
  row: Pick<HawalaInput, "occurred_at_ms" | "calendar">,
  lang: DateLocale,
  fallback: HawalaCalendar = lang === "en" ? "miladi" : "shamsi",
) {
  return formatCalendarDate(
    row.occurred_at_ms,
    lang,
    (row.calendar ?? fallback) === "shamsi" ? "jalali" : "gregorian",
  );
}

export const hawalaSample: HawalaInput = {
  id: "00000000-0000-4000-8000-000000000001",
  number: "1555",
  direction: "sent",
  origin: "خوست",
  destination: "کابل",
  district: "چهار آسیا",
  address: "ستانکزی مارکیت، منزل ۱، دوکان نمبر ۲۵",
  sender: { name: "احمد", father_name: "محمود", phone: "07•• ••• •••" },
  recipient: { name: "اجمل", father_name: "محمد", phone: "07•• ••• •••" },
  amount_minor: 1500000,
  currency: "AFN",
  occurred_at_ms: new Date(2026, 11, 21, 12).getTime(),
};

// Build a deliberately small public view. Account identifiers, credit,
// balances, edit reasons and actor details must never reach a renderer.
export function hawalaSlip(row: HawalaInput, preferences?: HawalaSettings) {
  if ((row as HawalaRecord).cancelled) invalid();
  const settings = preferences
    ? hawalaSettings(preferences, "shamsi")
    : { ...hawalaSettings({ revision: 0 }, "shamsi"), include_contacts: false };
  const contact = (p: HawalaParty) => ({
    name: p.name,
    father: settings.include_contacts ? (p.father_name ?? "") : "",
    phone: settings.include_contacts ? p.phone : "",
  });
  const calendar = row.calendar ?? settings.calendar;
  const amount = String(fromMinorUnits(hawalaAmounts(row).recipient));
  const [whole, fraction] = amount.split(".");
  return {
    company: settings.company,
    phones: settings.phones,
    office: settings.office,
    note: settings.note,
    logo: settings.logo,
    number: row.number,
    title: row.direction === "sent" ? "حوالهٔ ارسالی" : "حوالهٔ دریافتی",
    date: hawalaDate(row, "fa", calendar) + (calendar === "shamsi" ? " شمسی" : " میلادی"),
    amount,
    displayAmount:
      whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",") + (fraction ? "." + fraction.padEnd(2, "0") : ""),
    currency: row.currency,
    currencyName: getCurrencyNameForLocale(row.currency, "fa"),
    sender: contact(row.sender),
    recipient: contact(row.recipient),
    origin: row.origin,
    destination: row.destination,
    district: row.district,
    address: row.address ?? "",
  };
}

export function hawalaMessage(input: HawalaInput, settings?: HawalaSettings) {
  const s = hawalaSlip(input, settings);
  const contact = (p: typeof s.sender) =>
    [p.name, p.father && "نام پدر " + p.father, p.phone && "شماره " + p.phone]
      .filter(Boolean)
      .join(" / ");
  return [
    s.company,
    s.number + " نمبر حواله",
    "تاریخ: " + s.date,
    ...fromTo.map(({ party, receipt }) => receipt + ": " + contact(s[party])),
    "مبلغ " + s.amount + " /" + s.currencyName,
    s.origin && "از " + s.origin,
    "ولایت " + s.destination + (s.district ? " / ولسوالی " + s.district : ""),
    s.address && "آدرس تحویل: " + s.address,
    s.phones && "تماس: " + s.phones,
    s.office && "آدرس دفتر: " + s.office,
    s.note,
  ]
    .filter(Boolean)
    .join("\n");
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
  settings?: HawalaSettings,
) {
  const text = encodeURIComponent(hawalaMessage(input, settings));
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
  settings?: HawalaSettings,
) {
  return hawalaShareLink(input, app, target, false, settings);
}

export function hawalaNativeLink(
  input: HawalaInput,
  app: "whatsapp" | "telegram",
  target: HawalaWhatsAppTarget = "recipient",
  settings?: HawalaSettings,
) {
  return hawalaShareLink(input, app, target, true, settings);
}

// Local print HTML, including only the same public fields as the image.
export function hawalaReceipt(row: HawalaInput, settings?: HawalaSettings) {
  const s = hawalaSlip(row, settings);
  const esc = (value: string) =>
    value
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#39;");
  const block = (label: string, value: string) =>
    value ? `<div><small>${label}</small> <bdi>${esc(value)}</bdi></div>` : "";
  const contact = (label: string, p: typeof s.sender) =>
    `<section>${block(label, p.name)}${block("نام پدر", p.father)}${block("شماره", p.phone)}</section>`;
  return `<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8">
    <title>حواله ${esc(s.number)}</title><style>
    @page{margin:8mm}body{margin:0 auto;max-width:110mm;font:16px/1.85 sans-serif;color:#161616;overflow-wrap:anywhere}
    h1{font-size:20px;margin:0}img{float:left;max-width:24mm;max-height:18mm}
    header,footer{display:flex;justify-content:space-between;gap:12px;font-size:13px;clear:both}
    section{padding:8px 0;border-bottom:1px solid #999;break-inside:avoid}
    small{color:#555;margin-inline-end:6px}strong{font-size:22px}footer{border-top:1px dashed #999;margin-top:12px}
    </style></head><body>${s.logo ? `<img alt="" src="${esc(s.logo)}">` : ""}
    <h1>${esc(s.company || s.title)}</h1>
    <header><bdi>نمبر حواله <bdi>${esc(s.number)}</bdi></bdi><bdi>${esc(s.date)}</bdi></header>
    <section>مبلغ <strong dir="ltr">${esc(s.displayAmount)} ${esc(s.currency)}</strong> ${esc(s.currencyName)}</section>
    ${fromTo.map(({ party, receipt }) => contact(receipt, s[party])).join("")}
    <section>${block("از", s.origin)}${block("ولایت", s.destination)}${block("ولسوالی", s.district)}${block("آدرس تحویل", s.address)}</section>
    ${block("تماس", s.phones)}${block("آدرس دفتر", s.office)}${block("", s.note)}
    <footer><span>کاتا</span><span>${esc(s.title)}</span></footer></body></html>`;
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

export function filterHawalas<Row extends HawalaRecord>(
  rows: Row[],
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
        r.address,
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
  const totals = new Map<
    string,
    { currency: string; sent: bigint; received: bigint; commission: bigint }
  >();
  for (const row of rows) {
    if (row.cancelled) continue;
    const { currency } = row;
    const sum = totals.get(currency) ?? { currency, sent: 0n, received: 0n, commission: 0n };
    sum[row.direction] += BigInt(row.amount_minor);
    sum.commission += BigInt(hawalaAmounts(row).commission);
    totals.set(currency, sum);
  }
  return [...totals.values()];
}
