import * as base from "../../../mobile/lib/hawala-model";
import { hawalaCopy as sharedCopy } from "../../../mobile/lib/hawala-copy";
import {
  MAX_ENTRY_AMOUNT,
  fromMinorUnits,
  normalizeAmountInput,
  parseAmountInput,
  toMinorUnits,
} from "../../../mobile/lib/money";
import { transactionUUID } from "../../../mobile/lib/transaction-model";

// Only the web journal understands commission. Ordinary sync continues to use
// the older protocol, including on phones without any hawala UI.
export * from "../../../mobile/lib/hawala-model";
export const HAWALA_JOURNAL_VERSION = "5";
type Side = "sender" | "recipient";
type Commission = { commission_minor?: number; commission_payer?: Side };
export type HawalaAmountMode = "commission" | "sides";
export type HawalaSettings = base.HawalaSettings & { amount_mode?: HawalaAmountMode };
export type HawalaDraft = base.HawalaDraft & {
  commission?: string;
  deductCommission?: boolean;
  amountMode?: HawalaAmountMode;
  senderAmount?: string;
  recipientAmount?: string;
};
export type HawalaInput = base.HawalaInput & Commission;
export type HawalaRecord = base.HawalaRecord & Commission;
export type HawalaHistoryRecord = base.HawalaHistoryRecord & Commission;
const maxMinor = toMinorUnits(MAX_ENTRY_AMOUNT);

export const hawalaCopy = {
  en: {
    ...sharedCopy.en,
    settings: "Hawala settings",
    settingsSaved: "Hawala settings saved.",
    settingsFailed: "Couldn’t load or save hawala settings. Check your connection and try again.",
  },
  fa: {
    ...sharedCopy.fa,
    settings: "تنظیمات حواله",
    settingsSaved: "تنظیمات حواله ذخیره شد.",
    settingsFailed: "تنظیمات حواله در دسترس نیست. انترنت را بررسی و دوباره تلاش کنید.",
  },
  ps: {
    ...sharedCopy.ps,
    settings: "د حوالې امستنې",
    settingsSaved: "د حوالې امستنې خوندي شوې.",
    settingsFailed: "د حوالې امستنې نه دي چمتو. انټرنېټ وګورئ او بیا هڅه وکړئ.",
  },
};

export function hawalaSettings(raw: unknown, fallback: base.HawalaCalendar): HawalaSettings {
  const settings = base.hawalaSettings(raw, fallback);
  const mode = (raw as HawalaSettings).amount_mode;
  if (mode !== undefined && mode !== "commission" && mode !== "sides")
    throw new Error("Invalid hawala amount mode");
  return { ...settings, amount_mode: mode ?? "commission" };
}

export const hawalaCommissionCopy = {
  en: {
    commission: "Commission",
    automatic: "Calculated commission",
    senderAmount: "Sender amount",
    recipientAmount: "Recipient amount",
    invalidSides:
      "Enter two positive amounts. The recipient can’t receive more than the sender pays.",
    mode: "Commission method",
    deduct: "Deduct commission from amount",
    deducted: "Deducted",
    separate: "Separate",
    collect: "Collect from sender",
    pay: "Pay recipient",
    invalid:
      "Enter a valid commission. The payout must be positive and the total must fit the amount limit.",
    slip: "The shared slip shows the recipient’s payout. Commission stays private.",
  },
  fa: {
    commission: "کمیشن",
    automatic: "کمیشن محاسبه‌شده",
    senderAmount: "مبلغ فرستنده",
    recipientAmount: "مبلغ گیرنده",
    invalidSides:
      "هر دو مبلغ باید بیشتر از صفر باشد. مبلغ گیرنده نمی‌تواند از مبلغ فرستنده بیشتر باشد.",
    mode: "روش کمیشن",
    deduct: "کمیشن از مبلغ کم شود",
    deducted: "کسر از مبلغ",
    separate: "جداگانه",
    collect: "دریافت از فرستنده",
    pay: "پرداخت به گیرنده",
    invalid: "کمیشن درست وارد کنید. مبلغ پرداختی باید بیشتر از صفر و مجموع در حد مجاز باشد.",
    slip: "در رسید فقط مبلغ پرداختی به گیرنده درج می‌شود. کمیشن خصوصی است.",
  },
  ps: {
    commission: "کمېشن",
    automatic: "محاسبه شوی کمېشن",
    senderAmount: "د لېږونکي مبلغ",
    recipientAmount: "د اخیستونکي مبلغ",
    invalidSides:
      "دواړه مبلغونه باید له صفره زیات وي. د اخیستونکي مبلغ د لېږونکي له مبلغ څخه زیاتېدای نه شي.",
    mode: "د کمېشن طریقه",
    deduct: "کمېشن له مبلغ څخه کم کړئ",
    deducted: "له مبلغ څخه کم شوی",
    separate: "جلا",
    collect: "له لېږونکي اخیستل",
    pay: "اخیستونکي ته ورکول",
    invalid:
      "سم کمېشن ولیکئ. د ورکړې اندازه باید له صفره زیاته وي او ټول مبلغ له ټاکلي حده زیات نه وي.",
    slip: "په رسید کې یوازې اخیستونکي ته د ورکړې مبلغ ښکاري. کمېشن شخصي دی.",
  },
};

// The entered principal is the journal volume. The difference between the two
// legs is the fee, never a third, separately counted cash movement.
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
    throw new RangeError("Invalid hawala amounts");
  const commission = fee ?? 0;
  const sender = amount + (payer === "sender" ? commission : 0);
  const recipient = amount - (payer === "recipient" ? commission : 0);
  if (sender > maxMinor || recipient <= 0) throw new RangeError("Invalid commission");
  return { sender, recipient, commission };
}

function commissionFields(value: HawalaInput): Commission {
  const { commission } = hawalaAmounts(value);
  return commission
    ? { commission_minor: commission, commission_payer: value.commission_payer }
    : {};
}

function draftFee(draft: HawalaDraft): Commission {
  const text = normalizeAmountInput(draft.commission ?? "");
  if (!text || /^(?:0+(?:\.0{0,2})?|\.0{1,2})$/.test(text)) return {};
  const amount = parseAmountInput(text);
  if (!amount) throw new RangeError("Invalid commission");
  return {
    commission_minor: toMinorUnits(amount),
    commission_payer: draft.deductCommission === false ? "sender" : "recipient",
  };
}

// Explicit sides are a different way to enter the same two ledger legs.
// Use integer minor units before subtracting, even for fractional amounts.
function enteredSides(draft: HawalaDraft) {
  const sender = parseAmountInput(draft.senderAmount ?? "");
  const recipient = parseAmountInput(draft.recipientAmount ?? "");
  if (sender === null || recipient === null) throw new RangeError("Invalid hawala amounts");
  const collected = toMinorUnits(sender);
  const paid = toMinorUnits(recipient);
  if (paid > collected) throw new RangeError("Negative hawala commission");
  return { sender: collected, recipient: paid, commission: collected - paid };
}

export function previewHawalaAmounts(draft: HawalaDraft) {
  if (draft.amountMode === "sides") {
    if (!draft.senderAmount?.trim() || !draft.recipientAmount?.trim()) return null;
    return enteredSides(draft);
  }
  const fee = draftFee(draft);
  const amount = parseAmountInput(draft.amount);
  if (!fee.commission_minor || !amount) return null;
  return hawalaAmounts({ ...fee, amount_minor: toMinorUnits(amount) });
}

export function makeHawala(draft: HawalaDraft, enabled: readonly string[]): HawalaInput {
  if (draft.amountMode === "sides") {
    const { sender, recipient, commission } = enteredSides(draft);
    // New slips take the gross amount as their face value. Preserve the
    // original commission basis when correcting a separately charged slip.
    const separate = draft.deductCommission === false;
    const amount = String(fromMinorUnits(separate ? recipient : sender));
    const row = base.makeHawala({ ...draft, amount }, enabled);
    return commission
      ? {
          ...row,
          commission_minor: commission,
          commission_payer: separate ? "sender" : "recipient",
        }
      : row;
  }
  const row = { ...base.makeHawala(draft, enabled), ...draftFee(draft) };
  hawalaAmounts(row);
  return row;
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
export function hawalaInputOf(row: HawalaInput): HawalaInput {
  return { ...base.hawalaInputOf(row), ...commissionFields(row) };
}
export function hawalaRecord(value: unknown): HawalaRecord {
  return { ...base.hawalaRecord(value), ...commissionFields(value as HawalaInput) };
}
export function hawalaHistoryRecord(value: unknown): HawalaHistoryRecord {
  return { ...base.hawalaHistoryRecord(value), ...commissionFields(value as HawalaInput) };
}
export function sameHawalaInput(a: HawalaInput, b: HawalaInput) {
  return (
    base.sameHawalaInput(a, b) &&
    a.commission_minor === b.commission_minor &&
    a.commission_payer === b.commission_payer
  );
}

export function hawalaPayloads(input: HawalaInput, uuid: () => string, recordedAt: number) {
  const amounts = hawalaAmounts(input);
  return base.hawalaPayloads(input, uuid, recordedAt).map((leg) => ({
    ...leg,
    amount_afn: fromMinorUnits(leg.type === "debt" ? amounts.sender : amounts.recipient),
  }));
}

// Use the same two legs for account, credit-limit and drawer calculations.
// An edit reverses the old split before applying the new one.
function forEachLeg(
  previous: HawalaRecord | null,
  next: HawalaInput | null,
  apply: (row: HawalaInput, side: Side, delta: number) => void,
) {
  function applyRow(row: HawalaInput, factor: number) {
    const amounts = hawalaAmounts(row);
    apply(row, "sender", factor * amounts.sender);
    apply(row, "recipient", factor * amounts.recipient);
  }
  if (previous && !previous.cancelled) applyRow(previous, -1);
  if (next && !(next as HawalaRecord).cancelled) applyRow(next, 1);
}

export function hawalaDeltas(previous: HawalaRecord | null, next: HawalaInput | null) {
  const changes = new Map<
    string,
    { relationship_id: string; currency: string; amount_minor: number }
  >();
  forEachLeg(previous, next, (row, side, delta) => {
    const party = row[side];
    if (base.hawalaSettlement(party) !== "ledger") return;
    const relationship_id = party.relationship_id;
    if (!relationship_id) throw new Error("Missing hawala account");
    const currency = row.currency;
    const key = relationship_id + ":" + currency;
    const change = changes.get(key) ?? { relationship_id, currency, amount_minor: 0 };
    change.amount_minor += side === "sender" ? delta : -delta;
    changes.set(key, change);
  });
  return [...changes.values()].filter((change) => change.amount_minor !== 0);
}
export function hawalaCashDeltas(previous: HawalaRecord | null, next: HawalaInput | null) {
  const changes = new Map<string, { currency: string; cash_in: number; cash_out: number }>();
  forEachLeg(previous, next, (row, side, delta) => {
    if (base.hawalaSettlement(row[side]) !== "cash") return;
    const currency = row.currency;
    const change = changes.get(currency) ?? { currency, cash_in: 0, cash_out: 0 };
    change[side === "sender" ? "cash_in" : "cash_out"] += delta;
    changes.set(currency, change);
  });
  return [...changes.values()].filter((change) => change.cash_in !== 0 || change.cash_out !== 0);
}

export function hawalaChangePayloads(
  previous: HawalaRecord,
  input: HawalaInput,
  change: base.HawalaChange,
  uuid: () => string,
  recordedAt: number,
): ReturnType<typeof base.hawalaChangePayloads> {
  const cancel = change.action === "cancel";
  if (
    previous.cancelled ||
    previous.id !== input.id ||
    previous.revision !== change.expected_revision ||
    !transactionUUID.test(change.id) ||
    (!cancel && change.action !== "edit") ||
    !change.reason ||
    change.reason.trim() !== change.reason ||
    Array.from(change.reason).length > 240 ||
    /[\p{Cc}\p{Cs}\u2028-\u202e\u2066-\u2069]/u.test(change.reason) ||
    sameHawalaInput(previous, input) !== cancel
  )
    throw new Error("Invalid hawala change");
  const deltas = hawalaDeltas(previous, cancel ? null : input);
  return deltas.map(({ relationship_id, currency, amount_minor }) => {
    if (Math.abs(amount_minor) > maxMinor) throw new RangeError("Invalid hawala posting");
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

export function hawalaTotals(rows: HawalaRecord[]) {
  const fees = new Map<string, bigint>();
  for (const row of rows) {
    if (row.cancelled) continue;
    fees.set(row.currency, (fees.get(row.currency) ?? 0n) + BigInt(hawalaAmounts(row).commission));
  }
  return base
    .hawalaTotals(rows)
    .map((total) => ({ ...total, commission: fees.get(total.currency) ?? 0n }));
}

// A public instruction must always specify the recipient's actual payout.
// Commission and the amount charged to the sender stay inside the journal.
function payout(row: HawalaInput) {
  return { ...row, amount_minor: hawalaAmounts(row).recipient };
}
export function hawalaSlip(row: HawalaInput, settings?: base.HawalaSettings) {
  return base.hawalaSlip(payout(row), settings);
}
export function hawalaMessage(row: HawalaInput, settings?: base.HawalaSettings) {
  return base.hawalaMessage(payout(row), settings);
}
export function hawalaReceipt(row: HawalaInput, settings?: base.HawalaSettings) {
  return base.hawalaReceipt(payout(row), settings);
}
export const hawalaLink: typeof base.hawalaLink = (row, ...args) =>
  base.hawalaLink(payout(row), ...args);
export const hawalaNativeLink: typeof base.hawalaNativeLink = (row, ...args) =>
  base.hawalaNativeLink(payout(row), ...args);
