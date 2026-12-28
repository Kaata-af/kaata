// The bill that somebody is putting together in Inventory. It stays when the page is left
// and when Android closes the app: it lives in this phone's own small store (app_meta),
// per account and kaata, and is never sent anywhere. It goes when it was saved or emptied,
// after a sign-out, and with its kaata.
//
// Inventory can be open twice, as a tab of Home and as a page of its own. Both show the
// same bill, so what was sold on one doesn't wait on the other to be sold again.
import {
  getAppMetaSync,
  getDb,
  getLimitedState,
  isSessionEnded,
  onAccountIdentityChanged,
  onBookContextChanged,
  setAppMetaInTx,
} from "./db-tx";
import { emptySale, type SaleBill } from "./sale-bill";

const PREFIX = "running_bill_v1:";

export type RunningBill = {
  sale: SaleBill;
  /** Products whose price changed since it was put on the bill, until somebody saw it. */
  repriced: readonly string[];
};

export const runningBillKey = (account: string | null, vault: string) =>
  `${PREFIX}${account ?? "local"}:${vault}`;
const vaultOf = (key: string) => key.slice(key.lastIndexOf(":") + 1);

const bills = new Map<string, RunningBill>();
const listeners = new Set<() => void>();
let writing: Promise<unknown> = Promise.resolve();
let swept = false;

const texts = ["number", "note", "customer", "date", "currency", "discount"] as const;
const lineTexts = ["name", "quantity", "price"] as const;

function read(key: string): SaleBill | null {
  try {
    const sale = JSON.parse(getAppMetaSync(key) || "null") as SaleBill | null;
    return sale &&
      texts.every((name) => typeof sale[name] === "string") &&
      Array.isArray(sale.items) &&
      sale.items.length > 0 &&
      sale.items.every(
        (line) =>
          Number.isSafeInteger(line?.key) &&
          lineTexts.every((name) => typeof line[name] === "string"),
      )
      ? sale
      : null;
  } catch {
    // A bill that can't be read must not keep Inventory from opening.
    return null;
  }
}

const inOrder = (work: () => Promise<unknown>) => {
  writing = writing.then(work).catch((error) => console.warn("[running-bill] not kept", error));
};
const changed = () => {
  for (const listener of [...listeners]) listener();
};

/** Right away, so the bill stands there on the first frame. */
export function runningBill(key: string): RunningBill {
  if (!swept) {
    swept = true;
    sweep();
  }
  let bill = bills.get(key);
  if (!bill) {
    bill = { sale: (!isSessionEnded() && read(key)) || emptySale(), repriced: [] };
    bills.set(key, bill);
  }
  return bill;
}

export function keepRunningBill(key: string, sale: SaleBill, repriced: readonly string[] = []) {
  // An answer that comes after the sign-out brings nothing back.
  if (isSessionEnded()) return;
  const bill = { sale, repriced };
  bills.set(key, bill);
  inOrder(async () => {
    // Somebody types faster than the phone writes. Only the last one counts.
    if (bills.get(key) !== bill) return;
    const db = await getDb();
    if (sale.items.length) await setAppMetaInTx(db, key, JSON.stringify(sale));
    else await db.runAsync("DELETE FROM app_meta WHERE key=?", key);
  });
  changed();
}

/** Bills of an account that signed out, and of kaatas that were deleted or left. */
function sweep() {
  const ended = isSessionEnded();
  inOrder(async () => {
    const db = await getDb();
    const kept = await db.getAllAsync<{ key: string }>(
      "SELECT key FROM app_meta WHERE key GLOB ?",
      PREFIX + "*",
    );
    const known = [...new Set([...kept.map(({ key }) => key), ...bills.keys()])];
    if (!known.length) return;
    const open = new Set(getLimitedState().books.map(({ id }) => id));
    for (const { id } of await db.getAllAsync<{ id: string }>(
      "SELECT id FROM vaults WHERE archived_at IS NULL",
    ))
      open.add(id);
    const over = known.filter((key) => ended || !open.has(vaultOf(key)));
    for (const key of over) {
      bills.delete(key);
      await db.runAsync("DELETE FROM app_meta WHERE key=?", key);
    }
    if (over.length) changed();
  });
}
onAccountIdentityChanged(() => {
  if (isSessionEnded()) {
    bills.clear();
    changed();
  }
  sweep();
});
onBookContextChanged(sweep);

export function onRunningBill(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** For tests, and before something that must not lose the last key press. */
export const runningBillWritten = (): Promise<unknown> => writing;
