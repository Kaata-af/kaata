import { ungroup } from "./example-amounts";
import {
  hawalaAmounts,
  hawalaCashDeltas,
  hawalaDeltas,
  hawalaSlip,
  makeHawala,
} from "./web-hawala";
import { parseAmountInput } from "../../../mobile/lib/money";

// One day at a counter in Kabul. A colleague in Herat pays out the first
// hawala and sends the second, so both of them go on that one account.
export const sampleHawalas = {
  sent: { number: "1042", pays: "25,000", gets: "24,900" },
  received: { number: "1043", pays: "10,050", gets: "10,000" },
} as const;
export type SampleDirection = keyof typeof sampleHawalas;
export type SampleAmounts = { pays: string; gets: string };

const colleague = {
  name: "صراف هرات",
  phone: "",
  relationship_id: "00000000-0000-0000-0000-00000000000a",
  settlement: "ledger" as const,
};
const customer = (name: string) => ({ name, phone: "", settlement: "cash" as const });

/** What one hawala does to the till and to the colleague's account. */
export function sampleHawala(direction: SampleDirection, { pays, gets }: SampleAmounts) {
  const senderAmount = ungroup(pays);
  const recipientAmount = ungroup(gets);
  const paid = parseAmountInput(senderAmount);
  const payout = parseAmountInput(recipientAmount);
  if (!paid) return { error: "pays" } as const;
  if (!payout) return { error: "gets" } as const;
  if (payout > paid) return { error: "excess" } as const;
  const sent = direction === "sent";
  // The public example never creates a workspace, reserves a slip number, or writes a record.
  const row = makeHawala(
    {
      id: "00000000-0000-0000-0000-000000000001",
      number: sampleHawalas[direction].number,
      direction,
      origin: sent ? "کابل" : "هرات",
      destination: sent ? "هرات" : "کابل",
      district: "",
      sender: sent ? customer("احمد") : colleague,
      recipient: sent ? colleague : customer("زهرا"),
      amountMode: "sides",
      amount: "",
      senderAmount,
      recipientAmount,
      currency: "AFN",
      occurred_at_ms: Date.UTC(2026, 11, 26, 8),
    },
    ["AFN"],
  );
  const [cash] = hawalaCashDeltas(null, row);
  const [account] = hawalaDeltas(null, row);
  return {
    commission: hawalaAmounts(row).commission,
    /** Into the till, or out of it. */
    cash: cash.cash_in - cash.cash_out,
    /** Above zero the colleague owes you, below it you owe them. */
    account: account.amount_minor,
  };
}

/** The slip the first customer takes home. It never shows the commission. */
export function sampleSlip() {
  const { number, pays, gets } = sampleHawalas.sent;
  return hawalaSlip(
    makeHawala(
      {
        id: "00000000-0000-0000-0000-000000000001",
        number,
        direction: "sent",
        origin: "کابل",
        destination: "هرات",
        district: "",
        sender: customer("احمد"),
        recipient: customer("فرید"),
        amountMode: "sides",
        amount: "",
        senderAmount: ungroup(pays),
        recipientAmount: ungroup(gets),
        currency: "AFN",
        occurred_at_ms: Date.UTC(2026, 11, 26, 8),
      },
      ["AFN"],
    ),
  );
}
