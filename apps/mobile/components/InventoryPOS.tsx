import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { FlatList, Keyboard, Pressable, StyleSheet, Text, View } from "react-native";
import { BILL_ITEM_LIMIT } from "../lib/bill-book";
import { colors } from "../lib/colors";
import { getCurrencyLabel } from "../lib/currency";
import { ltrIsolate, rowDir, textDir, useIsRTL } from "../lib/direction";
import { getLocale } from "../lib/i18n";
import { inventoryCopy, inventoryPreviewCopy } from "../lib/inventory-copy";
import { goldCheckoutRoute } from "../lib/gold-checkout-intent";
import { formatQuantity, parseQuantity, type Product } from "../lib/inventory-model";
import { productSearch, stockProblem } from "../lib/inventory-view";
import { sameProductCode } from "../lib/product-barcode";
import { space } from "../lib/tokens";
import { formatTransactionAmount } from "../lib/transaction-view";
import { BillEditor } from "./BillEditor";
import { Button } from "./Button";
import { EmptyState } from "./EmptyState";
import { FormField, LTR_INPUT } from "./FormField";
import type { DockScroll } from "./HomeTabBar";
import {
  inventoryStyles as s,
  ProductLabel,
  ProductSearch,
  type Inventory,
} from "./InventoryControls";

type CartItem = { product: Product; quantity: string };

function sellable(product: Product) {
  return !product.archived && !stockProblem(product);
}

function more(quantity: string) {
  const milli = parseQuantity(quantity);
  if (!milli) return null;
  const next = formatQuantity(milli + 1000);
  return parseQuantity(next) ? next : null;
}

export function InventoryPOS({
  inventory,
  offerGold,
  bottomClearance,
  dockScroll,
}: {
  inventory?: Inventory;
  offerGold?: boolean;
  bottomClearance: number;
  dockScroll?: DockScroll;
}) {
  const router = useRouter();
  const rtl = useIsRTL();
  const row = rowDir(rtl);
  const dir = textDir(rtl);
  const locale = getLocale();
  const copy = inventoryCopy[locale];
  const [query, setQuery] = useState("");
  const [reviewing, setReviewing] = useState(false);
  const [cart, setCart] = useState<CartItem[]>([]);
  const [checkout, setCheckout] = useState<CartItem[] | null>(null);
  const vault = inventory?.vaultId;
  const canSell = !!(vault && inventory.canAccessTransactions && inventory.canCreate);
  const canUpgrade =
    !inventory ||
    (offerGold &&
      inventory.roleCanUse &&
      inventory.canAccessTransactions &&
      inventory.book.canCreate);

  useEffect(() => {
    if (!canSell && checkout) {
      // The editor can disappear after a local commit and before its receipt
      // callback. Require a fresh cart if checkout access is interrupted.
      setCheckout(null);
      setCart([]);
      setReviewing(false);
    }
  }, [canSell, checkout]);

  const catalog = useMemo(() => {
    const active = (inventory?.products ?? []).filter(sellable);
    active.sort((a, b) => a.name.localeCompare(b.name, locale) || a.sku.localeCompare(b.sku));
    return active;
  }, [inventory?.products, locale]);
  const byId = useMemo(() => new Map(catalog.map((product) => [product.id, product])), [catalog]);
  const visible = useMemo(() => productSearch(catalog, query), [catalog, query]);
  const selected = new Map(cart.map((line) => [line.product.id, line]));
  const invalid = cart.some(
    ({ product, quantity }) => !byId.has(product.id) || !parseQuantity(quantity),
  );
  const showCart = reviewing && cart.length > 0;

  function add(product: Product) {
    if (!canSell || !inventory?.isCurrent() || !byId.has(product.id)) return;
    setCart((current) => {
      const existing = current.find((line) => line.product.id === product.id);
      if (!existing)
        return current.length < BILL_ITEM_LIMIT
          ? [...current, { product, quantity: "1" }]
          : current;
      const quantity = more(existing.quantity);
      return quantity
        ? current.map((line) => (line === existing ? { product, quantity } : line))
        : current;
    });
  }

  function scan(code: string) {
    const match =
      catalog.find((item) => item.sku === code) ??
      catalog.find((item) => sameProductCode(item.sku, code));
    if (match) add(match);
    else setQuery(code);
  }

  function reviewSale() {
    if (!canSell || !inventory?.isCurrent() || !cart.length || invalid) return;
    Keyboard.dismiss();
    // Freeze the seed so a catalog refresh cannot reset an open Bill Editor.
    setCheckout(
      cart.map(({ product, quantity }) => ({ product: byId.get(product.id)!, quantity })),
    );
  }

  if (!canSell || !inventory || !vault) {
    return (
      <EmptyState
        size="inline"
        icon="lock-closed-outline"
        isRTL={rtl}
        title={copy.posTitle}
        subtitle={canUpgrade ? copy.sampleAction : copy.posUnavailable}
        action={
          canUpgrade ? (
            <Button
              label={inventoryPreviewCopy[locale].upgrade}
              variant="secondary"
              onPress={() => router.push(goldCheckoutRoute())}
            />
          ) : undefined
        }
      />
    );
  }

  return (
    <View style={s.grow}>
      {!showCart && (
        <View style={local.search}>
          <ProductSearch value={query} set={setQuery} scan={scan} />
          {cart.length === BILL_ITEM_LIMIT && <Text style={[s.hint, dir]}>{copy.limit}</Text>}
        </View>
      )}
      <FlatList
        {...dockScroll}
        key={showCart ? "cart" : "catalog"}
        style={s.grow}
        data={showCart ? cart.map(({ product }) => byId.get(product.id) ?? product) : visible}
        keyExtractor={(item) => item.id}
        refreshing={inventory.refreshing}
        onRefresh={inventory.refresh}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={[
          local.list,
          { paddingBottom: cart.length ? space.lg : bottomClearance + space.lg },
        ]}
        ListEmptyComponent={
          <EmptyState
            size="inline"
            isRTL={rtl}
            title={catalog.length ? copy.noResults : copy.empty}
          />
        }
        renderItem={({ item }) => {
          const line = selected.get(item.id);
          if (showCart && line) {
            return (
              <View style={local.cartLine}>
                <View style={[s.line, row]}>
                  <ProductLabel product={item} inventory={inventory} />
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`${copy.remove} · ${item.name}`}
                    style={({ pressed }) => [s.clear, pressed && s.pressed]}
                    onPress={() => {
                      setCart((current) => current.filter(({ product }) => product.id !== item.id));
                      if (cart.length === 1) setReviewing(false);
                    }}
                  >
                    <Ionicons name="close" color={colors.textSubtle} size={22} />
                  </Pressable>
                </View>
                {!byId.has(item.id) && <Text style={[s.warn, dir]}>{copy.missing}</Text>}
                <FormField
                  label={`${copy.qty} · ${item.unit}`}
                  value={line.quantity}
                  keyboardType="decimal-pad"
                  calculatorPrecision={3}
                  style={LTR_INPUT}
                  error={parseQuantity(line.quantity) ? undefined : copy.invalidQty}
                  onChangeText={(quantity) =>
                    setCart((current) =>
                      current.map((entry) =>
                        entry.product.id === item.id ? { ...entry, quantity } : entry,
                      ),
                    )
                  }
                />
              </View>
            );
          }
          const disabled = line ? !more(line.quantity) : cart.length >= BILL_ITEM_LIMIT;
          const price = item.price_minor
            ? ltrIsolate(
                `${formatTransactionAmount(item.price_minor)} ${getCurrencyLabel(item.currency)}`,
              )
            : copy.missingPrice;
          return (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${copy.posAdd} · ${item.name}`}
              accessibilityHint={price}
              accessibilityValue={
                line ? { text: `${copy.posCart} · ${line.quantity} ${item.unit}` } : undefined
              }
              accessibilityState={{ disabled }}
              disabled={disabled}
              onPress={() => add(item)}
              style={({ pressed }) => [s.row, row, pressed && s.pressed]}
            >
              <View style={[s.grow, local.details]}>
                <ProductLabel product={item} inventory={inventory} />
                <Text style={[s.hint, dir]}>{price}</Text>
              </View>
              <View style={local.add}>
                <Ionicons name="add" size={22} color={colors.textEmphasis} />
                {line && <Text style={s.hint}>{ltrIsolate(line.quantity)}</Text>}
              </View>
            </Pressable>
          );
        }}
      />
      {cart.length > 0 ? (
        <View style={[s.footer, { paddingBottom: bottomClearance + space.lg }]}>
          {invalid && !showCart && <Text style={[s.warn, dir]}>{copy.invalidLine}</Text>}
          <View style={[local.actions, row]}>
            <View style={s.grow}>
              <Button
                variant="secondary"
                label={showCart ? copy.posBrowse : `${copy.posCart} · ${cart.length}`}
                onPress={() => {
                  Keyboard.dismiss();
                  setReviewing(!showCart);
                }}
              />
            </View>
            <View style={s.grow}>
              <Button label={copy.posReview} disabled={invalid} onPress={reviewSale} />
            </View>
          </View>
        </View>
      ) : visible.length > 0 ? (
        <Text style={[s.hint, dir, local.tip, { paddingBottom: bottomClearance + space.lg }]}>
          {copy.posCartHint}
        </Text>
      ) : null}
      {checkout && (
        <BillEditor
          book={inventory.book}
          vault={vault}
          mode="pos"
          initialProducts={checkout}
          close={(id) => {
            setCheckout(null);
            if (!id) return;
            setCart([]);
            setReviewing(false);
            setQuery("");
            if (inventory.isCurrent()) router.push({ pathname: "/bill-book", params: { id } });
          }}
        />
      )}
    </View>
  );
}

const local = StyleSheet.create({
  search: { gap: space.sm, paddingHorizontal: space.lg, paddingTop: space.lg },
  list: { paddingHorizontal: space.lg },
  details: { gap: space.xs },
  add: { minWidth: 30, alignItems: "center", gap: space.xs },
  cartLine: { paddingTop: space.lg, borderBottomWidth: 1, borderBottomColor: colors.borderSubtle },
  actions: { gap: space.sm },
  tip: { paddingHorizontal: space.lg, paddingTop: space.sm },
});
