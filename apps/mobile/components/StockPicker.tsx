import { Ionicons } from "@expo/vector-icons";
import { useMemo, useRef, useState } from "react";
import { FlatList, Keyboard, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { colors } from "../lib/colors";
import { getCurrencyLabel } from "../lib/currency";
import { ltrIsolate, rowDir, textDir, useIsRTL } from "../lib/direction";
import { catalogPriceMinor, catalogPriceText, type CatalogPrice } from "../lib/exchange-rate";
import type { ExchangeRates } from "../lib/exchange-rates";
import { useRates } from "../lib/exchange-rates-store";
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
  freeSize,
  originalFactor,
  originalSize,
  sizeFields,
  stockKey,
  suggestPriceMinor,
  type SizeFields,
} from "../lib/inventory-units";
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
import { saleBoard, saleRateDefaults } from "../lib/rates-model";
import { balanceText, commaText, lineText } from "../lib/stock-text";
import { radius, space, TOUCH_MIN, typography } from "../lib/tokens";
import { formatTransactionAmount } from "../lib/transaction-view";
import { Button } from "./Button";
import { FormField, LTR_INPUT } from "./FormField";
import { EntrySaveBar } from "./EntrySaveBar";
import { priceInput, type Inventory } from "./InventoryControls";
import { ProductForm } from "./inventory/ProductForm";
import { SearchBar, Segments, StockLeft } from "./inventory/parts";
import { SheetKeyboardAvoidingView, SheetFlatList } from "./PageSheet";
import { useDraftDismissal } from "./useDraftDismissal";
import { ProductBarcodeScanner } from "./ProductBarcodeScanner";
import { ProductThumbnail } from "./ProductPhoto";
import { ProtectedModal } from "./ProtectedModal";
import { RateField } from "./RateField";
import { ScreenHeader } from "./SettingsScreen";
import { useSheetMotionPreference } from "./SheetBackdrop";
import { SheetSurface } from "./SheetSurface";

type Picked = {
  key: string;
  currency: string;
  direction: Direction | null;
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
  captureSaleCost?: boolean;
  /** A new sale of today starts with today's middle rate, where rates are on. */
  saleToday?: boolean;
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
  const originalDirection =
    original?.kind === "private" ? original.direction : props.originalDirection;
  const lines = selection?.lines ?? current;
  const oldCurrency = selection?.currency ?? props.originalCurrency ?? props.currency;
  const oldDirection = selection?.direction ?? originalDirection ?? props.direction;
  const currencyChanged = lines.length > 0 && oldCurrency !== props.currency;
  const directionChanged = lines.length > 0 && oldDirection !== props.direction;
  const dirty =
    !!selection &&
    (!sameStock(current, lines) ||
      (lines.length > 0 &&
        ((props.originalCurrency !== undefined && props.originalCurrency !== props.currency) ||
          (originalDirection !== undefined && originalDirection !== props.direction))));
  const invalid =
    currencyChanged ||
    directionChanged ||
    (lines.length > 0 && props.direction === null) ||
    (dirty && (!gold || !inventory.canUse || inventory.unavailable || !inventory.ready));
  return {
    ...props,
    gold,
    inventory,
    original,
    originalDirection,
    lines,
    oldCurrency,
    currencyChanged,
    directionChanged,
    dirty,
    invalid,
    reset: () => setDraft(null),
    apply: (stock: StockLine[]) =>
      setDraft({
        key: props.scope,
        original,
        lines: stock,
        currency: props.currency,
        direction: props.direction,
      }),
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
          <View key={stockKey(line)} style={[s.line, rowDir(rtl)]}>
            <Text style={[s.body, dir, s.grow]}>{item?.name ?? copy.missing}</Text>
            <Text style={[s.hint, textDir(!rtl), local.lineAmount]}>
              {lineText(getLocale(), item, line)}
              {!!line.unit_minor &&
                " × " + ltrIsolate(
                  formatTransactionAmount(line.unit_minor) + " " + getCurrencyLabel(currency),
                )}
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
  addLabel?: string;
  shared?: boolean;
};
export function StockPicker({
  selection,
  amount,
  changeAmount,
  disabled,
  onOpen,
  addLabel,
  shared,
}: PickerProps) {
  const { inventory, direction, lines, currency, currencyChanged, directionChanged } = selection;
  const [opened, setOpened] = useState<Selection | null>(null);
  const rtl = useIsRTL(),
    dir = textDir(rtl);
  const copy = inventoryCopy[getLocale()];
  const priceReview = currencyChanged
    ? copy.newCurrency
    : directionChanged
      ? copy.newDirection
      : "";
  if (!selection.gold || (inventory.ready && !inventory.canUse)) {
    if (!selection.dirty && !lines.length) return null;
    return (
      <View style={[s.banner, s.gap]}>
        {!!lines.length && (
          <StockSummary
            items={lines}
            products={inventory.products}
            currency={selection.oldCurrency}
          />
        )}
        <Text style={[s.hint, dir]}>
          {selection.gold ? copy.readOnly : proCopy().stockRequired}
        </Text>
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
  if (!inventory.canUse && !lines.length) return null;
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
          lines,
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
    if (!active || disabled || !inventory.canUse || !inventory.isCurrent()) return;
    const nextTotal = suggestedAmount(next);
    opened.apply(next);
    // An amount entered after changing the currency or direction can match
    // the former total numerically without coming from that total.
    const followingTotal = !priceReview && total !== null && amountMinor === total;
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
        <Text style={[s.title, dir, s.grow]}>
          {lines.length ? copy.select : (addLabel ?? copy.products)}
        </Text>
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
          {priceReview ? (
            <Text style={[s.warn, dir]}>{priceReview}</Text>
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
                copy.useTotal +
                "  " +
                ltrIsolate(formatTransactionAmount(total) + " " + getCurrencyLabel(currency))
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
          priceReview={priceReview}
          close={() => setOpened(null)}
          apply={apply}
        />
      )}
    </View>
  );
}

/** One line per product and size, so the two together are its key. */
type DraftLine = SizeFields & {
  id: string;
  qty: string;
  price?: string;
  catalog?: CatalogPrice;
  catalogCost?: CatalogPrice;
  unitCost?: number;
  costFactor?: number;
};
const keyOf = (line: DraftLine) => stockKey({ product_id: line.id, size_id: line.size_id });
const activeSize = (product: Product, id?: string) =>
  product.sizes?.find((size) => size.id === id && !size.retired);

function ChooseProducts({
  selection,
  direction,
  inventory,
  priceReview,
  close,
  apply,
}: {
  selection: Selection;
  direction: Direction;
  inventory: Inventory;
  priceReview: string;
  close: () => void;
  apply: (items: StockLine[]) => void;
}) {
  const { lines, currency, originalDirection } = selection;
  const copy = inventoryCopy[getLocale()];
  const rtl = useIsRTL(),
    dir = textDir(rtl);
  const reduced = useSheetMotionPreference();
  const [search, setSearch] = useState("");
  const [create, setCreate] = useState(false);
  const [dirty, setDirty] = useState(false);
  const list = useRef<FlatList<Product>>(null);
  const updateSearch = (query: string) => {
    setSearch(query);
    list.current?.scrollToOffset({ offset: 0, animated: false });
  };
  const { products } = inventory;
  const itemMap = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const catalogOf = (product: Product, sizeId?: string): Partial<DraftLine> =>
    // A size that is gone has no price any more.
    sizeId && !activeSize(product, sizeId)
      ? {}
      : {
          catalog: {
            currency: product.currency,
            minor: suggestPriceMinor(product, sizeId, direction === "out" ? "sale" : "purchase"),
          },
          // The cost always counts for the original unit.
          ...(selection.captureSaleCost &&
            product.cost_minor > 0 && {
              catalogCost: { currency: product.currency, minor: product.cost_minor },
              costFactor: product.sizes && originalFactor(product),
            }),
        };
  const [entered, setEntered] = useState<Readonly<Record<string, string>>>({});
  const { rates: live } = useRates();
  const board = useRef<ExchangeRates | null>(null);
  const original =
    selection.original?.kind === "private"
      ? selection.original.stock
      : (selection.originalLines ?? []);
  const previous = { lines: original, direction: originalDirection ?? direction };
  const [drafts, setDrafts] = useState<DraftLine[]>(() =>
    lines.map((line) => {
      const product = itemMap.get(line.product_id);
      return {
        id: line.product_id,
        size_id: line.size_id,
        size: line.size,
        size_factor: line.size_factor,
        qty: formatQuantity(line.qty_milli),
        ...(priceReview
          ? product && catalogOf(product, line.size_id)
          : {
              price: priceInput(line.unit_minor),
              unitCost: line.unit_cost_minor,
              costFactor: line.cost_factor,
            }),
      };
    }),
  );
  const nextSize = (item: Product, lines: readonly DraftLine[]) =>
    freeSize(
      item,
      lines.filter((d) => d.id === item.id).map((d) => d.size_id),
    );
  const matches = useMemo(
    () =>
      productSearch(
        products.filter((item) => !item.archived && !stockProblem(item) && nextSize(item, drafts)),
        search,
      ),
    [search, drafts, products],
  );
  const foreign = new Set(
    drafts.flatMap(({ catalog, catalogCost }) =>
      catalog && (catalog.minor || catalogCost?.minor) && catalog.currency !== currency
        ? [catalog.currency]
        : [],
    ),
  );
  const today = selection.saleToday && direction === "out";
  board.current = saleBoard(board.current, today ? live : null, [...foreign]);
  const rates = saleRateDefaults(board.current, currency, [...foreign], entered);
  const entries = drafts.map((d) => {
    const product = itemMap.get(d.id);
    const foreignCatalog = d.catalog?.currency !== currency ? d.catalog : undefined;
    const rate = foreignCatalog?.minor ? rates[foreignCatalog.currency] : undefined;
    const priceText = d.price ?? catalogPriceText(d.catalog, currency, rate);
    const invalidQuote = d.price === undefined && !!rate?.trim() && !priceText;
    const qty = parseQuantity(d.qty),
      price = invalidQuote ? null : parsePrice(priceText);
    const previousLine = original.find((line) => stockKey(line) === keyOf(d));
    const kept =
      !!previousLine &&
      originalDirection === direction &&
      selection.originalCurrency === currency;
    const unitCost = selection.captureSaleCost
      ? kept
        ? previousLine.unit_cost_minor
        : (d.unitCost ??
          catalogPriceMinor(d.catalogCost, currency, d.catalogCost && rates[d.catalogCost.currency]))
      : undefined;
    // What was recorded before stays as it is, also from before the sizes.
    const same = !!previousLine && previousLine.qty_milli === qty;
    const unavailable =
      !product ||
      (stockProblem(product) && !previousLine) ||
      (product.archived && !same) ||
      (!!d.size_id && !same && activeSize(product, d.size_id)?.factor !== d.size_factor);
    const broken = !!product?.sizes && !same && !!qty && qty % 1000 !== 0;
    const line: StockLine | null =
      !unavailable && !broken && qty && price !== null
        ? {
            product_id: d.id,
            qty_milli: qty,
            unit_minor: price,
            ...(d.size_id && { size_id: d.size_id, size: d.size, size_factor: d.size_factor }),
            ...(unitCost !== undefined && {
              unit_cost_minor: unitCost,
              ...(d.size_id && { cost_factor: kept ? previousLine.cost_factor : d.costFactor }),
            }),
          }
        : null;
    return { d, product, unavailable, line, foreignCatalog, priceText, invalidQuote };
  });
  const validLines = entries.flatMap((e) => (e.line ? [e.line] : []));
  const valid = validLines.length === drafts.length;
  const total = suggestedAmount(validLines);
  const { sheet, dismiss, dialog } = useDraftDismissal(dirty, create, close);
  const add = (item: Product) => {
    Keyboard.dismiss();
    setDrafts((current) => {
      const next = nextSize(item, current);
      return current.length >= 50 || !next
        ? current
        : [
            {
              id: item.id,
              qty: "1",
              ...sizeFields(item, next.sizeId),
              ...catalogOf(item, next.sizeId),
            },
            ...current,
          ];
    });
    setDirty(true);
    setSearch("");
    list.current?.scrollToOffset({ offset: 0, animated: false });
  };
  const update = (key: string, patch: Partial<DraftLine>) => {
    setDirty(true);
    setDrafts((current) => current.map((d) => (keyOf(d) === key ? { ...d, ...patch } : d)));
  };
  /** The same count in another size, at that size's price. */
  const resize = (line: DraftLine, product: Product, sizeId: string) =>
    update(keyOf(line), {
      ...sizeFields(product, sizeId),
      price: undefined,
      unitCost: undefined,
      costFactor: undefined,
      ...catalogOf(product, sizeId),
    });
  return (
    <ProtectedModal
      sheet={sheet}
      visible
      animationType={reduced ? "none" : "slide"}
      onRequestClose={dismiss}
    >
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
        <SheetKeyboardAvoidingView
          style={s.grow}
          behavior={Platform.OS === "ios" ? "padding" : "height"}
        >
          <View style={local.search}>
            <SearchBar
              value={search}
              onChange={updateSearch}
              scanner={<ProductBarcodeScanner onScan={updateSearch} />}
            />
          </View>
          <SheetFlatList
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
                    {!!priceReview && <Text style={[s.warn, dir]}>{priceReview}</Text>}
                    {foreign.size > 0 && (
                      <View style={s.surface}>
                        <Text style={[s.hint, dir]}>{copy.exchangeRateHint}</Text>
                        {[...foreign].map((source) => (
                          <RateField
                            key={source}
                            currency={currency}
                            code={source}
                            rate={rates[source]}
                            defaulted={rates[source] !== entered[source]}
                            onChange={(rate) => {
                              setDirty(true);
                              setEntered((current) => ({ ...current, [source]: rate }));
                            }}
                          />
                        ))}
                      </View>
                    )}
                    {entries.map((entry) => {
                      const {
                        d,
                        product,
                        unavailable,
                        line,
                        foreignCatalog,
                        priceText,
                        invalidQuote,
                      } = entry;
                      const after =
                        product && line
                          ? projectedStock(product, previous, validLines, direction)
                          : null;
                      const locale = getLocale();
                      // A line from before the sizes counts in the original one.
                      const original = product && originalSize(product);
                      const mine = d.size_id ?? original;
                      // Largest first, as everywhere. A size with a line of its own is taken.
                      const sizes = (product?.sizes ?? [])
                        .filter(
                          (size) =>
                            size.id === mine ||
                            (!size.retired &&
                              !drafts.some(
                                (o) => o.id === d.id && (o.size_id ?? original) === size.id,
                              )),
                        )
                        .reverse();
                      const unit = d.size ?? product?.unit;
                      return (
                        <View style={s.surface} key={keyOf(d)}>
                          <View style={[s.line, rowDir(rtl)]}>
                            <View style={s.grow}>
                              <Text style={[s.title, dir]}>{product?.name ?? copy.missing}</Text>
                              {unavailable ? (
                                <Text style={[s.warn, dir]}>{copy.missing}</Text>
                              ) : (
                                product && (
                                  <Text style={[s.hint, dir]}>
                                    {copy.onHand +
                                      "  " +
                                      balanceText(locale, product, product.on_hand_milli)}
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
                                setDrafts((list) =>
                                  list.filter((line) => keyOf(line) !== keyOf(d)),
                                );
                              }}
                            >
                              <Ionicons
                                name="close-circle-outline"
                                size={22}
                                color={colors.textSubtle}
                              />
                            </Pressable>
                          </View>
                          {foreignCatalog && (
                            <Text style={[s.hint, dir]}>
                              {copy.catalogPrice}{" "}
                              {ltrIsolate(
                                (foreignCatalog.minor
                                  ? formatTransactionAmount(foreignCatalog.minor)
                                  : "—") +
                                  " " +
                                  foreignCatalog.currency,
                              )}
                            </Text>
                          )}
                          {product && mine && sizes.length > 1 && (
                            <Segments
                              testID="stock-line-size"
                              options={sizes}
                              value={mine}
                              disabled={product.archived}
                              onChange={(sizeId) => {
                                if (sizeId !== mine) resize(d, product, sizeId);
                              }}
                            />
                          )}
                          <View style={[s.pair, rowDir(rtl)]}>
                            <View style={s.grow}>
                              <FormField
                                label={copy.qty + (unit ? " · " + unit : "")}
                                editable={!product?.archived}
                                keyboardType="decimal-pad"
                                calculatorPrecision={product?.sizes ? 0 : 3}
                                selectTextOnFocus
                                value={d.qty}
                                onChangeText={(qty) => update(keyOf(d), { qty })}
                                style={LTR_INPUT}
                              />
                            </View>
                            <View style={s.grow}>
                              <FormField
                                label={copy.price + " · " + getCurrencyLabel(currency)}
                                keyboardType="decimal-pad"
                                placeholder="0"
                                selectTextOnFocus
                                value={priceText}
                                error={invalidQuote ? copy.rateOutOfRange : null}
                                onChangeText={(price) => update(keyOf(d), { price })}
                                style={LTR_INPUT}
                              />
                            </View>
                          </View>
                          {product && after !== null && (
                            <Text style={[s.hint, dir, after < 0 && s.warn]}>
                              {copy.after + "  " + balanceText(locale, product, after)}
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
                <ProductThumbnail inventory={inventory} id={item.id} />
                <View style={s.grow}>
                  <Text style={[s.title, dir]}>{item.name}</Text>
                  {!!(item.sku || item.category) && (
                    <Text style={[s.hint, dir]} numberOfLines={2}>
                      {[item.sku, item.category].filter(Boolean).join(" · ")}
                    </Text>
                  )}
                  <StockLeft product={item} quiet />
                </View>
                <Ionicons name="add-circle-outline" size={22} color={colors.textEmphasis} />
              </Pressable>
            )}
          />
          <EntrySaveBar>
            {!valid ? (
              <Text style={[s.warn, dir]}>
                {commaText(getLocale(), ...drafts.map((d) => d.qty)) ?? copy.invalidLine}
              </Text>
            ) : (
              drafts.length > 0 && (
                <Text style={[s.title, dir]}>
                  {total
                    ? copy.total +
                      "  " +
                      ltrIsolate(formatTransactionAmount(total) + " " + getCurrencyLabel(currency))
                    : stockTotal(validLines) > 999999999999
                      ? copy.tooLarge
                      : copy.missingPrice}
                </Text>
              )
            )}
            {drafts.length >= 50 && <Text style={[s.hint, dir]}>{copy.limit}</Text>}
            <Button
              fullWidth
              label={copy.apply + (drafts.length ? " · " + drafts.length : "")}
              disabled={!valid || (!lines.length && !drafts.length)}
              onPress={() => apply(validLines)}
            />
          </EntrySaveBar>
        </SheetKeyboardAvoidingView>
        {create && (
          <ProductForm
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
        {dialog}
      </SheetSurface>
    </ProtectedModal>
  );
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bgDefault },
  grow: { flex: 1, minWidth: 0 },
  clear: { width: TOUCH_MIN, minHeight: TOUCH_MIN, alignItems: "center", justifyContent: "center" },
  line: { alignItems: "center", gap: space.md },
  pair: { alignItems: "flex-start", gap: space.md },
  gap: { marginBottom: space.md },
  title: { ...typography.labelBold, color: colors.textEmphasis },
  body: { ...typography.body, color: colors.textDefault },
  hint: { ...typography.bodySm, color: colors.textSubtle },
  warn: { ...typography.bodySm, color: colors.payText },
  surface: {
    backgroundColor: colors.bgMuted,
    borderRadius: radius.md,
    padding: space.md,
    gap: space.sm,
  },
  banner: {
    backgroundColor: colors.payBg,
    borderRadius: radius.md,
    padding: space.md,
    gap: space.sm,
  },
  row: {
    alignItems: "center",
    gap: space.sm,
    minHeight: TOUCH_MIN,
    paddingVertical: space.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderSubtle,
  },
  pressed: { opacity: 0.55 },
});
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
