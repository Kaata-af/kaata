import type { Product } from "./inventory-model";
import { stockProblem } from "./inventory-view";

type Rights = {
  /** Without Gold the buttons stay where they are, with a lock, and lead to Gold. */
  locked: { manage: boolean; trade: boolean };
  canManage: boolean;
  canCreate: boolean;
  canAccessTransactions: boolean;
};
export type ProductVerb = "sell" | "buy" | "correct";

/** What this person may do with this product now. The list's menu and the product's
 *  page ask the same question, so they never offer different things. */
export function productRights(product: Product, rights: Rights) {
  const sound = !stockProblem(product);
  const here = sound && !product.archived;
  const canTrade = here && rights.canAccessTransactions && rights.canCreate;
  const trade = canTrade || (here && rights.canAccessTransactions && rights.locked.trade);
  const canManage = sound && rights.canManage;
  const manage = canManage || (sound && rights.locked.manage);
  const verbs: ProductVerb[] = [];
  if (trade) verbs.push("sell", "buy");
  if (manage && !product.archived) verbs.push("correct");
  return {
    verbs,
    canTrade,
    canManage,
    /** Edit, sizes, removing and bringing back are shown. */
    manage,
    onlyLooking: sound && !manage && !trade,
  };
}
