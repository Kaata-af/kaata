import type { Lang } from "../../lib/i18n";
import { billBookCopy } from "../../lib/mobile-domain";
import { WebApiError } from "../../lib/web-auth";
import { WebLedgerError } from "../../lib/web-ledger-protocol";
import { workspaceCopy } from "./copy";
import { inventoryCopy } from "./inventory-copy";
import { posCopy } from "./inventory-pos-copy";
import { notKept, unsentCopy } from "./unsent-copy";

// prepareTransaction checks the mutation before stock and Gold, prepareLinkedBill
// before the customer and credit checks, and readCheckout before any split leg.
// Access checks and revision conflicts can still hide an earlier successful sale.
/** What a refused sale says, and whether it surely wasn't saved. `unsent` when no try of it
 *  ever left this browser. */
export function saleRefusal(cause: unknown, retry: boolean, lang: Lang, unsent = false) {
  const c = workspaceCopy[lang];
  const b = billBookCopy[lang];
  if (cause instanceof WebApiError) {
    const { status, code } = cause;
    if (status < 400 || status >= 500) return;
    const final = new Map<string, [number, string]>([
      ["credit_limit_exceeded", [422, b.creditLimit]],
      ["bill_requires_private_customer", [422, b.choosePrivate]],
      ["customer_missing", [404, b.customerUnavailable]],
      ["product_missing", [404, posCopy[lang].unavailable]],
      ["bill_entry_rejected", [422, posCopy[lang].balanceRejected]],
      ["pro_required", [403, c.goldRequired]],
    ]).get(code);
    const known = final?.[0] === status;
    // The server looked for this very sale and has nothing of it.
    const definitive = known || (status === 409 && cause.details?.not_saved === true);
    const other = new Map([
      [401, c.sessionEnded],
      [403, c.forbidden],
      [409, inventoryCopy[lang].conflict],
      [426, unsentCopy[lang].update],
    ]).get(status);
    return {
      message: known ? final[1] : (other ?? c.saveError),
      clear:
        !savedBefore(cause) &&
        (retry ? definitive : [400, 401, 403, 404, 409, 422, 426].includes(status)),
    };
  }
  if (cause instanceof WebLedgerError) {
    const message =
      cause.code === "permission_denied"
        ? c.forbidden
        : cause.code === "stale_person" || cause.code === "person_read_only"
          ? b.customerUnavailable
          : notKept(cause, lang);
    if (message || retry) return { message: message ?? c.saveError, clear: !retry || unsent };
  }
}

/** The server has it, and somebody changed it since. */
export const savedBefore = (cause: unknown) =>
  cause instanceof WebApiError && Number(cause.details?.saved_revision) > 0;
