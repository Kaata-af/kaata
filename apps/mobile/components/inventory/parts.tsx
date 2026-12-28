// The small pieces every Inventory screen shares: a product's picture, what is left
// of it, its price, the stepper and the three verbs. One look for one thing.
import { Ionicons } from "@expo/vector-icons";
import type { ComponentProps, ReactNode } from "react";
import {
  Image,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { colors } from "../../lib/colors";
import { getCurrencyLabel } from "../../lib/currency";
import { rowDir, textDir, useIsRTL } from "../../lib/direction";
import { getLocale } from "../../lib/i18n";
import { parseQuantity, type Product } from "../../lib/inventory-model";
import type { ProductVerb as Verb } from "../../lib/product-rights";
import { stockLevel } from "../../lib/inventory-view";
import { usePrimary } from "../../lib/primary-theme";
import { stockCopy } from "../../lib/stock-copy";
import { moneyText, say, stockText } from "../../lib/stock-text";
import { radius, space, TOUCH_MIN, typography } from "../../lib/tokens";
import { CalculatorTextInput } from "../CalculatorTextInput";
import { LTR_INPUT } from "../FormField";

export type IconName = ComponentProps<typeof Ionicons>["name"];
/** Draws a product's picture. The live screens load it, see LivePicture. */
export type PictureOf = (product: Product, look?: { size?: number; pinned?: boolean }) => ReactNode;
/** From here on, words and amounts no longer fit beside each other. */
export const LARGE_TEXT = 1.3;
const STEP_VALUE = 44;

/** Number fields always start at the left. In this font every digit is equally wide, so
 *  the space before the first one puts a short number in the middle of its box. */
export function middle(value: string, least: number, fontScale: number) {
  const digits = Math.max(1, value.length) * typography.numRow.fontSize * 0.6 * fontScale;
  const width = Math.max(least, digits + 12);
  return { width, paddingLeft: (width - 2 - digits) / 2 };
}

export const useLocaleText = () => {
  const rtl = useIsRTL();
  const locale = getLocale();
  return { rtl, locale, c: stockCopy[locale], row: rowDir(rtl), dir: textDir(rtl) };
};

/** Without a photo the first letter stands there: a column of equal boxes helps nobody.
 *  The pin sits on the corner, where a long name can't push it away. */
export function ProductPicture({
  pinned,
  sending,
  children,
  ...picture
}: {
  product: Pick<Product, "name">;
  uri?: string;
  size?: number;
  pinned?: boolean;
  /** The photo is still only on this phone, or it could not be sent. */
  sending?: "waiting" | "failed";
  /** Something else than a photo in its place: the example's drawings. */
  children?: ReactNode;
}) {
  const { rtl } = useLocaleText();
  const face = children ?? <Picture {...picture} />;
  if (!pinned && !sending) return face;
  return (
    <View>
      {face}
      {pinned && (
        <View style={[p.pin, { top: -6 }, rtl ? { right: -6 } : { left: -6 }]}>
          <Ionicons name="pin" size={12} color={colors.textEmphasis} accessible={false} />
        </View>
      )}
      {sending && (
        <View style={[p.pin, { bottom: -6 }, rtl ? { left: -6 } : { right: -6 }]}>
          <Ionicons
            name={sending === "failed" ? "alert" : "time-outline"}
            size={13}
            color={sending === "failed" ? colors.needsYouText : colors.textEmphasis}
            accessible={false}
          />
        </View>
      )}
    </View>
  );
}

function Picture({
  product,
  uri,
  size = 52,
}: {
  product: Pick<Product, "name">;
  uri?: string;
  size?: number;
}) {
  const shape = { width: size, height: size, borderRadius: size > 60 ? radius.lg : radius.md };
  if (uri)
    return (
      <Image
        source={{ uri }}
        accessible={false}
        accessibilityIgnoresInvertColors
        style={[p.picture, shape]}
      />
    );
  return (
    <View style={[p.picture, shape]} accessible={false}>
      <Text allowFontScaling={false} style={[p.letter, size > 60 && p.largeLetter]}>
        {Array.from(product.name.trim())[0]?.toUpperCase()}
      </Text>
    </View>
  );
}

/** Low is an outline, sold out is filled, so the two differ without the color too. */
export function StockMark({ product }: { product: Product }) {
  const { c } = useLocaleText();
  const level = stockLevel(product);
  if (level === "onHand") return null;
  const label =
    level === "low" ? c.low : level === "out" ? c.out : level === "below" ? c.belowZero : c.removed;
  const filled = level === "out" || level === "below";
  return (
    <View style={[p.mark, filled && p.markFilled, level === "archived" && p.markQuiet]}>
      <Text
        style={[
          p.markText,
          filled && p.markTextFilled,
          level === "archived" && { color: colors.textSubtle },
        ]}
      >
        {label}
      </Text>
    </View>
  );
}

/** «2 کارتن، 1 پتنوس، 5 دانه», with its mark when somebody has to act. */
export function StockLeft({ product, quiet }: { product: Product; quiet?: boolean }) {
  const { locale, row, dir } = useLocaleText();
  const level = stockLevel(product);
  return (
    <View style={[p.left, row]}>
      <StockMark product={product} />
      {level !== "out" && (
        <Text style={[quiet ? p.hint : p.leftText, dir, level === "low" && p.lowText]}>
          {stockText(locale, product, product.on_hand_milli)}
        </Text>
      )}
    </View>
  );
}

/** The amount, then what it is for. Always the product's own currency. */
export function PriceTag({
  minor,
  currency,
  unit,
  inline,
}: {
  minor: number;
  currency: string;
  unit: string;
  inline?: boolean;
}) {
  const { rtl, locale, c } = useLocaleText();
  // It stands at the far edge, but reads in the reader's own direction.
  const side = [textDir(rtl), !inline && ({ textAlign: rtl ? "left" : "right" } as const)];
  const per = say(locale, "per", { unit });
  if (!minor) return <Text style={[p.hint, side]}>{c.noPrice}</Text>;
  if (inline)
    return (
      <Text style={[p.hint, side]}>
        <Text style={p.inlinePrice}>{moneyText(minor, getCurrencyLabel(currency))}</Text>
        {"  " + per}
      </Text>
    );
  return (
    <View style={p.price}>
      <Text style={[p.amount, side]}>{moneyText(minor)}</Text>
      <Text style={[p.small, side]}>{moneyLabel(currency) + " " + per}</Text>
    </View>
  );
}
const moneyLabel = (currency: string) => `\u2066${getCurrencyLabel(currency)}\u2069`;

/** Plus stands at the outer edge, exactly where the lone plus stood before the
 *  first tap, so a second tap adds one more. */
export function Stepper({
  value,
  label,
  whole,
  least,
  onChange,
  onStep,
}: {
  value?: string;
  /** What is counted, for a screen reader: "Eggs, carton". */
  label: string;
  /** Half of it can't be sold, so the number pad has no point. */
  whole?: boolean;
  /** In thousandths: the minus rests here. Without it the last one takes the line away. */
  least?: number;
  onChange: (value: string) => void;
  onStep: (by: 1 | -1) => void;
}) {
  const { c, row } = useLocaleText();
  const { fontScale } = useWindowDimensions();
  const primary = usePrimary();
  const resting = least !== undefined && (parseQuantity(value ?? "") ?? 0) <= least;
  const button = (by: 1 | -1) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${by > 0 ? (value ? c.oneMore : c.add) : c.fewer} · ${label}`}
      disabled={by < 0 && resting}
      onPress={() => onStep(by)}
      hitSlop={{ top: 4, bottom: 4 }}
      style={({ pressed }) => [
        p.step,
        by > 0 && (value ? primary.fill : p.lonePlus),
        pressed && p.pressed,
      ]}
    >
      <Ionicons
        name={by > 0 ? "add" : "remove"}
        size={22}
        color={
          by > 0 && value
            ? colors.textInverted
            : by < 0 && resting
              ? colors.textMuted
              : colors.textEmphasis
        }
      />
    </Pressable>
  );
  if (!value) return button(1);
  return (
    <View style={[p.stepper, row]}>
      {button(-1)}
      <CalculatorTextInput
        value={value}
        onChangeText={onChange}
        accessibilityLabel={`${c.quantity} · ${label}`}
        keyboardType="decimal-pad"
        calculatorPrecision={whole ? 0 : 3}
        maxLength={16}
        selectTextOnFocus
        style={[LTR_INPUT, p.stepValue, middle(value, STEP_VALUE, fontScale)]}
      />
      {button(1)}
    </View>
  );
}

/** One of a few, side by side: a size, or a way to do it. */
export function Segments<Id extends string>({
  options,
  value,
  onChange,
  disabled,
  testID,
}: {
  options: readonly { id: Id; name: string }[];
  value: Id;
  onChange: (id: Id) => void;
  disabled?: boolean;
  testID?: string;
}) {
  const { row } = useLocaleText();
  return (
    <View testID={testID} accessibilityRole="radiogroup" style={[p.segments, row]}>
      {options.map(({ id, name }) => {
        const chosen = id === value;
        return (
          <Pressable
            key={id}
            accessibilityRole="radio"
            accessibilityState={{ checked: chosen, disabled }}
            disabled={disabled}
            onPress={() => onChange(id)}
            style={[p.segment, chosen && p.segmentChosen]}
          >
            <Text style={[p.segmentText, chosen && p.segmentTextChosen]}>{name}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** One answer of several that wrap, or a word that unfolds something. */
export function Chip({
  label,
  icon,
  chosen,
  radio,
  disabled,
  onPress,
  testID,
}: {
  label: string;
  icon?: IconName;
  chosen?: boolean;
  radio?: boolean;
  disabled?: boolean;
  onPress: () => void;
  testID?: string;
}) {
  const { row } = useLocaleText();
  return (
    <Pressable
      testID={testID}
      accessibilityRole={radio ? "radio" : "button"}
      accessibilityState={radio ? { checked: !!chosen, disabled } : { selected: chosen, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [p.chip, row, chosen && p.chipChosen, pressed && p.pressed]}
    >
      {icon && (
        <Ionicons
          name={icon}
          size={16}
          color={chosen ? colors.textEmphasis : colors.textSubtle}
          accessible={false}
        />
      )}
      <Text style={[p.body, chosen && p.chipText]}>{label}</Text>
    </Pressable>
  );
}

export function SearchBar({
  value,
  onChange,
  scanner,
}: {
  value: string;
  onChange: (text: string) => void;
  scanner?: ReactNode;
}) {
  const { c, row, dir } = useLocaleText();
  return (
    <View style={[p.search, row]}>
      <Ionicons name="search-outline" size={20} color={colors.textSubtle} />
      <TextInput
        style={[p.searchText, dir]}
        value={value}
        onChangeText={onChange}
        placeholder={c.search}
        accessibilityLabel={c.search}
        placeholderTextColor={colors.textSubtle}
        autoCorrect={false}
        returnKeyType="search"
      />
      {!!value && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={c.clear}
          onPress={() => onChange("")}
          style={p.icon}
        >
          <Ionicons name="close-circle" size={20} color={colors.textSubtle} />
        </Pressable>
      )}
      {scanner}
    </View>
  );
}

export type { ProductVerb as Verb } from "../../lib/product-rights";
export const verbIcon: Record<Verb, IconName> = {
  sell: "receipt-outline",
  buy: "cube-outline",
  correct: "clipboard-outline",
};

/** Sell, buy and correct stand together everywhere, in this order. Stock has no
 *  money direction, so none of them is red or green. */
export function VerbTiles({
  verbs,
  locked,
  onPress,
}: {
  verbs: readonly Verb[];
  /** These need Gold. They keep their words and their place. */
  locked?: (verb: Verb) => boolean;
  onPress: (verb: Verb) => void;
}) {
  const { c, row } = useLocaleText();
  const primary = usePrimary();
  const { fontScale } = useWindowDimensions();
  const stacked = fontScale > 1.6;
  return (
    <View style={[p.verbs, stacked ? p.column : row]}>
      {verbs.map((verb) => {
        const main = verb === "sell";
        const ink = main ? colors.textInverted : colors.textEmphasis;
        return (
          <Pressable
            key={verb}
            testID={`product-${verb}`}
            accessibilityRole="button"
            accessibilityLabel={locked?.(verb) ? `${c[verb]} · ${c.needsGold}` : undefined}
            onPress={() => onPress(verb)}
            style={({ pressed }) => [
              p.verb,
              stacked ? row : p.grow,
              main && primary.solid,
              pressed && p.pressed,
            ]}
          >
            <Ionicons
              name={locked?.(verb) ? "lock-closed-outline" : verbIcon[verb]}
              size={22}
              color={ink}
            />
            <Text style={[p.verbText, { color: ink }]}>{c[verb]}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function IconButton({
  name,
  label,
  onPress,
  selected,
  on,
  color = colors.textEmphasis,
  disabled,
  testID,
}: {
  name: IconName;
  label: string;
  onPress: () => void;
  selected?: boolean;
  /** Selected, and shown with a surface because the sign itself doesn't change. */
  on?: boolean;
  color?: string;
  disabled?: boolean;
  testID?: string;
}) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: on ?? selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [p.icon, on && p.iconOn, pressed && p.pressed]}
    >
      <Ionicons name={name} size={22} color={disabled ? colors.textMuted : color} />
    </Pressable>
  );
}

export function Heading({
  title,
  trailing,
  style,
}: {
  title: string;
  trailing?: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const { row, dir } = useLocaleText();
  return (
    <View style={[p.heading, row, style]}>
      <Text accessibilityRole="header" style={[p.headingText, p.grow, dir]}>
        {title}
      </Text>
      {trailing}
    </View>
  );
}

export const p = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bgDefault },
  grow: { flex: 1, minWidth: 0 },
  column: { flexDirection: "column" },
  pressed: { opacity: 0.55 },
  title: { ...typography.labelBold, color: colors.textEmphasis },
  body: { ...typography.body, color: colors.textDefault },
  hint: { ...typography.bodySm, color: colors.textSubtle },
  small: { ...typography.hint, color: colors.textSubtle },
  attention: { ...typography.bodySm, color: colors.needsYouText },
  amount: { ...typography.numRow, color: colors.textEmphasis },
  icon: {
    width: TOUCH_MIN,
    height: TOUCH_MIN,
    alignItems: "center",
    justifyContent: "center",
  },
  iconOn: { backgroundColor: colors.bgSubtle, borderRadius: radius.md },
  picture: {
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
    backgroundColor: colors.bgMuted,
  },
  pin: {
    position: "absolute",
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.bgDefault,
    borderWidth: 1,
    borderColor: colors.borderDefault,
  },
  letter: { ...typography.heading, color: colors.textMuted },
  largeLetter: { ...typography.display, color: colors.textMuted },
  left: { alignItems: "center", flexWrap: "wrap", columnGap: 6, rowGap: 2 },
  leftText: { ...typography.body, color: colors.textDefault, flexShrink: 1 },
  lowText: { color: colors.needsYouText },
  mark: {
    paddingHorizontal: 7,
    paddingVertical: 1,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.needsYouEdge,
    backgroundColor: colors.needsYouPaper,
  },
  markFilled: { backgroundColor: colors.needsYou, borderColor: colors.needsYou },
  markQuiet: { backgroundColor: colors.bgMuted, borderColor: colors.borderDefault },
  markText: { ...typography.caption, color: colors.needsYouText },
  markTextFilled: { color: colors.textInverted },
  price: { flexShrink: 0, maxWidth: "42%" },
  inlinePrice: {
    ...typography.bodySm,
    fontFamily: typography.numRow.fontFamily,
    color: colors.textEmphasis,
  },
  stepper: {
    alignItems: "center",
    borderRadius: radius.pill,
    backgroundColor: colors.bgMuted,
    borderWidth: 1,
    borderColor: colors.borderDefault,
  },
  step: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
  },
  lonePlus: { backgroundColor: colors.bgSubtle },
  stepValue: {
    ...typography.numRow,
    color: colors.textEmphasis,
    height: 40,
    padding: 0,
  },
  segments: { gap: 2, padding: 3, borderRadius: radius.md, backgroundColor: colors.bgMuted },
  segment: {
    flex: 1,
    minHeight: 40,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 4,
    borderRadius: radius.md - 3,
  },
  segmentChosen: {
    backgroundColor: colors.bgDefault,
    borderWidth: 1,
    borderColor: colors.borderEmphasis,
  },
  segmentText: { ...typography.label, color: colors.textSubtle, textAlign: "center" },
  segmentTextChosen: { ...typography.labelBold, color: colors.textEmphasis },
  chips: { flexWrap: "wrap", gap: space.sm },
  chip: {
    minHeight: TOUCH_MIN - 4,
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    paddingHorizontal: space.md,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.borderDefault,
  },
  chipChosen: { borderColor: colors.textEmphasis, borderWidth: 1.5 },
  chipText: { fontFamily: typography.labelBold.fontFamily, color: colors.textEmphasis },
  search: {
    minHeight: TOUCH_MIN,
    alignItems: "center",
    gap: space.sm,
    paddingHorizontal: space.md,
    backgroundColor: colors.bgMuted,
    borderRadius: radius.md,
  },
  searchText: {
    ...typography.body,
    color: colors.textDefault,
    flex: 1,
    minWidth: 0,
    minHeight: TOUCH_MIN,
  },
  verbs: { gap: space.sm },
  verb: {
    minHeight: 64,
    paddingHorizontal: space.sm,
    paddingVertical: space.sm,
    gap: 4,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.borderDefault,
    backgroundColor: colors.bgDefault,
  },
  verbText: {
    ...typography.bodySm,
    fontFamily: typography.labelBold.fontFamily,
    textAlign: "center",
  },
  heading: { alignItems: "center", minHeight: 36, gap: space.sm },
  headingText: {
    ...typography.bodySm,
    fontFamily: typography.labelBold.fontFamily,
    color: colors.textSubtle,
  },
});
