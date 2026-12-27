// What stands on the line of an income or expense whose deletion the server did not
// accept. The cash book and the page of income and expenses say the same.
import type { EntryCorrectionReason } from "./entry-correction-model";
import { getLocale } from "./i18n";

const en = {
  refused: "This was not deleted and still counts.",
  role: "This was not deleted and still counts. Ask the owner of this kaata to delete it.",
  changed: "This was not deleted, because it was changed on another phone. Look at it again.",
};

export const refusedDeletionCopy: Record<"en" | "fa" | "ps", typeof en> = {
  en,
  fa: {
    refused: "این حذف نشد و هنوز حساب می‌شود.",
    role: "این حذف نشد و هنوز حساب می‌شود. از مالک این کاتا بخواهید آن را حذف کند.",
    changed: "این حذف نشد، چون در تلفون دیگر تغییر کرده است. دوباره ببینید.",
  },
  ps: {
    refused: "دا ړنګ نه شو او لا حسابېږي.",
    role: "دا ړنګ نه شو او لا حسابېږي. د دې کاټې له مالک وغواړئ چې ړنګ یې کړي.",
    changed: "دا ړنګ نه شو، ځکه چې په بل ټیلیفون کې بدل شوی. بیا یې وګورئ.",
  },
};

/** `reason` is what `read(token)` answers with "refused". `mayDelete`: this person's
 *  right as it is now. Whoever still has it is not sent to the owner. */
export function refusedDeletionText(reason: EntryCorrectionReason, mayDelete: boolean): string {
  const copy = refusedDeletionCopy[getLocale()];
  if (reason === "changed") return copy.changed;
  return reason === "role" && !mayDelete ? copy.role : copy.refused;
}
