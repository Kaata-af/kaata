import type { CashMovement } from "./cash-book-model";
import type { Movement } from "./inventory-model";
import type { TransactionInput } from "./transaction-model";

export type LedgerMovementSource =
  | { kind: "bill"; id: string; number?: string }
  | { kind: "transaction"; id: string; transactionKind?: TransactionInput["kind"] }
  | { kind: "customer-entry"; id: string; entryKind: "private" | "shared" }
  | { kind: "hawala"; id: string }
  | { kind: "exchange"; id: string };

export function stockMovementSource(movement: Movement): LedgerMovementSource | null {
  const { kind, id, billNumber } = movement;
  switch (kind) {
    case "private":
    case "shared":
      return { kind: "customer-entry", id, entryKind: kind };
    case "sale":
      if (movement.bill) return { kind: "bill", id, ...(billNumber && { number: billNumber }) };
      return { kind: "transaction", id, transactionKind: kind };
    case "purchase":
      return { kind: "transaction", id, transactionKind: kind };
    case "opening":
    case "adjustment":
      return null;
  }
}

export function cashMovementSource(movement: CashMovement): LedgerMovementSource {
  const { source, id, transaction } = movement;
  switch (source) {
    case "private":
    case "shared":
      return { kind: "customer-entry", id, entryKind: source };
    case "transaction":
      if (transaction?.bill) {
        const { number } = transaction.bill;
        return { kind: "bill", id, ...(number && { number }) };
      }
      return { kind: "transaction", id, ...(transaction && { transactionKind: transaction.kind }) };
    case "hawala":
      return { kind: "hawala", id: movement.token };
    case "exchange":
      return { kind: "exchange", id };
  }
}
