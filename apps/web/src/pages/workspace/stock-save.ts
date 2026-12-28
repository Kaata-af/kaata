import type { Lang } from "../../lib/i18n";
import { WebApiError } from "../../lib/web-auth";
import { workspaceCopy } from "./copy";
import { inventoryCopy } from "./inventory-copy";
import { transactionsCopy } from "./transactions-copy";
import { notKept } from "./unsent-copy";

/** Why something wasn't saved. `unsure` when it may have arrived all the same: then only
 *  the very same change may be sent again, never a new one. */
export function saveFailure(cause: unknown, lang: Lang): { text: string; unsure: boolean } {
  const c = workspaceCopy[lang];
  const t = inventoryCopy[lang];
  const unkept = notKept(cause, lang);
  if (unkept) return { text: unkept, unsure: false };
  const refused = cause instanceof WebApiError ? cause : null;
  if (!refused || ![400, 401, 403, 404, 409, 422].includes(refused.status))
    return { text: transactionsCopy[lang].uncertain, unsure: true };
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
