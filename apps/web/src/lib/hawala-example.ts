import { normalizeAmountInput, parseAmountInput } from "../../../mobile/lib/money";
import { makeHawala, hawalaAmounts, hawalaSlip, hawalaMessage } from "./web-hawala";

export const exampleCurrencies = ["AFN", "USD", "PKR"];
export const initialHawala = {
  sender: "Ahmad",
  recipient: "Farid",
  senderAmount: "15,000",
  recipientAmount: "14,900",
  currency: "AFN",
  reversed: false,
};

export type Example = typeof initialHawala;

// Accept correctly grouped amounts when pasting the demo’s formatted figures.
function ungroup(text: string) {
  const raw = normalizeAmountInput(text);
  return /^[1-9]\d{0,2}(?:[,٬]\d{3})+(?:\.\d{0,2})?$/.test(raw) ? raw.replace(/[,٬]/g, "") : raw;
}

export function calculateExample(fields: Example) {
  const senderAmount = ungroup(fields.senderAmount);
  const recipientAmount = ungroup(fields.recipientAmount);
  const paid = parseAmountInput(senderAmount);
  const payout = parseAmountInput(recipientAmount);
  if (!paid) return { error: "senderAmount" } as const;
  if (!payout) return { error: "recipientAmount" } as const;
  if (payout > paid) return { error: "excess" } as const;
  for (const side of ["sender", "recipient"] as const) {
    if (
      !fields[side].trim() ||
      fields[side].length > 48 ||
      /[\p{Cc}\p{Cs}\u2028-\u202e\u2066-\u2069]/u.test(fields[side])
    )
      return { error: side } as const;
  }
  // The public example never creates a workspace, reserves a slip number, or writes a record.
  const row = makeHawala(
    {
      id: "00000000-0000-0000-0000-000000000001",
      number: "DEMO-1042",
      direction: "sent",
      origin: fields.reversed ? "هرات" : "کابل",
      destination: fields.reversed ? "کابل" : "هرات",
      district: "",
      sender: { name: fields.sender, phone: "" },
      recipient: { name: fields.recipient, phone: "" },
      amountMode: "sides",
      amount: "",
      senderAmount,
      recipientAmount,
      currency: fields.currency,
      occurred_at_ms: Date.UTC(2026, 10, 14, 8),
    },
    exampleCurrencies,
  );
  return { amounts: hawalaAmounts(row), row };
}

export const sampleNotice = "نمونهٔ آموزشی کاتا — اعتبار مالی ندارد";

export function exampleSlip(row: ReturnType<typeof makeHawala>) {
  return { slip: hawalaSlip(row), message: sampleNotice + "\n" + hawalaMessage(row) };
}
