// What happens to the money of each side when a hawala is cancelled or an unsent
// one is deleted. It only reads the balances. The amounts are the ones of the
// hawala itself, and every currency stays its own.
import { getDb, getPerson } from "./db";
import { hawalaCashSides, hawalaDeltas, type HawalaInput } from "./hawala-model";
import { hawalaCounts, type HawalaRow } from "./hawala-queue";
import { toMinorUnits } from "./money";
import { balanceText, type RecordQuestion, type RecordText, type RecordValue } from "./record-view";

/** Signed hundredths of each linked account in the currency of the hawala, as the
 *  customer's page shows them. An account that isn't known for sure is left out. */
export type HawalaBalances = Readonly<Record<string, number>>;

export type HawalaSide = {
  side: "sender" | "recipient";
  name: string;
  lines: readonly RecordText[];
};

type Side = HawalaSide["side"];
const sides: readonly Side[] = ["sender", "recipient"];
const money = (minor: number, currency: string): RecordValue => ({
  money: { minor: Math.abs(minor), currency },
});

/** What this hawala adds to the account of one side. 0 when it is settled in cash. */
function effectOn(input: HawalaInput, side: Side): number {
  const id = input[side].relationship_id;
  return (
    hawalaDeltas(null, { ...input, cancelled: false } as HawalaInput).find(
      (delta) => delta.relationship_id === id,
    )?.amount_minor ?? 0
  );
}

/** Sender and recipient, each with what changes for them. */
export function hawalaSides(input: HawalaInput, balances: HawalaBalances): HawalaSide[] {
  const { currency } = input;
  const cash = hawalaCashSides({ ...input, cancelled: false });
  return sides.map((side) => {
    const { name, relationship_id: id } = input[side];
    const lines: RecordText[] = [];
    const paid = side === "sender" ? cash.cash_in : cash.cash_out;
    if (paid)
      lines.push({
        key: side === "sender" ? "hawalaCashIn" : "hawalaCashOut",
        values: { amount: money(paid, currency) },
      });
    else {
      const effect = effectOn(input, side);
      if (effect)
        lines.push({
          key: effect > 0 ? "theyOweLess" : "youOweLess",
          values: { name: { text: name }, amount: money(effect, currency) },
        });
      const before = id === undefined ? undefined : balances[id];
      if (effect && before !== undefined && Number.isSafeInteger(before - effect))
        lines.push(balanceText(name, before - effect, currency));
    }
    return { side, name, lines };
  });
}

/** Reads the balances, for the words before the question. A balance that doesn't
 *  hold the whole hawala yet, because its tallies are still on their way, is left
 *  out: the sum afterwards would be wrong. */
export async function readHawalaBalances(vault: string, row: HawalaRow): Promise<HawalaBalances> {
  const found: Record<string, number> = {};
  if (!hawalaCounts(row)) return found;
  const db = await getDb();
  for (const side of sides) {
    const id = row[side].relationship_id;
    const effect = effectOn(row, side);
    if (!id || !effect) continue;
    const account = await db.getFirstAsync<{ person: string }>(
      "SELECT user_b_id AS person FROM relationships WHERE id=? AND vault_id=?",
      id,
      vault,
    );
    const tallies = await db.getAllAsync<{ type: string; amount: number }>(
      `SELECT type,amount_afn AS amount FROM entries
       WHERE vault_id=? AND relationship_id=? AND hawala_id=? AND currency=? AND deleted_at IS NULL`,
      vault,
      id,
      row.id,
      row.currency,
    );
    const counted = tallies.reduce(
      (sum, { type, amount }) => sum + (type === "debt" ? 1 : -1) * toMinorUnits(amount),
      0,
    );
    if (!account || counted !== effect) continue;
    const person = await getPerson(account.person, row.currency);
    if (person) found[id] = toMinorUnits(person.balance);
  }
  return found;
}

/** Before a hawala that is only on this phone leaves it. `uncertain`: another
 *  account recorded it here, and nobody knows whether it went out. */
export function deleteHawalaQuestion(row: HawalaRow, balances: HawalaBalances): RecordQuestion {
  const body: RecordText[] = [];
  if (hawalaCounts(row)) {
    for (const { side, lines } of hawalaSides(row, balances))
      if (effectOn(row, side)) body.push(lines.at(-1)!);
    const { cash_in, cash_out } = hawalaCashSides(row);
    const cash = cash_in - cash_out;
    if (cash)
      body.push({
        key: cash > 0 ? "cashMinus" : "cashPlus",
        values: { amount: money(cash, row.currency) },
      });
  } else if (row.unsent?.status !== "uncertain") body.push({ key: "hawalaNeverSent" });
  body.push({ key: "cantUndo" });
  return {
    title: { key: "askDeleteHawala" },
    about: {
      lead: [{ text: `#${row.number}` }, money(row.amount_minor, row.currency)],
      date: row.occurred_at_ms,
      note: null,
    },
    body,
    confirm: "delete",
    red: true,
    undo: false,
  };
}
