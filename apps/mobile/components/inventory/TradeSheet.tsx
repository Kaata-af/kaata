import { useEffect, useRef, useState } from "react";
import { Keyboard, StyleSheet, Text, View } from "react-native";
import {
  amountLabelWithCurrency,
  getCurrencyLabel,
  getEnabledCurrencies,
} from "../../lib/currency";
import { editText } from "../../lib/edit-text";
import { t } from "../../lib/i18n";
import { inventoryCopy } from "../../lib/inventory-copy";
import type { Product } from "../../lib/inventory-model";
import {
  prepareTrade,
  sameTradeProduct,
  type TradeDraft,
  type TradeKind,
} from "../../lib/inventory-trade";
import { originalFactor, suggestPriceMinor } from "../../lib/inventory-units";
import { activeSizes, stepQuantity } from "../../lib/stock-correct";
import { balanceText, commaText, moneyText, say } from "../../lib/stock-text";
import { space, typography } from "../../lib/tokens";
import { transactionCopy } from "../../lib/transaction-copy";
import { transactionDay } from "../../lib/transaction-date";
import { Button } from "../Button";
import { FormField, LTR_INPUT } from "../FormField";
import { priceInput, type Inventory } from "../InventoryControls";
import { queuePendingToast } from "../Toast";
import { useDraftDismissal } from "../useDraftDismissal";
import { Pill } from "./BillView";
import { p, Segments, Stepper, useLocaleText, type PictureOf } from "./parts";
import { DayPills, StockForm } from "./StockForm";

/** Buying more of one product, or selling gold and silver at the price of the day.
 *  Everything it changes stands above the button, so it isn't asked about again. */
export function TradeSheet({
  product: live,
  inventory,
  kind,
  pictureOf,
  close,
}: {
  product: Product;
  inventory: Inventory;
  kind: TradeKind;
  pictureOf: PictureOf;
  close: () => void;
}) {
  const { c, row, dir, locale } = useLocaleText();
  const stock = inventoryCopy[locale],
    tx = transactionCopy[locale];
  const priceOf = (sizeId?: string) => priceInput(suggestPriceMinor(live, sizeId, kind));
  const [start] = useState(() => {
    const own = activeSizes(live).find((size) => size.factor === originalFactor(live))?.id;
    const draft: TradeDraft = {
      // Goods come in the way they were set up first: by the carton, not by the piece.
      sizeId: live.sizes ? own : undefined,
      quantity: "1",
      price: priceOf(live.sizes ? own : undefined),
      date: transactionDay(Date.now()),
      note: "",
    };
    return { product: live, vault: inventory.vaultId, draft };
  });
  const [draft, setDraft] = useState(start.draft);
  const [shown, setShown] = useState<"date" | "note" | null>(null);
  const [typing, setTyping] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  // What was bought is in stock before this sheet is gone. The sums rest until then.
  const resting = useRef(live);
  if (!saving) resting.current = live;
  const product = resting.current;
  const latest = useRef({ inventory, product: live });
  latest.current = { inventory, product: live };
  /** Two fast taps come before the button has turned itself off. */
  const writing = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  /** The price and the sizes on this page must still be the product's. */
  const blocked = () => {
    const now = latest.current;
    if (
      !start.vault ||
      now.inventory.vaultId !== start.vault ||
      !now.inventory.isCurrent() ||
      !now.inventory.canCreate ||
      !now.inventory.canAccessTransactions
    )
      return tx.unavailable;
    return sameTradeProduct(start.product, now.product) ? "" : editText("changedSince");
  };
  const unavailable = saving ? "" : blocked();

  const sizes = activeSizes(product);
  const size = sizes.find((one) => one.id === draft.sizeId);
  const unit = size?.name ?? product.unit;
  const result = prepareTrade(product, kind, draft);
  const changed = JSON.stringify(draft) !== JSON.stringify(start.draft);
  const { sheet, dismiss, dialog } = useDraftDismissal(changed && !unavailable, saving, close);
  const update = (fields: Partial<TradeDraft>) => {
    setError("");
    setDraft((old) => ({ ...old, ...fields }));
  };

  const save = async () => {
    if (writing.current || unavailable) return;
    Keyboard.dismiss();
    if (typing) return setError(t("person.date.typeFinish"));
    const { input } = result;
    if (!input) {
      // Nothing written is no wrong number: say what to write, not how large it may be.
      const name = product.name;
      const grouped = commaText(locale, draft.quantity);
      if (grouped) return setError(grouped);
      if (!Number(draft.quantity)) return setError(say(locale, "writeQuantity", { name }));
      if (!Number(draft.price)) return setError(say(locale, "writePrice", { name }));
      return setError(result.error === "textLimit" ? tx.textLimit : stock[result.error]);
    }
    writing.current = true;
    setSaving(true);
    setError("");
    const failed = (text: string) => {
      writing.current = false;
      if (!alive.current) return;
      setError(text);
      setSaving(false);
    };
    try {
      const currencies = await getEnabledCurrencies(start.vault!);
      // Another phone can change the product while this one reads.
      const problem = blocked();
      if (!alive.current) return;
      if (problem) return failed(problem);
      if (!currencies.includes(input.currency)) return failed(t("entry.currency.disabled"));
      await latest.current.inventory.book.save(input);
      if (!alive.current) return;
      queuePendingToast(kind === "sale" ? c.soldSaved : c.bought, "success");
      close();
    } catch {
      failed(stock.saveFailed);
    }
  };

  const { after, total } = result;
  const problem = unavailable || error;
  return (
    <StockForm
      title={kind === "sale" ? c.sell : c.buy}
      product={product}
      pictureOf={pictureOf}
      sheet={sheet}
      busy={saving}
      onBack={dismiss}
      dialog={dialog}
      foot={
        <>
          {!!problem && (
            <Text accessibilityLiveRegion="polite" style={[p.attention, dir]}>
              {problem}
            </Text>
          )}
          {!unavailable && (
            <>
              <View style={[s.sum, row]}>
                <Text style={[p.title, p.grow, dir]}>{c.total}</Text>
                <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.5} style={s.total}>
                  {total === null ? "—" : moneyText(total, getCurrencyLabel(product.currency))}
                </Text>
              </View>
              {after !== null && (
                <Text style={[p.hint, dir]}>
                  {c.afterSaving + "  " + balanceText(locale, product, after)}
                </Text>
              )}
              {after !== null && after < 0 && <Text style={[p.attention, dir]}>{c.underZero}</Text>}
            </>
          )}
          <Button
            size="hero"
            fullWidth
            label={c.save}
            loading={saving}
            disabled={saving || !!unavailable}
            onPress={() => void save()}
          />
        </>
      }
    >
      {!unavailable && (
        <>
          {sizes.length > 1 && (
            <Segments
              testID="stock-size"
              options={sizes}
              value={draft.sizeId ?? ""}
              disabled={saving}
              onChange={(sizeId) => update({ sizeId, price: priceOf(sizeId) })}
            />
          )}
          <View style={[s.quantity, row]}>
            <Text style={[p.title, p.grow, dir]}>{`${c.quantity} · ${unit}`}</Text>
            <Stepper
              value={draft.quantity || "0"}
              label={`${product.name}, ${unit}`}
              whole={!!product.sizes}
              least={product.sizes ? 1000 : 0}
              onChange={(quantity) => update({ quantity })}
              onStep={(by) =>
                update({
                  quantity: stepQuantity(draft.quantity, by, product.sizes ? 1000 : 0),
                })
              }
            />
          </View>
          <View style={s.price}>
            <FormField
              label={amountLabelWithCurrency(
                `${kind === "sale" ? c.sellingPrice : c.purchaseCost} · ${say(locale, "per", { unit })}`,
                product.currency,
              )}
              value={draft.price}
              editable={!saving}
              onChangeText={(price) => update({ price })}
              keyboardType="decimal-pad"
              maxLength={24}
              selectTextOnFocus
              placeholder="0"
              style={[LTR_INPUT, s.priceInput]}
            />
          </View>
          <DayPills
            day={draft.date}
            open={shown === "date"}
            onOpen={(open) => setShown(open ? "date" : null)}
            onDay={(date) => update({ date })}
            typing={typing}
            onTyping={(next) => {
              setTyping(next);
              if (!next) setError("");
            }}
          >
            <Pill
              icon="create-outline"
              label={c.note}
              chosen={!!draft.note.trim()}
              expanded={shown === "note"}
              onPress={() => {
                Keyboard.dismiss();
                if (!typing) setShown(shown === "note" ? null : "note");
              }}
            />
          </DayPills>
          {shown === "note" && (
            <FormField
              label={c.note}
              value={draft.note}
              editable={!saving}
              multiline
              maxLength={1000}
              onChangeText={(note) => update({ note })}
            />
          )}
        </>
      )}
    </StockForm>
  );
}

const s = StyleSheet.create({
  quantity: { alignItems: "center", gap: space.md },
  // The field keeps room for its error below it.
  price: { marginBottom: -space.xl },
  priceInput: {
    ...typography.heading,
    fontFamily: typography.numRow.fontFamily,
    minHeight: 56,
  },
  sum: { alignItems: "center", gap: space.md },
  total: {
    ...typography.heading,
    flexShrink: 1,
    fontVariant: ["tabular-nums"],
  },
});
