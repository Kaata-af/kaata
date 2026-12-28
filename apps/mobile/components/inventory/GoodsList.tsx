import { Ionicons } from "@expo/vector-icons";
import type { ReactNode, Ref } from "react";
import {
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type FlatListProps,
} from "react-native";
import { colors } from "../../lib/colors";
import { getCurrencyLabel } from "../../lib/currency";
import type { Product } from "../../lib/inventory-model";
import { usePrimary } from "../../lib/primary-theme";
import { countDigits, moneyText, productsText, say } from "../../lib/stock-text";
import type { StockValue } from "../../lib/stock-value";
import { radius, space, TOUCH_MIN, typography } from "../../lib/tokens";
import {
  IconButton,
  LARGE_TEXT,
  p,
  PriceTag,
  SearchBar,
  StockLeft,
  useLocaleText,
  type PictureOf,
} from "./parts";

export type GoodsFilter = "all" | "low" | "out" | "removed";
/** What is open about a product: waiting to be sent, or somebody has to look. */
export type GoodsNote = { text: string; attention?: boolean };

/** Every product with what is left of it. A tap opens it, holding it opens its menu. */
export function GoodsList({
  products,
  pins,
  counts,
  filter,
  onFilter,
  query,
  onQuery,
  scanner,
  value,
  onValue,
  sorted,
  onSort,
  onOpen,
  onMenu,
  noteOf,
  pictureOf,
  notices,
  empty,
  bottomClearance = 0,
  list,
  ...scrolling
}: {
  products: readonly Product[];
  pins: ReadonlySet<string>;
  counts: Record<GoodsFilter, number>;
  filter: GoodsFilter;
  onFilter: (filter: GoodsFilter) => void;
  query: string;
  onQuery: (text: string) => void;
  scanner?: ReactNode;
  value?: StockValue;
  onValue: () => void;
  /** Another order than by name is on. */
  sorted?: boolean;
  onSort: () => void;
  onOpen: (product: Product) => void;
  onMenu: (product: Product) => void;
  noteOf?: (product: Product) => GoodsNote | undefined;
  pictureOf: PictureOf;
  /** Above everything: what waits, what failed. */
  notices?: ReactNode;
  empty?: ReactNode;
  bottomClearance?: number;
  list?: Ref<FlatList<Product>>;
} & Pick<
  FlatListProps<Product>,
  | "refreshing"
  | "onRefresh"
  | "onScroll"
  | "scrollEventThrottle"
  | "onScrollBeginDrag"
  | "onScrollEndDrag"
>) {
  const { c, row, dir } = useLocaleText();
  const removed = filter === "removed";
  return (
    <FlatList
      {...scrolling}
      ref={list}
      style={p.grow}
      data={products}
      keyExtractor={(product) => product.id}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      contentContainerStyle={{ paddingBottom: bottomClearance + space.lg }}
      scrollIndicatorInsets={{ bottom: bottomClearance }}
      ListHeaderComponent={
        <View style={s.top}>
          {notices}
          <SearchBar value={query} onChange={onQuery} scanner={scanner} />
          <View style={[s.bar, row]}>
            <Filters value={filter} counts={counts} onChange={onFilter} />
            <IconButton
              testID="inventory-sort"
              name="swap-vertical"
              label={c.sort}
              on={!!sorted}
              onPress={onSort}
            />
          </View>
          {value && !removed && <ValueLine value={value} onPress={onValue} />}
        </View>
      }
      ListEmptyComponent={<View>{empty}</View>}
      ListFooterComponent={
        counts.removed > 0 && !removed ? (
          <Pressable
            testID="inventory-removed"
            accessibilityRole="button"
            onPress={() => onFilter("removed")}
            style={({ pressed }) => [s.removed, row, pressed && p.pressed]}
          >
            <Ionicons name="archive-outline" size={18} color={colors.textSubtle} />
            <Text style={[p.hint, dir]}>
              {c.removed + "  "}
              <Text style={s.filterText}>{countDigits(counts.removed)}</Text>
            </Text>
          </Pressable>
        ) : undefined
      }
      renderItem={({ item }) => (
        <GoodsRow
          product={item}
          pinned={!removed && pins.has(item.id)}
          note={noteOf?.(item)}
          pictureOf={pictureOf}
          onPress={() => onOpen(item)}
          onLongPress={() => onMenu(item)}
        />
      )}
    />
  );
}

function Filters({
  value,
  counts,
  onChange,
}: {
  value: GoodsFilter;
  counts: Record<GoodsFilter, number>;
  onChange: (filter: GoodsFilter) => void;
}) {
  const { c, row } = useLocaleText();
  const primary = usePrimary();
  const shown: GoodsFilter[] = ["all", "low", "out"];
  // Only while it is on: the way there is at the end of the list.
  if (value === "removed") shown.push("removed");
  return (
    <View style={[s.filters, row]}>
      {shown.map((key) => {
        const selected = key === value;
        const needsYou = (key === "low" || key === "out") && counts[key] > 0;
        return (
          <Pressable
            key={key}
            testID={"inventory-filter-" + key}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            onPress={() => onChange(key)}
            hitSlop={{ top: 4, bottom: 4 }}
            style={({ pressed }) => [
              s.filter,
              row,
              selected && primary.solid,
              pressed && p.pressed,
            ]}
          >
            <Text style={[s.filterText, selected && s.inverted]}>{c[key]}</Text>
            <Text style={[s.filterText, s.count, needsYou && s.needsYou, selected && s.inverted]}>
              {countDigits(counts[key])}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** One line. The reports behind it open with a tap, so the list starts high up. */
function ValueLine({ value, onPress }: { value: StockValue; onPress: () => void }) {
  const { c, rtl, row, dir, locale } = useLocaleText();
  const { fontScale } = useWindowDimensions();
  return (
    <Pressable
      testID="inventory-value"
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [s.value, row, pressed && p.pressed]}
    >
      <View style={p.grow}>
        <View style={fontScale > LARGE_TEXT ? undefined : [s.valueLine, row]}>
          <Text style={[p.body, dir]}>{c.value}</Text>
          {value.totals.length > 0 && (
            <Text style={[s.valueAmount, dir]}>
              {value.totals
                .map(({ minor, currency }) => moneyText(minor, getCurrencyLabel(currency)))
                .join(rtl ? "، " : ", ")}
            </Text>
          )}
        </View>
        <ValueMissing value={value} />
      </View>
      <Ionicons
        name={rtl ? "chevron-back" : "chevron-forward"}
        size={16}
        color={colors.textSubtle}
      />
    </Pressable>
  );
}

/** What the sum doesn't hold, in words. */
export function ValueMissing({ value }: { value: StockValue }) {
  const { c, dir, locale } = useLocaleText();
  const { totals, withoutCost, belowZero } = value;
  if (!totals.length && withoutCost.length)
    return <Text style={[p.small, dir]}>{c.valueNone}</Text>;
  return (
    <>
      {withoutCost.length > 0 && (
        <Text style={[p.small, dir]}>
          {say(locale, "valueWithout", { count: productsText(locale, withoutCost.length) })}
        </Text>
      )}
      {belowZero.length > 0 && (
        <Text style={[p.small, dir]}>
          {say(locale, "valueBelow", { count: productsText(locale, belowZero.length) })}
        </Text>
      )}
    </>
  );
}

function GoodsRow({
  product,
  pinned,
  note,
  pictureOf,
  onPress,
  onLongPress,
}: {
  product: Product;
  pinned: boolean;
  note?: GoodsNote;
  pictureOf: PictureOf;
  onPress: () => void;
  onLongPress: () => void;
}) {
  const { c, row, dir } = useLocaleText();
  const { fontScale } = useWindowDimensions();
  const large = fontScale > LARGE_TEXT;
  const price = { minor: product.price_minor, currency: product.currency, unit: product.unit };
  return (
    <Pressable
      testID={"product-row-" + product.id}
      accessibilityRole="button"
      accessibilityHint={pinned ? c.pinned : undefined}
      onPress={onPress}
      onLongPress={onLongPress}
      style={({ pressed }) => [s.row, row, pressed && s.rowPressed]}
    >
      {pictureOf(product, { pinned })}
      <View style={[p.grow, s.words]}>
        <Text numberOfLines={2} style={[p.title, dir]}>
          {product.name}
        </Text>
        <StockLeft product={product} />
        {note && <Text style={[note.attention ? p.attention : p.small, dir]}>{note.text}</Text>}
        {large && <PriceTag {...price} inline />}
      </View>
      {!large && <PriceTag {...price} />}
    </Pressable>
  );
}

const s = StyleSheet.create({
  top: { paddingHorizontal: space.lg, paddingTop: space.md, gap: space.sm },
  bar: { alignItems: "center" },
  filters: { flex: 1, minWidth: 0, flexWrap: "wrap", gap: 6 },
  filter: {
    minHeight: 36,
    alignItems: "center",
    gap: 6,
    paddingHorizontal: space.md,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.borderDefault,
  },
  filterText: {
    ...typography.bodySm,
    fontFamily: typography.label.fontFamily,
    color: colors.textDefault,
  },
  count: { color: colors.textSubtle },
  needsYou: { color: colors.needsYouText, fontFamily: typography.labelBold.fontFamily },
  inverted: { color: colors.textInverted },
  removed: {
    minHeight: 48,
    alignItems: "center",
    gap: space.sm,
    marginHorizontal: space.lg,
  },
  value: {
    minHeight: TOUCH_MIN,
    alignItems: "center",
    gap: space.sm,
    paddingVertical: space.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderSubtle,
  },
  valueLine: { justifyContent: "space-between", flexWrap: "wrap", columnGap: space.md },
  valueAmount: {
    ...typography.labelBold,
    color: colors.textEmphasis,
    fontVariant: ["tabular-nums"],
  },
  row: {
    minHeight: 76,
    alignItems: "center",
    gap: space.md,
    marginHorizontal: space.lg,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderSubtle,
  },
  rowPressed: { opacity: 0.55 },
  words: { gap: 2 },
});
