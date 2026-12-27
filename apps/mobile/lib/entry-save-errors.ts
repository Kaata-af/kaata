// Why a tally was not saved, in words. Nothing was written when one of these is
// shown, so what was typed stays and Save can be pressed again.
import { EntryEditChangedError, EntryEditCurrencyDisabledError, SettledChapterError } from "./db";
import { EventSigningUnavailableError, RoleGateRejectionError } from "./event-log";
import type { t } from "./i18n";
import { EntryCurrencyBaselineRequiredError } from "./projection/errors";
import {
  TabApiError,
  TabAuthUnavailableError,
  TabClosedError,
  TabLinkedEntryError,
  TabPermissionError,
} from "./tabs/errors";

type TextKey = Parameters<typeof t>[0];

const sharedCodes: Readonly<Record<string, TextKey>> = {
  one_way_read_only: "tab.recordingMode.oneWayReadOnly",
  shared_account_currency_history: "tab.group.currencyHistory",
  shared_account_pending: "tab.group.pending",
  shared_account_source_unsynced: "tab.group.syncFirst",
  shared_history_pending: "tab.history.pending",
  shared_account_unsupported: "tab.link.serverUpdate",
  multi_currency_tabs_unsupported: "tab.link.serverUpdate",
  shared_account_upgrade_required: "tab.link.clientUpdate",
  shared_account_closed: "tab.closed",
  shared_account_conflict: "tab.group.conflict",
  shared_account_changed: "tab.history.changed",
  credit_limit_exceeded: "credit.blocked",
};

export function saveErrorKey(error: unknown): TextKey {
  // By name: the class comes from a module that is loaded only when it is needed.
  if (error instanceof Error && error.name === "CreditMutationAdmissionError")
    return (error as Error & { status: string }).status === "pending"
      ? "credit.pendingChange"
      : "credit.refusedChange";
  if (error instanceof EntryCurrencyBaselineRequiredError) return "entry.currency.needsSync";
  if (error instanceof EntryEditChangedError) return "entry.edit.changed";
  if (error instanceof EntryEditCurrencyDisabledError) return "entry.currency.disabled";
  if (error instanceof SettledChapterError) return "entry.settledLocked";
  if (error instanceof TabLinkedEntryError) return "tab.editLocked";
  // Not "try again": a demotion that landed a moment ago stays.
  if (error instanceof RoleGateRejectionError || error instanceof TabPermissionError)
    return "entry.roleDenied";
  if (error instanceof EventSigningUnavailableError) return "entry.signingUnavailable";
  if (error instanceof TabAuthUnavailableError) return "tab.needsConnection";
  if (error instanceof TabClosedError) return "tab.closed";
  if (error instanceof TabApiError) {
    if (sharedCodes[error.code]) return sharedCodes[error.code];
    if (error.status === 0) return "tab.needsConnection";
  }
  return "entry.saveFailed";
}
