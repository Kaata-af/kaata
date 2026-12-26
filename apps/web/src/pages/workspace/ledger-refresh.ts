import { createContext } from "react";

/**
 * Counts the downloads of the ledger. An unchanged ledger is the same object,
 * so what is read beside it, such as files and credit limits, follows this.
 */
export const LedgerRefresh = createContext(0);
