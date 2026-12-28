import { Ionicons } from "@expo/vector-icons";
import { Fragment } from "react";
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { colors } from "../../lib/colors";
import { getCurrencyLabel } from "../../lib/currency";
import { editText } from "../../lib/edit-text";
import type { Product } from "../../lib/inventory-model";
import { suggestPriceMinor } from "../../lib/inventory-units";
import { stockLevel } from "../../lib/inventory-view";
import { altogetherText, countOf, lowText, moneyText, say, stockParts } from "../../lib/stock-text";
import { radius, space, TOUCH_MIN, typography } from "../../lib/tokens";
import { RecordActions } from "../RecordActions";
import { ScreenHeader } from "../SettingsScreen";
import {
  Heading,
  IconButton,
  LARGE_TEXT,
  p,
  ProductPicture,
  StockMark,
  useLocaleText,
  VerbTiles,
  type Verb,
} from "./parts";

export type StockChange = {
  id: string;
  /** "Sale", "Purchase" or the reason of a correction. */
  title: string;
  date: string;
  incoming: boolean;
  /** Already said in the size that was sold: «۲ کارتن». */
  count: string;
};

/** What is left, what can be done, what it costs, what happened. In that order. */
export function ProductPage({
  product,
  uri,
  pinned,
  changes,
  verbs,
  onBack,
  onPin,
  onVerb,
  onSizes,
  onChange,
  onHistory,
  onEdit,
  onRemove,
}: {
  product: Product;
  uri?: string;
  pinned: boolean;
  /** The latest few. The whole history has a page of its own. */
  changes: readonly StockChange[];
  verbs: readonly Verb[];
  onBack: () => void;
  onPin: () => void;
  onVerb: (verb: Verb) => void;
  onSizes?: () => void;
  onChange: (change: StockChange) => void;
  onHistory: () => void;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const { c, rtl, row, dir, locale } = useLocaleText();
  const meta = [product.category, product.sku].filter(Boolean).join(" · ");
  return (
    <View style={p.page}>
      <ScreenHeader
        title={c.product}
        isRTL={rtl}
        onBack={onBack}
        trailing={
          <IconButton
            name={pinned ? "pin" : "pin-outline"}
            label={pinned ? c.unpin : c.pin}
            selected={pinned}
            onPress={onPin}
          />
        }
      />
      <ScrollView style={p.grow} contentContainerStyle={s.content}>
        <View style={[s.head, row]}>
          <ProductPicture product={product} uri={uri} size={72} />
          <View style={p.grow}>
            <Text accessibilityRole="header" style={[s.name, dir]}>
              {product.name}
            </Text>
            {!!meta && <Text style={[p.hint, dir]}>{meta}</Text>}
          </View>
        </View>
        <LeftCard product={product} />
        <VerbTiles verbs={verbs} onPress={onVerb} />
        <Prices product={product} onSizes={onSizes} />
        {changes.length > 0 && (
          <View>
            <Heading title={c.history} />
            {changes.map((change) => (
              <Pressable
                key={change.id}
                accessibilityRole="button"
                onPress={() => onChange(change)}
                style={({ pressed }) => [s.change, row, pressed && p.pressed]}
              >
                <Ionicons
                  name={change.incoming ? "arrow-down" : "arrow-up"}
                  size={18}
                  color={colors.textSubtle}
                />
                <View style={p.grow}>
                  <Text style={[p.body, dir]}>{change.title}</Text>
                  <Text style={[p.small, dir]}>{change.date}</Text>
                </View>
                <Text style={[s.changeCount, { writingDirection: rtl ? "rtl" : "ltr" }]}>
                  {(change.incoming ? "+ " : "− ") + change.count}
                </Text>
              </Pressable>
            ))}
            <Pressable
              accessibilityRole="button"
              onPress={onHistory}
              style={({ pressed }) => [s.whole, row, pressed && p.pressed]}
            >
              <Text style={[s.link, dir]}>{c.wholeHistory}</Text>
              <Ionicons
                name={rtl ? "chevron-back" : "chevron-forward"}
                size={16}
                color={colors.textEmphasis}
              />
            </Pressable>
          </View>
        )}
        <RecordActions
          testID="product-actions"
          place="inside"
          start={{ label: editText("edit"), icon: "create-outline", onPress: onEdit }}
          end={{ label: editText("removeFromList"), icon: "archive-outline", onPress: onRemove }}
        />
      </ScrollView>
    </View>
  );
}

/** The count as somebody would say it out loud, one figure per size. */
function LeftCard({ product }: { product: Product }) {
  const { c, row, dir, locale } = useLocaleText();
  const { fontScale } = useWindowDimensions();
  const level = stockLevel(product);
  const parts = stockParts(locale, product, product.on_hand_milli);
  const needsYou = level === "low" || level === "out" || level === "below";
  const sized = (product.sizes?.filter((size) => !size.retired).length ?? 0) > 1;
  return (
    <View style={[s.left, needsYou && s.leftNeedsYou]}>
      <View style={[s.leftTop, row]}>
        <Text style={[p.hint, p.grow, dir]}>{c.left}</Text>
        <StockMark product={product} />
      </View>
      <View style={[s.parts, fontScale > LARGE_TEXT ? s.partsStacked : row]}>
        {parts.map((part, index) => (
          <Fragment key={part.name}>
            {index > 0 && fontScale <= LARGE_TEXT && <View style={s.divider} />}
            <View style={fontScale > LARGE_TEXT ? [s.partLine, row] : s.part}>
              <Text style={s.partCount}>{part.count}</Text>
              <Text style={[p.body, { textAlign: "center" }]}>{part.unit}</Text>
            </View>
          </Fragment>
        ))}
      </View>
      {(sized || product.low_milli > 0) && (
        <View style={[s.leftNotes, row]}>
          {sized && parts.length > 1 && (
            <Text style={[p.small, dir]}>{altogetherText(locale, product)}</Text>
          )}
          {product.low_milli > 0 && (
            <Text style={[p.small, dir]}>
              {say(locale, "lowAt", { count: lowText(locale, product) })}
            </Text>
          )}
        </View>
      )}
    </View>
  );
}

function Prices({ product, onSizes }: { product: Product; onSizes?: () => void }) {
  const { c, rtl, row, dir, locale } = useLocaleText();
  const sizes = [...(product.sizes?.filter((size) => !size.retired) ?? [])].reverse();
  const sized = sizes.length > 1;
  const money = (minor: number) =>
    minor ? moneyText(minor, getCurrencyLabel(product.currency)) : c.noPrice;
  const line = (label: string, note: string, amount: string, last?: boolean) => (
    <View key={label} style={[s.price, row, last && s.lastPrice]}>
      <Text style={[p.body, p.grow, dir]}>
        {label}
        {!!note && <Text style={p.small}>{"  " + note}</Text>}
      </Text>
      <Text style={p.amount}>{amount}</Text>
    </View>
  );
  return (
    <View>
      <Heading
        title={sized ? c.unitsAndPrices : c.sellingPrice}
        trailing={
          sized && onSizes ? (
            <Pressable
              accessibilityRole="button"
              onPress={onSizes}
              style={[s.changeSizes, { alignItems: rtl ? "flex-start" : "flex-end" }]}
            >
              <Text style={s.link}>{c.change}</Text>
            </Pressable>
          ) : undefined
        }
      />
      {sized
        ? sizes.map((size, index) => {
            const next = sizes[index + 1];
            return line(
              size.name,
              next ? "= " + countOf(locale, next.name, (size.factor / next.factor) * 1000) : "",
              money(suggestPriceMinor(product, size.id)),
            );
          })
        : line(say(locale, "per", { unit: product.unit }), "", money(product.price_minor))}
      {line(
        c.purchaseCost,
        say(locale, "per", { unit: product.unit }),
        money(product.cost_minor),
        true,
      )}
      {!sized && onSizes && (
        <Pressable
          accessibilityRole="button"
          onPress={onSizes}
          style={({ pressed }) => [s.offer, row, pressed && p.pressed]}
        >
          <Ionicons name="layers-outline" size={20} color={colors.textEmphasis} />
          <Text style={[p.body, p.grow, dir]}>{c.addUnits}</Text>
          <Ionicons
            name={rtl ? "chevron-back" : "chevron-forward"}
            size={16}
            color={colors.textSubtle}
          />
        </Pressable>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  content: { padding: space.lg, gap: space.lg },
  head: { alignItems: "center", gap: space.md },
  name: { ...typography.heading, color: colors.textEmphasis },
  left: {
    gap: space.sm,
    padding: space.md,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.borderDefault,
    backgroundColor: colors.bgMuted,
  },
  leftNeedsYou: { backgroundColor: colors.needsYouPaper, borderColor: colors.needsYouEdge },
  leftTop: { alignItems: "center", minHeight: 20 },
  leftNotes: { flexWrap: "wrap", justifyContent: "space-between", columnGap: space.md, rowGap: 2 },
  parts: { alignItems: "center", flexWrap: "wrap", rowGap: space.sm },
  partsStacked: { flexDirection: "column", alignItems: "stretch", flexWrap: "nowrap" },
  part: { flex: 1, minWidth: 72, alignItems: "center" },
  partLine: { alignItems: "center", gap: space.md },
  partCount: { ...typography.display, color: colors.textEmphasis },
  divider: { width: 1, height: 36, backgroundColor: colors.borderDefault },
  price: {
    minHeight: 42,
    alignItems: "center",
    gap: space.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderSubtle,
  },
  lastPrice: { borderBottomWidth: 0 },
  changeSizes: {
    minHeight: TOUCH_MIN,
    minWidth: TOUCH_MIN,
    justifyContent: "center",
  },
  link: {
    ...typography.bodySm,
    fontFamily: typography.labelBold.fontFamily,
    color: colors.textEmphasis,
  },
  offer: {
    minHeight: 48,
    alignItems: "center",
    gap: space.md,
    paddingHorizontal: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.bgMuted,
  },
  change: {
    minHeight: 54,
    alignItems: "center",
    gap: space.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderSubtle,
  },
  changeCount: {
    ...typography.body,
    fontFamily: typography.label.fontFamily,
    color: colors.textEmphasis,
    maxWidth: "50%",
  },
  whole: { minHeight: TOUCH_MIN, alignItems: "center", gap: 4 },
});
