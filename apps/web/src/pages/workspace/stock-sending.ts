import type { Lang } from "../../lib/i18n";
import { inventoryRecord, transactionRecord, type InventoryRecord } from "../../lib/mobile-domain";
import { WebApiError } from "../../lib/web-auth";
import type { InventoryChange } from "../../lib/web-inventory";
import type { Transaction, TransactionChange } from "../../lib/web-transactions";
import { PhotoNotSaved, saveFailure } from "./stock-save";
import { unsentCopy } from "./unsent-copy";

// A purchase or a correction is kept in this tab before it is sent. Its answer can get lost
// together with the form: the connection breaks, or the page is loaded again. Written a
// second time it would be there twice, so the very same change is sent again.

type Tab = Pick<Storage, "getItem" | "setItem" | "removeItem">;
/** The storage of this tab. A browser that refuses it fails only where it is used. */
export const thisTab: Tab = {
  getItem: (key) => window.sessionStorage.getItem(key),
  setItem: (key, value) => window.sessionStorage.setItem(key, value),
  removeItem: (key) => window.sessionStorage.removeItem(key),
};
export type StockChange = TransactionChange | InventoryChange;
export type StockSaved = Transaction | InventoryRecord;
export type Sending<Change = StockChange> = {
  change: Change;
  /** The version that the person changed. */
  base?: string;
};

export const stockSendingKey = (account: string, vaultID: string) =>
  `kaata_stock_sending:${account}:${vaultID}`;

export const isTrade = (change: StockChange): change is TransactionChange =>
  change.kind === "sale" || change.kind === "purchase";

/** What this tab sent without learning whether it arrived. */
export function readSending(storage: Tab, key: string): Sending | undefined {
  try {
    const kept = JSON.parse(storage.getItem(key) ?? "null") as Sending | null;
    if (!kept) return;
    const row = { ...kept.change, revision: kept.change.base_revision };
    if (isTrade(kept.change)) transactionRecord(row, true);
    else inventoryRecord(row, true);
    return kept;
  } catch {
    /* Nothing that can be sent again. */
  }
}

// Something new has an id that nobody else can have made. When it was changed since, it
// arrived all the same.
const isThere = <Row extends { mutation_id: string }>(row: Row | undefined, sent: StockChange) =>
  row && (!sent.base_revision || row.mutation_id === sent.mutation_id) ? row : undefined;

/** The change as it is among the saved ones, once a refresh brought it. */
export const arrivedTrade = (
  change: TransactionChange,
  transactions?: ReadonlyMap<string, Transaction>,
) => isThere(transactions?.get(change.id), change);
export const arrivedStock = (
  change: InventoryChange,
  records?: ReadonlyMap<string, InventoryRecord>,
) => isThere(records?.get(`${change.kind}:${change.id}`), change);

/** A product that waited in this browser when its photo was refused. Once the server has the
 *  product, the photo can go there. */
export function productForPhoto(
  kept: InventoryRecord | undefined,
  live: InventoryRecord | undefined,
): InventoryRecord | undefined {
  return kept && live && live.revision > kept.revision
    ? { ...kept, revision: live.revision }
    : kept;
}

export type SendResult<Saved> =
  | { is: "saved"; saved: Saved }
  /** It arrived the first time, and somebody changed it since. */
  | { is: "before" }
  | { is: "refused" | "unsure"; text: string; cause?: unknown };

/** Sends one change and says what became of it. `again` when it was sent before. */
export async function sendOnce<Saved>(
  storage: Tab,
  key: string,
  sending: Sending<StockChange>,
  again: boolean,
  send: () => Promise<Saved>,
  lang: Lang,
  gone: () => boolean = () => false,
): Promise<SendResult<Saved> | undefined> {
  const forget = () => {
    try {
      storage.removeItem(key);
    } catch {
      /* It is looked for among the saved ones before it is sent again. */
    }
  };
  try {
    storage.setItem(key, JSON.stringify(sending));
  } catch {
    return { is: again ? "unsure" : "refused", text: unsentCopy[lang].storage };
  }
  try {
    const saved = await send();
    // The page left it, so nobody saw the answer. It is found again when the page is back.
    if (gone()) return;
    forget();
    return { is: "saved", saved };
  } catch (cause) {
    if (gone()) return;
    if (
      cause instanceof WebApiError &&
      cause.status === 409 &&
      Number(cause.details?.saved_revision) > 0
    ) {
      forget();
      return { is: "before" };
    }
    const { text, unsure } = saveFailure(cause, lang, again);
    // Without its photo the product is there.
    if (!unsure || cause instanceof PhotoNotSaved) forget();
    return { is: unsure ? "unsure" : "refused", text, cause };
  }
}
