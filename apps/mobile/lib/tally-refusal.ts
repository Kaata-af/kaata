// Why a button of an opened tally did not work, in one sentence. Everything the
// data layer throws ends here, so two buttons never say it differently.
import { SessionChangedError } from "./auth";
import { isSessionEnded } from "./db-tx";
import { SettledChapterError } from "./db";
import { editText, recordText } from "./edit-text";
import { EntryCorrectionError } from "./entry-corrections";
import { RoleGateRejectionError } from "./event-log";
import { t } from "./i18n";
import {
  refusalText,
  sharedRefusal,
  type RecordAction,
  type RefusalContext,
} from "./record-view";
import {
  TabApiError,
  TabAuthUnavailableError,
  TabClosedError,
  TabLinkedEntryError,
  TabPermissionError,
  TabReviewFinalError,
} from "./tabs/errors";

export type TallyRefusal = {
  text: string;
  /** About the credit limit of this one tally: it stands on the row, not in a message. */
  notice: boolean;
  /** Nothing is lost: it waits until the limit was asked. */
  waiting: boolean;
  /** The next ones of a selection would be refused as well. */
  stop: boolean;
};

const answers: readonly RecordAction[] = [
  "accept",
  "reject",
  "keepOld",
  "useNew",
  "keep",
  "yesDelete",
];

/** The code sharedRefusal knows. null: nothing more than "that didn't work". */
export function refusalCode(error: unknown): string | null {
  if (error instanceof TabApiError) return error.status === 0 ? "network" : error.code;
  if (error instanceof TabAuthUnavailableError || error instanceof SessionChangedError)
    return isSessionEnded() ? "signed_out" : "network";
  if (error instanceof TabPermissionError || error instanceof RoleGateRejectionError)
    return "role_insufficient";
  if (error instanceof TabReviewFinalError) return "stale_review";
  if (error instanceof TabClosedError) return "tab_closed";
  // The row was drawn from an older picture. It is read again now.
  if (error instanceof SettledChapterError || error instanceof TabLinkedEntryError)
    return "settled_record";
  return null;
}

export function tallyRefusal(
  error: unknown,
  action: RecordAction,
  context: Pick<RefusalContext, "name" | "owner" | "rights"> & { noAnswer?: boolean },
): TallyRefusal {
  const say = (text: string, more: Partial<TallyRefusal> = {}): TallyRefusal => ({
    text,
    notice: false,
    waiting: false,
    stop: false,
    ...more,
  });
  // By name: the class comes from a module that is loaded only when it is needed.
  if (error instanceof Error && error.name === "CreditMutationAdmissionError") {
    const waiting = (error as Error & { status: string }).status === "pending";
    return say(t(waiting ? "credit.pendingChange" : "credit.refusedChange"), {
      notice: true,
      waiting,
    });
  }
  if (error instanceof EntryCorrectionError)
    return say(recordText(refusalText(error.reason, { ...context, doing: "delete" })));
  const code = refusalCode(error);
  if (code === "credit_confirmation_pending")
    return say(t("credit.pendingChange"), { notice: true, waiting: true });
  // "too_late": it left this phone, and whether it arrived is not known yet.
  if (code === "too_late" || (code === "network" && !answers.includes(action)))
    return say(editText("needsInternet"), { stop: code === "network" });
  const noAnswer = context.noAnswer || answers.includes(action);
  return say(recordText(sharedRefusal(code ?? "", { ...context, noAnswer }).text), {
    stop: code === "network" || code === "signed_out" || code === "role_insufficient",
  });
}
