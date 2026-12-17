import { Ionicons } from "@expo/vector-icons";
import { useMemo, useRef, useState } from "react";
import {
  FlatList,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { colors } from "../lib/colors";
import { ltrIsolate, rowDir, textDir, useIsRTL } from "../lib/direction";
import { getLocale, t } from "../lib/i18n";
import { useInventory } from "../lib/inventory";
import { usePro } from "../lib/pro";
import { proCopy } from "../lib/pro-copy";
import { inventoryCopy } from "../lib/inventory-copy";
import {
  formatQuantity,
  parseQuantity,
  stockTotal,
  type InventoryRow,
  type Product,
  type StockLine,
} from "../lib/inventory-model";
import {
  parsePrice,
  productSearch,
  projectedStock,
  sameStock,
  stockProblem,
  suggestedAmount,
  type Direction,
} from "../lib/inventory-view";
import { parseAmountInput, toMinorUnits } from "../lib/money";
import { radius, space, TOUCH_MIN } from "../lib/tokens";
import { transactionCopy } from "../lib/transaction-copy";
import { formatTransactionAmount } from "../lib/transaction-view";
import { Button } from "./Button";
import { ConfirmDialog } from "./ConfirmDialog";
import { FormField, LTR_INPUT } from "./FormField";
import {
  inventoryStyles as s,
  priceInput,
  ProductEditor,
  ProductLabel,
  ProductSearch,
  units,
  type Inventory,
} from "./InventoryControls";
import { ProtectedModal } from "./ProtectedModal";
import { ScreenHeader } from "./SettingsScreen";
import { useSheetMotionPreference } from "./SheetBackdrop";
import { SheetSurface } from "./SheetSurface";

type Picked = {
  key: string;
  currency: string;
  lines: StockLine[];
  original?: InventoryRow;
};
type Props = {
  scope: string;
  direction: Direction | null;
  currency: string;
  originalCurrency?: string;
  originalDirection?: Direction;
  originalLines?: StockLine[];
  entryId?: string;
};

export function useStockSelection(props: Props) {
  const { active: gold } = usePro();
  const inventory = useInventory();
  const [draft, setDraft] = useState<Picked | null>(null);
  const selection = draft?.key === props.scope ? draft : null;
  const source = props.entryId
    ? inventory.records.find((row) => row.id === props.entryId && row.kind === "private")
    : undefined;
  // Keep the revision the picker actually opened. A live refresh while the
  // picker is open must not silently rebase the chosen quantities.
  const original = selection ? selection.original : source;
  const current =
    original?.kind === "private" && !original.voided ? original.stock : (props.originalLines ?? []);
  const lines = selection?.lines ?? current;
  const oldCurrency = selection?.currency ?? props.originalCurrency ?? props.currency;
  const currencyChanged = lines.length > 0 && oldCurrency !== props.currency;
  const dirty =
    !!selection &&
    (!sameStock(current, lines) ||
      (lines.length > 0 &&
        props.originalCurrency !== undefined &&
        props.originalCurrency !== props.currency));
  const invalid =
    currencyChanged ||
    (lines.length > 0 && props.direction === null) ||
    (dirty && (!gold || inventory.unavailable || !inventory.ready));
  return {
    ...props,
    gold,
    inventory,
    original,
    lines,
    oldCurrency,
    currencyChanged,
    dirty,
    invalid,
    reset: () => setDraft(null),
    apply: (stock: StockLine[]) =>
      setDraft({ key: props.scope, original, lines: stock, currency: props.currency }),
  };
}
type Selection = ReturnType<typeof useStockSelection>;

export function StockSummary({
  items,
  products,
  currency,
}: {
  items: readonly StockLine[];
  products: readonly Product[];
  currency: string;
}) {
  const rtl = useIsRTL(),
    dir = textDir(rtl);
  const copy = inventoryCopy[getLocale()];
  return (
    <>
      {items.map((line) => {
        const item = products.find((p) => p.id === line.product_id);
        return (
          <View key={line.product_id} style={[s.line, rowDir(rtl)]}>
            <Text style={[s.body, dir, s.grow]}>{item?.name ?? copy.missing}</Text>
            <Text style={[s.hint, textDir(!rtl), local.lineAmount]}>
              {item ? units(item, line.qty_milli) : formatQuantity(line.qty_milli)}
              {!!line.unit_minor &&
                " × " + ltrIsolate(formatTransactionAmount(line.unit_minor) + " " + currency)}
            </Text>
          </View>
        );
      })}
    </>
  );
}

type PickerProps = {
  selection: Selection;
  amount: string;
  changeAmount: (amount: string) => void;
  disabled: boolean;
  onOpen?: () => void;
  shared?: boolean;
};
export function StockPicker({
  selection,
  amount,
  changeAmount,
  disabled,
  onOpen,
  shared,
}: PickerProps) {
  const { inventory, direction, lines, currency, currencyChanged } = selection;
  const [opened, setOpened] = useState<Selection | null>(null);
  const rtl = useIsRTL(),
    dir = textDir(rtl);
  const copy = inventoryCopy[getLocale()];
  if (!selection.gold) {
    if (!selection.dirty && !lines.length) return null;
    return (
      <View style={[s.banner, s.gap]}>
        {!!lines.length && (
          <StockSummary items={lines} products={[]} currency={selection.oldCurrency} />
        )}
        <Text style={[s.hint, dir]}>{proCopy().stockRequired}</Text>
        {selection.dirty && (
          <Button
            label={t("common.cancel")}
            variant="secondary"
            onPress={selection.reset}
            disabled={disabled}
          />
        )}
      </View>
    );
  }
  if (inventory.unavailable || (!direction && !lines.length)) return null;
  if (!inventory.ready)
    return inventory.failed ? (
      <View style={[s.gap, s.line, rowDir(rtl)]}>
        <Text style={[s.warn, s.grow, dir]}>{copy.failed}</Text>
        <Button
          label={t("common.retry")}
          onPress={inventory.refresh}
          variant="secondary"
          loading={inventory.refreshing}
        />
      </View>
    ) : null;
  if (!inventory.canCreate && !inventory.canManage && !lines.length) return null;
  const current = parseAmountInput(amount);
  const amountMinor = current === null ? null : toMinorUnits(current);
  const total = suggestedAmount(lines);
  const ink = direction === "in" ? colors.collectText : colors.payText;
  const initialLines =
    selection.original?.kind === "private" ? selection.original.stock : selection.originalLines;
  const negative =
    direction &&
    lines.some((line) => {
      const p = inventory.products.find((item) => item.id === line.product_id);
      return (
        p &&
        projectedStock(
          p,
          { lines: initialLines ?? [], direction: selection.originalDirection ?? direction },
          line,
          direction,
        ) < 0
      );
    });
  const active =
    opened &&
    opened.scope === selection.scope &&
    opened.currency === currency &&
    opened.direction === direction;
  const apply = (next: StockLine[]) => {
    if (!active || disabled) return;
    const nextTotal = suggestedAmount(next);
    opened.apply(next);
    const followingTotal = total !== null && amountMinor === total;
    if (nextTotal && (!amount.trim() || followingTotal)) {
      changeAmount(priceInput(nextTotal));
    } else if (next.length && !nextTotal && followingTotal) changeAmount("");
    setOpened(null);
  };
  if (!direction)
    return (
      <View style={[s.banner, s.gap]}>
        <Text style={[s.warn, dir]}>{copy.unmatch}</Text>
        <Button
          label={copy.remove}
          variant="secondary"
          onPress={() => selection.apply([])}
          disabled={disabled}
        />
      </View>
    );
  return (
    <View style={[local.box, s.gap]}>
      <Pressable
        accessibilityRole="button"
        disabled={disabled}
        onPress={() => {
          onOpen?.();
          Keyboard.dismiss();
          setOpened(selection);
        }}
        style={({ pressed }) => [s.line, rowDir(rtl), local.link, pressed && s.pressed]}
      >
        <Ionicons name="cube-outline" size={20} color={colors.textDefault} />
        <Text style={[s.title, dir, s.grow]}>{lines.length ? copy.select : copy.products}</Text>
        <Text style={[s.hint, dir, { color: ink }]}>
          {direction === "in" ? copy.stockIn : copy.stockOut}
        </Text>
        <Ionicons
          name={rtl ? "chevron-back" : "chevron-forward"}
          color={colors.textSubtle}
          size={16}
        />
      </Pressable>
      {lines.length > 0 && (
        <View style={local.overview}>
          <StockSummary
            items={lines}
            products={inventory.products}
            currency={selection.oldCurrency}
          />
          {currencyChanged ? (
            <Text style={[s.warn, dir]}>{copy.newCurrency}</Text>
          ) : total === null ? (
            <Text style={[s.hint, dir]}>
              {stockTotal(lines) > 999999999999 ? copy.tooLarge : copy.missingPrice}
            </Text>
          ) : total !== amountMinor ? (
            <Button
              variant="muted"
              disabled={disabled}
              onPress={() => {
                onOpen?.();
                changeAmount(priceInput(total));
              }}
              label={
                copy.useTotal + "  " + ltrIsolate(formatTransactionAmount(total) + " " + currency)
              }
            />
          ) : null}
          {negative && <Text style={[s.warn, dir]}>{copy.negative}</Text>}
          {shared && <Text style={[s.hint, dir]}>{copy.privacy}</Text>}
        </View>
      )}
      {active && (
        <ChooseProducts
          selection={opened}
          direction={direction}
          inventory={inventory}
          close={() => setOpened(null)}
          apply={apply}
        />
      )}
    </View>
  );
}

type DraftLine = { id: string; qty: string; price: string };

function ChooseProducts({
  selection,
  direction,
  inventory,
  close,
  apply,
}: {
  selection: Selection;
  direction: Direction;
  inventory: Inventory;
  close: () => void;
  apply: (items: StockLine[]) => void;
}) {
  const { lines, currency, currencyChanged, originalDirection } = selection;
  const copy = inventoryCopy[getLocale()],
    tx = transactionCopy[getLocale()];
  const rtl = useIsRTL(),
    dir = textDir(rtl);
  const reduced = useSheetMotionPreference();
  const [search, setSearch] = useState("");
  const [create, setCreate] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const list = useRef<FlatList<Product>>(null);
  const { products } = inventory;
  const original =
    selection.original?.kind === "private"
      ? selection.original.stock
      : (selection.originalLines ?? []);
  const previous = { lines: original, direction: originalDirection ?? direction };
  const [drafts, setDrafts] = useState<DraftLine[]>(() =>
    lines.map((line) => ({
      id: line.product_id,
      qty: formatQuantity(line.qty_milli),
      price: currencyChanged ? "" : priceInput(line.unit_minor),
    })),
  );
  const matches = useMemo(
    () =>
      productSearch(
        products.filter(
          (item) => !item.archived && !stockProblem(item) && !drafts.some((d) => d.id === item.id),
        ),
        search,
      ),
    [search, drafts, products],
  );
  const itemMap = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const entries = drafts.map((d) => {
    const product = itemMap.get(d.id);
    const qty = parseQuantity(d.qty),
      price = parsePrice(d.price);
    const previousLine = original.find((line) => line.product_id === d.id);
    const unavailable =
      !product ||
      (stockProblem(product) && !previousLine) ||
      (product.archived && (!previousLine || previousLine.qty_milli !== qty));
    const line =
      !unavailable && qty && price !== null
        ? { product_id: d.id, qty_milli: qty, unit_minor: price }
        : null;
    return { d, product, unavailable, line };
  });
  const validLines = entries.flatMap((e) => (e.line ? [e.line] : []));
  const valid = validLines.length === drafts.length;
  const total = suggestedAmount(validLines);
  const dismiss = () => {
    Keyboard.dismiss();
    if (dirty) setLeaving(true);
    else close();
  };
  const add = (item: Product) => {
    Keyboard.dismiss();
    const price =
      item.currency === currency ? (direction === "out" ? item.price_minor : item.cost_minor) : 0;
    setDrafts((current) =>
      current.length >= 50 || current.some((d) => d.id === item.id)
        ? current
        : [{ id: item.id, qty: "1", price: priceInput(price) }, ...current],
    );
    setDirty(true);
    setSearch("");
    list.current?.scrollToOffset({ offset: 0, animated: false });
  };
  const update = (id: string, patch: Partial<DraftLine>) => {
    setDirty(true);
    setDrafts((current) => current.map((d) => (d.id === id ? { ...d, ...patch } : d)));
  };
  return (
    <ProtectedModal visible animationType={reduced ? "none" : "slide"} onRequestClose={dismiss}>
      <SheetSurface fullScreen style={s.page}>
        <ScreenHeader
          title={copy.select}
          isRTL={rtl}
          onBack={dismiss}
          trailing={
            inventory.canManage ? (
              <Pressable
                style={s.clear}
                accessibilityLabel={copy.create}
                accessibilityRole="button"
                onPress={() => {
                  Keyboard.dismiss();
                  setCreate(true);
                }}
              >
                <Ionicons name="add" size={24} color={colors.textEmphasis} />
              </Pressable>
            ) : null
          }
        />
        <KeyboardAvoidingView
          style={s.grow}
          behavior={Platform.OS === "ios" ? "padding" : "height"}
        >
          <View style={local.search}>
            <ProductSearch
              value={search}
              set={(query) => {
                setSearch(query);
                list.current?.scrollToOffset({ offset: 0, animated: false });
              }}
            />
          </View>
          <FlatList
            ref={list}
            keyboardShouldPersistTaps="handled"
            data={matches}
            keyExtractor={(p) => p.id}
            contentContainerStyle={local.list}
            keyboardDismissMode="on-drag"
            ListHeaderComponent={
              <View style={local.stack}>
                {!search.trim() && (
                  <>
                    <Text style={[s.hint, dir]}>{copy.selectHint}</Text>
                    {currencyChanged && <Text style={[s.warn, dir]}>{copy.newCurrency}</Text>}
                    {entries.map(({ d, product, unavailable, line }) => {
                      const after =
                        product && line ? projectedStock(product, previous, line, direction) : null;
                      return (
                        <View style={s.surface} key={d.id}>
                          <View style={[s.line, rowDir(rtl)]}>
                            <View style={s.grow}>
                              <Text style={[s.title, dir]}>{product?.name ?? copy.missing}</Text>
                              {unavailable ? (
                                <Text style={[s.warn, dir]}>{copy.missing}</Text>
                              ) : (
                                product && (
                                  <Text style={[s.hint, dir]}>
                                    {copy.onHand + "  " + units(product)}
                                  </Text>
                                )
                              )}
                            </View>
                            <Pressable
                              style={s.clear}
                              accessibilityRole="button"
                              accessibilityLabel={copy.remove}
                              onPress={() => {
                                setDirty(true);
                                setDrafts((list) => list.filter((line) => line.id !== d.id));
                              }}
                            >
                              <Ionicons
                                name="close-circle-outline"
                                size={22}
                                color={colors.textSubtle}
                              />
                            </Pressable>
                          </View>
                          <View style={[s.pair, rowDir(rtl)]}>
                            <View style={s.grow}>
                              <FormField
                                label={copy.qty + (product ? " · " + product.unit : "")}
                                editable={!product?.archived}
                                keyboardType="decimal-pad"
                                selectTextOnFocus
                                value={d.qty}
                                onChangeText={(qty) => update(d.id, { qty })}
                                style={LTR_INPUT}
                              />
                            </View>
                            <View style={s.grow}>
                              <FormField
                                label={copy.price + " · " + currency}
                                keyboardType="decimal-pad"
                                placeholder="0"
                                selectTextOnFocus
                                value={d.price}
                                onChangeText={(price) => update(d.id, { price })}
                                style={LTR_INPUT}
                              />
                            </View>
                          </View>
                          {product && after !== null && (
                            <Text style={[s.hint, dir, after < 0 && s.warn]}>
                              {copy.after + "  " + units(product, after)}
                            </Text>
                          )}
                          {after !== null && after < 0 && (
                            <Text style={[s.warn, dir]}>{copy.negative}</Text>
                          )}
                        </View>
                      );
                    })}
                  </>
                )}
              </View>
            }
            ListEmptyComponent={
              search.trim() || !drafts.length ? (
                <View style={local.stack}>
                  <Text style={[s.title, dir]}>{search.trim() ? copy.noResults : copy.empty}</Text>
                  {inventory.canManage && (
                    <Button
                      label={copy.create}
                      icon="add"
                      variant="secondary"
                      onPress={() => {
                        Keyboard.dismiss();
                        setCreate(true);
                      }}
                    />
                  )}
                </View>
              ) : undefined
            }
            renderItem={({ item }) => (
              <Pressable
                accessibilityRole="button"
                disabled={drafts.length >= 50}
                onPress={() => add(item)}
                style={({ pressed }) => [s.row, rowDir(rtl), pressed && s.pressed]}
              >
                <ProductLabel product={item} online={inventory.onlineAccount} />
                <Ionicons name="add-circle-outline" size={22} color={colors.textEmphasis} />
              </Pressable>
            )}
          />
          <View style={s.footer}>
            {!valid ? (
              <Text style={[s.warn, dir]}>{copy.invalidLine}</Text>
            ) : (
              drafts.length > 0 && (
                <Text style={[s.title, dir]}>
                  {total
                    ? copy.total +
                      "  " +
                      ltrIsolate(formatTransactionAmount(total) + " " + currency)
                    : stockTotal(validLines) > 999999999999
                      ? copy.tooLarge
                      : copy.missingPrice}
                </Text>
              )
            )}
            {drafts.length >= 50 && <Text style={[s.hint, dir]}>{copy.limit}</Text>}
            <Button
              size="hero"
              fullWidth
              label={copy.apply + (drafts.length ? " · " + drafts.length : "")}
              disabled={!valid || (!lines.length && !drafts.length)}
              onPress={() => apply(validLines)}
            />
          </View>
        </KeyboardAvoidingView>
        {create && (
          <ProductEditor
            inventory={inventory}
            currency={currency}
            close={(saved) => {
              setCreate(false);
              if (saved) {
                setSearch(saved.name);
                list.current?.scrollToOffset({ offset: 0, animated: false });
              }
            }}
          />
        )}
        <ConfirmDialog
          visible={leaving}
          title={tx.draftTitle}
          description={tx.draftBody}
          confirmLabel={t("credit.discard")}
          destructive
          onCancel={() => setLeaving(false)}
          onConfirm={close}
        />
      </SheetSurface>
    </ProtectedModal>
  );
}

const local = StyleSheet.create({
  box: {
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.borderDefault,
    paddingHorizontal: space.md,
  },
  link: { minHeight: TOUCH_MIN, paddingVertical: space.sm },
  overview: { gap: space.sm, paddingBottom: space.md },
  lineAmount: { maxWidth: "55%" },
  stack: { gap: space.sm, marginBottom: space.md },
  search: { paddingHorizontal: space.lg, paddingTop: space.sm },
  list: { padding: space.lg },
});
