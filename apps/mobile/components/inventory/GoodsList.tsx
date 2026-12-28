import { Ionicons } from "@expo/vector-icons";
import type { ReactNode } from "react";
import { FlatList, Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { colors } from "../../lib/colors";
import { getCurrencyLabel } from "../../lib/currency";
import type { Product } from "../../lib/inventory-model";
import { usePrimary } from "../../lib/primary-theme";
import { countDigits, moneyText, say } from "../../lib/stock-text";
import { radius, space, TOUCH_MIN, typography } from "../../lib/tokens";
import {
  IconButton,
  LARGE_TEXT,
  p,
  PriceTag,
  ProductPicture,
  SearchBar,
  StockLeft,
  useLocaleText,
  type PictureOf,
} from "./parts";

export type GoodsFilter = "all" | "low" | "out";
export type StockValue = {
  totals: { currency: string; minor: number }[];
  /** Products left out because nobody wrote what they cost. */
  withoutCost: number;
};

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
  onSort,
  onOpen,
  onMenu,
  pictureOf,
  bottomClearance = 0,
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
  onSort: () => void;
  onOpen: (product: Product) => void;
  onMenu: (product: Product) => void;
  pictureOf: PictureOf;
  bottomClearance?: number;
}) {
  const { c, row } = useLocaleText();
  return (
    <FlatList
      style={p.grow}
      data={products}
      keyExtractor={(product) => product.id}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      contentContainerStyle={{ paddingBottom: bottomClearance + space.lg }}
      ListHeaderComponent={
        <View style={s.top}>
          <SearchBar value={query} onChange={onQuery} scanner={scanner} />
          <View style={[s.bar, row]}>
            <Filters value={filter} counts={counts} onChange={onFilter} />
            <IconButton name="swap-vertical" label={c.sort} onPress={onSort} />
          </View>
          {value && <ValueLine value={value} onPress={onValue} />}
        </View>
      }
      renderItem={({ item }) => (
        <GoodsRow
          product={item}
          pinned={pins.has(item.id)}
          uri={pictureOf(item)}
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
  const { c, row, locale } = useLocaleText();
  const primary = usePrimary();
  return (
    <View style={[s.filters, row]}>
      {(["all", "low", "out"] as const).map((key) => {
        const selected = key === value;
        const needsYou = key !== "all" && counts[key] > 0;
        return (
          <Pressable
            key={key}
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
              {countDigits(locale, counts[key])}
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
          <Text style={[s.valueAmount, dir]}>
            {value.totals
              .map(({ minor, currency }) => moneyText(minor, getCurrencyLabel(currency)))
              .join(rtl ? "، " : ", ")}
          </Text>
        </View>
        {value.withoutCost > 0 && (
          <Text style={[p.small, dir]}>
            {say(locale, "valueWithout", {
              count:
                countDigits(locale, value.withoutCost) +
                (locale === "en" ? (value.withoutCost === 1 ? " product" : " products") : ""),
            })}
          </Text>
        )}
      </View>
      <Ionicons
        name={rtl ? "chevron-back" : "chevron-forward"}
        size={16}
        color={colors.textSubtle}
      />
    </Pressable>
  );
}

function GoodsRow({
  product,
  pinned,
  uri,
  onPress,
  onLongPress,
}: {
  product: Product;
  pinned: boolean;
  uri?: string;
  onPress: () => void;
  onLongPress: () => void;
}) {
  const { c, row, dir } = useLocaleText();
  const { fontScale } = useWindowDimensions();
  const large = fontScale > LARGE_TEXT;
  const price = { minor: product.price_minor, currency: product.currency, unit: product.unit };
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityHint={pinned ? c.pinned : undefined}
      onPress={onPress}
      onLongPress={onLongPress}
      style={({ pressed }) => [s.row, row, pressed && s.rowPressed]}
    >
      <ProductPicture product={product} uri={uri} pinned={pinned} />
      <View style={[p.grow, s.words]}>
        <Text numberOfLines={2} style={[p.title, dir]}>
          {product.name}
        </Text>
        <StockLeft product={product} />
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
