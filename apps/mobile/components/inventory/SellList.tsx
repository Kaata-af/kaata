import { Ionicons } from "@expo/vector-icons";
import type { ReactNode } from "react";
import {
  FlatList,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type FlatListProps,
} from "react-native";
import { colors } from "../../lib/colors";
import { getCurrencyLabel } from "../../lib/currency";
import { parseQuantity, type Product } from "../../lib/inventory-model";
import { sizeFields, stockKey, suggestPriceMinor } from "../../lib/inventory-units";
import { stockLevel, stockProblem } from "../../lib/inventory-view";
import { usePrimary } from "../../lib/primary-theme";
import { countDigits, countOf, moneyText, say, stockText } from "../../lib/stock-text";
import { radius, space, TOUCH_MIN, typography } from "../../lib/tokens";
import {
  p,
  PriceTag,
  SearchBar,
  StockLeft,
  Stepper,
  useLocaleText,
  type IconName,
  type PictureOf,
} from "./parts";

/** What the bill holds of each product and size, by stockKey, as it was typed. */
export type Chosen = Readonly<Record<string, string>>;
export type BillSoFar = { items: number; totalMinor: number | null; currency: string };

type SellListProps = {
  products: readonly Product[];
  /** Products that don't fit on a bill, for when there is nothing else to show. */
  elsewhere: readonly Product[];
  onElsewhere: (product: Product) => void;
  pins: ReadonlySet<string>;
  chosen: Chosen;
  /** The product whose sizes are open. A search that finds one opens it. */
  open: string | null;
  onOpen: (id: string | null) => void;
  onStep: (product: Product, sizeId: string | undefined, by: 1 | -1) => void;
  onQuantity: (product: Product, sizeId: string | undefined, value: string) => void;
  onMenu: (product: Product) => void;
  query: string;
  onQuery: (text: string) => void;
  scanner?: ReactNode;
  bill?: BillSoFar;
  onBill: () => void;
  /** Nobody may add products without that right, but everybody here may sell. */
  onAddProduct?: () => void;
  onAmountOnly: () => void;
  pictureOf: PictureOf;
  /** Above everything: what waits, what failed. */
  notices?: ReactNode;
  bottomClearance?: number;
  scrolling?: Partial<
    Pick<
      FlatListProps<Product>,
      | "refreshing"
      | "onRefresh"
      | "onScroll"
      | "scrollEventThrottle"
      | "onScrollBeginDrag"
      | "onScrollEndDrag"
    >
  >;
};

const BILL_BAR = 56;

/** Tap a product and it is on the bill. One with sizes opens them first. */
export function SellList({
  products,
  elsewhere,
  onElsewhere,
  query,
  onQuery,
  scanner,
  bill,
  onBill,
  bottomClearance = 0,
  onAddProduct,
  onAmountOnly,
  notices,
  scrolling,
  ...rows
}: SellListProps) {
  const { c, locale, dir } = useLocaleText();
  const nothing = !products.length;
  const amountOnly = (
    <Choice
      icon="calculator-outline"
      title={c.amountOnly}
      hint={c.amountOnlyHint}
      onPress={onAmountOnly}
    />
  );
  const both = (
    <View style={s.choices}>
      {onAddProduct && (
        <Choice main icon="add" title={c.addProduct} hint={c.addHint} onPress={onAddProduct} />
      )}
      {amountOnly}
    </View>
  );
  const billBar = bill && (
    <BillBar bill={bill} onPress={onBill} bottom={bottomClearance + space.sm} />
  );
  const others = nothing && elsewhere.length > 0;
  if (nothing && !others && !query)
    return (
      <View style={p.grow}>
        <ScrollView
          style={p.grow}
          contentContainerStyle={[
            s.empty,
            { paddingBottom: bottomClearance + space.lg + (bill ? BILL_BAR + space.lg : 0) },
          ]}
        >
          <Ionicons name="receipt-outline" size={40} color={colors.textMuted} style={s.emptyIcon} />
          <Text style={[s.emptyTitle, dir, s.center]}>{c.sellEmpty}</Text>
          <Text style={[p.hint, dir, s.center]}>{c.sellEmptyHint}</Text>
          {both}
        </ScrollView>
        {billBar}
      </View>
    );
  return (
    <View style={p.grow}>
      <FlatList
        {...scrolling}
        style={p.grow}
        data={others ? elsewhere : products}
        keyExtractor={(product) => product.id}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={{
          paddingBottom: bottomClearance + space.lg + (bill ? BILL_BAR + space.lg : 0),
        }}
        ListHeaderComponent={
          <View style={s.top}>
            {notices}
            <SearchBar value={query} onChange={onQuery} scanner={scanner} />
          </View>
        }
        ListEmptyComponent={
          <View style={s.missing}>
            <Text style={[p.title, dir]}>{say(locale, "notFound", { text: query })}</Text>
            {both}
          </View>
        }
        ListFooterComponent={
          nothing && !others ? undefined : <View style={s.last}>{amountOnly}</View>
        }
        renderItem={({ item }) =>
          others ? (
            <ElsewhereRow
              product={item}
              pictureOf={rows.pictureOf}
              onPress={() => onElsewhere(item)}
              onLongPress={() => rows.onMenu(item)}
            />
          ) : (
            <SellRow {...rows} product={item} />
          )
        }
      />
      {billBar}
    </View>
  );
}

/** It is in the shop, but not for a bill. The page of the product has the way on. */
function ElsewhereRow({
  product,
  pictureOf,
  onPress,
  onLongPress,
}: {
  product: Product;
  pictureOf: PictureOf;
  onPress: () => void;
  onLongPress: () => void;
}) {
  const { c, row, rtl, dir } = useLocaleText();
  const why = product.archived ? c.removed : stockProblem(product) ? c.reviewFirst : c.metalAlone;
  return (
    <Pressable
      testID={"sell-elsewhere-" + product.id}
      accessibilityRole="button"
      accessibilityLabel={product.name}
      accessibilityValue={{ text: why }}
      onPress={onPress}
      onLongPress={onLongPress}
      style={({ pressed }) => [s.product, s.row, row, pressed && p.pressed]}
    >
      {pictureOf(product)}
      <View style={[p.grow, s.words]}>
        <Text numberOfLines={2} style={[p.title, dir]}>
          {product.name}
        </Text>
        <Text style={[p.hint, dir]}>{why}</Text>
      </View>
      <Ionicons
        name={rtl ? "chevron-back" : "chevron-forward"}
        size={20}
        color={colors.textSubtle}
      />
    </Pressable>
  );
}

function SellRow({
  product,
  pins,
  chosen,
  open,
  onOpen,
  onStep,
  onQuantity,
  onMenu,
  pictureOf,
}: Pick<
  SellListProps,
  "pins" | "chosen" | "open" | "onOpen" | "onStep" | "onQuantity" | "onMenu" | "pictureOf"
> & { product: Product }) {
  const { c, row, dir, locale } = useLocaleText();
  const active = product.sizes?.filter((size) => !size.retired) ?? [];
  const sized = active.length > 1;
  const isOpen = sized && open === product.id;
  const only = stockKey({ product_id: product.id, ...sizeFields(product) });
  const onBill = [...active]
    .reverse()
    .flatMap((size) => {
      const milli = parseQuantity(
        chosen[stockKey({ product_id: product.id, size_id: size.id })] ?? "",
      );
      return milli ? [countOf(locale, size.name, milli)] : [];
    })
    .join(locale === "en" ? ", " : "، ");
  const pinned = pins.has(product.id);
  const priced = (minor: number) =>
    minor ? moneyText(minor, getCurrencyLabel(product.currency)) : c.noPrice;
  // The label takes the place of everything on the row, so this says the rest.
  const said = [
    priced(product.price_minor) +
      (product.price_minor ? " " + say(locale, "per", { unit: product.unit }) : ""),
    stockLevel(product) === "out"
      ? c.out
      : `${c.left}: ${stockText(locale, product, product.on_hand_milli)}`,
    onBill && say(locale, "inBill", { count: onBill }),
  ]
    .filter(Boolean)
    .join(". ");
  return (
    <View style={[s.product, isOpen && s.productOpen]}>
      <Pressable
        testID={"sell-row-" + product.id}
        accessibilityRole="button"
        accessibilityLabel={sized ? product.name : `${c.add} · ${product.name}`}
        accessibilityValue={{ text: said }}
        accessibilityState={sized ? { expanded: isOpen } : undefined}
        accessibilityHint={pinned ? c.pinned : undefined}
        onPress={() => (sized ? onOpen(isOpen ? null : product.id) : onStep(product, undefined, 1))}
        onLongPress={() => onMenu(product)}
        style={({ pressed }) => [s.row, row, pressed && p.pressed]}
      >
        {pictureOf(product, { pinned })}
        <View style={[p.grow, s.words]}>
          <Text numberOfLines={2} style={[p.title, dir]}>
            {product.name}
          </Text>
          {!isOpen && (
            <PriceTag
              inline
              minor={product.price_minor}
              currency={product.currency}
              unit={product.unit}
            />
          )}
          <StockLeft product={product} quiet />
          {!!onBill && !isOpen && (
            <Text style={[s.onBill, dir]}>{say(locale, "inBill", { count: onBill })}</Text>
          )}
        </View>
        {sized ? (
          <View style={s.unfold}>
            <Ionicons
              name={isOpen ? "chevron-up" : "chevron-down"}
              size={20}
              color={colors.textEmphasis}
            />
          </View>
        ) : (
          <Stepper
            whole={!!active.length}
            value={chosen[only]}
            label={product.name}
            onChange={(value) => onQuantity(product, undefined, value)}
            onStep={(by) => onStep(product, undefined, by)}
          />
        )}
      </Pressable>
      {isOpen && (
        <View style={s.sizes}>
          {[...active].reverse().map((size) => {
            const price = suggestPriceMinor(product, size.id);
            return (
              <Pressable
                key={size.id}
                accessibilityRole="button"
                accessibilityLabel={`${c.add} · ${product.name} · ${size.name}`}
                accessibilityValue={{ text: priced(price) }}
                onPress={() => onStep(product, size.id, 1)}
                style={({ pressed }) => [s.size, row, pressed && p.pressed]}
              >
                <View style={p.grow}>
                  <Text style={[p.title, dir]}>{size.name}</Text>
                  <Text style={[p.amount, dir]}>{priced(price)}</Text>
                </View>
                <Stepper
                  whole
                  value={chosen[stockKey({ product_id: product.id, size_id: size.id })]}
                  label={`${product.name}, ${size.name}`}
                  onChange={(value) => onQuantity(product, size.id, value)}
                  onStep={(by) => onStep(product, size.id, by)}
                />
              </Pressable>
            );
          })}
        </View>
      )}
    </View>
  );
}

/** The one way on. It is there only while something is on the bill. */
function BillBar({
  bill,
  onPress,
  bottom,
}: {
  bill: BillSoFar;
  onPress: () => void;
  bottom: number;
}) {
  const { c, row, rtl, dir, locale } = useLocaleText();
  const primary = usePrimary();
  return (
    <View style={[s.billShelf, { paddingBottom: bottom }]}>
      <Pressable
        testID="open-bill"
        accessibilityRole="button"
        onPress={onPress}
        style={({ pressed }) => [s.bill, primary.fill, row, pressed && s.billPressed]}
      >
        <View style={p.grow}>
          <Text style={[s.billTitle, dir]}>{c.bill}</Text>
          <Text style={[s.billItems, dir]}>
            {say(locale, bill.items === 1 ? "oneItem" : "items", {
              n: countDigits(bill.items),
            })}
          </Text>
        </View>
        <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6} style={s.billTotal}>
          {bill.totalMinor === null
            ? "—"
            : moneyText(bill.totalMinor, getCurrencyLabel(bill.currency))}
        </Text>
        <Ionicons
          name={rtl ? "chevron-back" : "chevron-forward"}
          size={20}
          color={colors.textInverted}
        />
      </Pressable>
    </View>
  );
}

/** A way to go on, with one line about what happens then. */
export function Choice({
  icon,
  title,
  hint,
  main,
  onPress,
}: {
  icon: IconName;
  title: string;
  hint: string;
  main?: boolean;
  onPress: () => void;
}) {
  const { row, dir } = useLocaleText();
  const primary = usePrimary();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [s.choice, row, main && primary.solid, pressed && p.pressed]}
    >
      <View style={[s.choiceIcon, main && s.choiceIconMain]}>
        <Ionicons name={icon} size={22} color={main ? colors.textInverted : colors.textEmphasis} />
      </View>
      <View style={p.grow}>
        <Text style={[p.title, dir, main && s.inverted]}>{title}</Text>
        <Text style={[p.hint, dir, main && s.invertedHint]}>{hint}</Text>
      </View>
    </Pressable>
  );
}

const s = StyleSheet.create({
  top: {
    paddingHorizontal: space.lg,
    paddingTop: space.md,
    paddingBottom: space.xs,
    gap: space.sm,
  },
  product: {
    marginHorizontal: space.lg,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderSubtle,
  },
  productOpen: { paddingBottom: space.md },
  row: { minHeight: 80, alignItems: "center", gap: space.md, paddingVertical: 10 },
  words: { gap: 2 },
  onBill: {
    ...typography.bodySm,
    fontFamily: typography.labelBold.fontFamily,
    color: colors.textEmphasis,
  },
  unfold: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.bgSubtle,
  },
  sizes: {
    borderRadius: radius.md,
    backgroundColor: colors.bgMuted,
    paddingHorizontal: space.md,
    paddingVertical: 6,
  },
  size: { minHeight: 52, alignItems: "center", gap: space.md, paddingVertical: 6 },
  last: { paddingHorizontal: space.lg, paddingTop: space.lg },
  // The list ends at this shelf, so nothing shows between the bill and Home's bar.
  billShelf: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    paddingTop: space.sm,
    paddingHorizontal: space.lg,
    backgroundColor: colors.bgDefault,
    borderTopWidth: 1,
    borderTopColor: colors.borderSubtle,
  },
  bill: {
    minHeight: BILL_BAR,
    borderRadius: radius.lg,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
    gap: space.sm,
    alignItems: "center",
  },
  billPressed: { opacity: 0.85 },
  billTitle: { ...typography.labelBold, color: colors.textInverted },
  billItems: { ...typography.hint, color: "#D4D4D4" },
  billTotal: {
    ...typography.heading,
    color: colors.textInverted,
    flexShrink: 1,
    maxWidth: "68%",
    fontVariant: ["tabular-nums"],
  },
  empty: { flexGrow: 1, justifyContent: "center", padding: space.lg },
  emptyIcon: { alignSelf: "center", marginBottom: space.md },
  emptyTitle: { ...typography.heading, color: colors.textEmphasis },
  center: { textAlign: "center" },
  choices: { gap: space.sm, marginTop: space.xl },
  choice: {
    minHeight: TOUCH_MIN,
    alignItems: "center",
    gap: space.md,
    padding: space.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.borderDefault,
  },
  choiceIcon: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.bgMuted,
  },
  choiceIconMain: { backgroundColor: "#FFFFFF2E" },
  inverted: { color: colors.textInverted },
  invertedHint: { color: "#D4D4D4" },
  missing: { paddingHorizontal: space.lg, paddingTop: space.xl },
});
