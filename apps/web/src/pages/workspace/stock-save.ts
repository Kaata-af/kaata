import type { Lang } from "../../lib/i18n";
import { WebApiError } from "../../lib/web-auth";
import { workspaceCopy } from "./copy";
import { inventoryCopy } from "./inventory-copy";
import { transactionsCopy } from "./transactions-copy";
import { notKept } from "./unsent-copy";

/** The product is saved, its photo is not. */
export class PhotoNotSaved extends Error {
  /** Somebody else changed the photo, so sending this one again can't help. */
  readonly changed: boolean;
  constructor(cause: unknown) {
    super("Product photo not saved");
    this.changed = cause instanceof WebApiError && cause.code === "product_photo_changed";
  }
}

// The server looks for the first try before it gives one of these answers.
const afterLooking = new Set(["403 pro_required", "404 product_missing", "409 sku_in_use"]);
/** The answer to a second try that also says that the first one never arrived. */
export const neverArrived = ({ status, code, details }: WebApiError) =>
  !details?.saved_revision &&
  (details?.not_saved === true || afterLooking.has(`${status} ${code}`));

/** Why something wasn't saved. `unsure` when it may have arrived all the same: then only
 *  the very same change may be sent again, never a new one. `again` when it was sent before. */
export function saveFailure(
  cause: unknown,
  lang: Lang,
  again = false,
): { text: string; unsure: boolean } {
  const c = workspaceCopy[lang];
  const t = inventoryCopy[lang];
  if (cause instanceof PhotoNotSaved)
    return { text: cause.changed ? t.photoChanged : t.photoPartial, unsure: !cause.changed };
  const unkept = notKept(cause, lang);
  if (unkept) return { text: unkept, unsure: again };
  const refused = cause instanceof WebApiError ? cause : null;
  if (!refused || ![400, 401, 403, 404, 409, 422].includes(refused.status))
    return { text: transactionsCopy[lang].uncertain, unsure: true };
  // A refusal of the second try says nothing about the first one.
  if (again && !neverArrived(refused)) {
    const text =
      refused.status === 401
        ? c.sessionEnded
        : refused.status === 403
          ? c.forbidden
          : transactionsCopy[lang].uncertain;
    return { text, unsure: true };
  }
  const text =
    refused.code === "sku_in_use"
      ? t.duplicate
      : refused.status === 409
        ? t.conflict
        : refused.code === "pro_required"
          ? c.goldRequired
          : refused.status === 403
            ? c.forbidden
            : c.saveError;
  return { text, unsure: false };
}
