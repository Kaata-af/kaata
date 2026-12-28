// What opens under a line of a product's stock history: where it came from, a bill, a
// purchase, a customer's tally, or a change of the stock, which can be undone.
import { useState } from "react";
import { View } from "react-native";
import { billNumber } from "../lib/bill-book";
import { getAppMetaSync, isSessionEnded } from "../lib/db-tx";
import { actionAbout, editText } from "../lib/edit-text";
import { getLocale } from "../lib/i18n";
import { inventoryCopy } from "../lib/inventory-copy";
import type { Movement, Product } from "../lib/inventory-model";
import { adjustmentUndoSupportKey } from "../lib/inventory-store";
import type { AdjustmentUndoReason } from "../lib/inventory-undo-types";
import { useLedgerRefresh } from "../lib/ledger-events";
import { stockMovementSource } from "../lib/ledger-source";
import { readLineTally, type LineTally } from "../lib/line-tally";
import { stockProblem } from "../lib/inventory-view";
import type { RecordText } from "../lib/record-view";
import { changeText } from "../lib/stock-text";
import { transactionCopy } from "../lib/transaction-copy";
import { transactionTime } from "../lib/transaction-view";
import type { Inventory } from "./InventoryControls";
import { RecordActions, recordBarButton, type BarButton } from "./RecordActions";
import { TallyReasons } from "./TallyOpened";

/** What the last try to undo a stock change came to. */
export type UndoOutcome = AdjustmentUndoReason | "done";

export type StockLineActions = {
  openBill: (movement: Movement) => void;
  /** The form of the sale or purchase. */
  openTransaction: (movement: Movement) => void;
  openTally: (tally: LineTally, movement: Movement) => void;
  /** `read` looks at the tally again, for what became of it. */
  bringCustomerBack: (
    tally: LineTally,
    movement: Movement,
    read: () => LineTally | null,
  ) => void;
  adjust: () => void;
  undo: (movement: Movement) => void;
  review: () => void;
  upgrade: () => void;
  signIn: () => void;
};

export function StockLineDetails({
  movement: m,
  product,
  inventory,
  short,
  outcome,
  busy,
  disabled,
  manage,
  manageLocked,
  upgradeLabel,
  actions,
  isScrolling,
}: {
  movement: Movement;
  product: Product;
  inventory: Inventory;
  /** Undoing it would take more out of the stock than there is. */
  short: boolean;
  outcome?: UndoOutcome;
  /** This line is doing something right now. */
  busy: boolean;
  /** Something on the page is. */
  disabled: boolean;
  manage: boolean;
  /** The role may, but Gold is over. */
  manageLocked: boolean;
  /** Said by a screen reader after the word of a locked button. */
  upgradeLabel: string;
  actions: StockLineActions;
  isScrolling: () => boolean;
}) {
  const vault = inventory.vaultId;
  const source = stockMovementSource(m);
  // Read with the first frame of the opened line. Another phone or this one can
  // change the tally or the customer while it is open.
  const [, reread] = useState(0);
  useLedgerRefresh(vault, () => reread((count) => count + 1));
  const reasons: RecordText[] = [];
  let start: BarButton | null = null;
  let end: BarButton | null = null;
  const off = { disabled };
  const about = changeText(getLocale(), product, m);
  const adjust = (): BarButton => ({
    label: inventoryCopy[getLocale()].adjust,
    icon: manageLocked ? "lock-closed-outline" : "swap-vertical-outline",
    accessibilityLabel: manageLocked
      ? actionAbout(inventoryCopy[getLocale()].adjust, upgradeLabel)
      : undefined,
    onPress: manageLocked ? actions.upgrade : actions.adjust,
    disabled,
  });
  const lead = (label: string, icon: BarButton["icon"], onPress: () => void): BarButton => ({
    label,
    icon,
    onPress,
    accessibilityLabel: actionAbout(label, about),
    disabled,
  });
  const date = { date: { date: transactionTime(m.date) } };
  if (source?.kind === "bill") {
    const number = { text: source.number ?? billNumber(source.id) };
    reasons.push({ key: "whyBill", values: { number } });
    start = recordBarButton(
      { action: "openBill", values: { number } },
      () => actions.openBill(m),
      off,
    );
  } else if (source?.kind === "transaction") {
    const purchase = m.kind === "purchase";
    reasons.push({ key: purchase ? "fromPurchase" : "fromSale", values: date });
    start = lead(editText(purchase ? "openPurchase" : "openSale"), "open-outline", () =>
      actions.openTransaction(m),
    );
  } else if (source?.kind === "customer-entry") {
    const read = () => (vault ? readLineTally(vault, source) : null);
    const tally = read();
    if (!tally) reasons.push({ key: "fromTallyOnly" });
    else if (tally.removed) {
      reasons.push({ key: "cashOrphan", values: { name: { text: tally.name } } });
      if (inventory.book.canEdit)
        start = recordBarButton(
          { action: "bringBack" },
          () => actions.bringCustomerBack(tally, m, read),
          { about: tally.name, busy, disabled },
        );
    } else {
      reasons.push({ key: "fromTally", values: { name: { text: tally.name } } });
      start = lead(editText("openTally"), "open-outline", () => actions.openTally(tally, m));
    }
  } else if (m.kind === "adjustment" && (m.undoneByAdjustmentId || outcome === "done"))
    reasons.push({ key: "adjustUndone" });
  else if (m.undoesAdjustmentId || outcome === "is_undo") reasons.push({ key: "adjustIsUndo" });
  else if (stockProblem(m) || stockProblem(product)) {
    // The line, or the page above it, says what happened.
    start = lead(transactionCopy[getLocale()].review, "alert-circle-outline", actions.review);
  } else if (isSessionEnded()) {
    reasons.push({ key: "signedOut" });
    start = recordBarButton({ action: "signIn" }, actions.signIn, off);
  } else if (!manage && !manageLocked)
    reasons.push({ key: "whyView", values: { owner: { word: "ownerWord" } } });
  else if (product.archived)
    reasons.push({ key: "whyRemoved", values: { name: { text: product.name } } });
  else if (m.kind === "opening") {
    reasons.push({ key: "fromOpening" });
    start = adjust();
  } else if (manageLocked) {
    reasons.push({ key: "adjustWhy" });
    end = {
      label: editText("undoAdjust"),
      icon: "lock-closed-outline",
      accessibilityLabel: actionAbout(editText("undoAdjust"), upgradeLabel),
      onPress: actions.upgrade,
      disabled,
    };
  } else if (m.status === "pending") reasons.push({ key: "whySending" });
  else if (!inventory.onlineAccount || outcome === "sign_in_required") {
    reasons.push({ key: "signedOut" });
    start = recordBarButton({ action: "signIn" }, actions.signIn, off);
  } else if (
    outcome === "not_available_yet" ||
    !vault ||
    getAppMetaSync(adjustmentUndoSupportKey(vault)) !== "1"
  ) {
    reasons.push({ key: "adjustAgain" });
    start = adjust();
  } else if (short || outcome === "negative_stock") {
    reasons.push({ key: "undoAdjustShort" });
    start = adjust();
  } else if (outcome === "missing" || outcome === "product_missing")
    reasons.push({ key: "whyGone" });
  else if (outcome === "forbidden")
    reasons.push({ key: "whyView", values: { owner: { word: "ownerWord" } } });
  else {
    const said: Partial<Record<UndoOutcome, RecordText>> = {
      pending: { key: "undoAdjustLater" },
      changed: { key: "changedSince" },
      not_adjustment: { key: "failed" },
      unavailable: { key: "failed" },
    };
    reasons.push((outcome && said[outcome]) || { key: "adjustWhy" });
    end = {
      label: editText("undoAdjust"),
      icon: "arrow-undo-outline",
      accessibilityLabel: actionAbout(editText("undoAdjust"), about),
      onPress: () => actions.undo(m),
      busy,
      disabled,
    };
  }
  return (
    <>
      <View accessibilityLiveRegion="polite">
        <TallyReasons reasons={reasons} />
      </View>
      <RecordActions
        testID="stock-line-actions"
        start={start}
        end={end}
        isScrolling={isScrolling}
      />
    </>
  );
}
