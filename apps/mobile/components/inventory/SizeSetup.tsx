import { Ionicons } from "@expo/vector-icons";
import { useState } from "react";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { colors } from "../../lib/colors";
import { getCurrencyLabel } from "../../lib/currency";
import type { Product } from "../../lib/inventory-model";
import { convertMilli, originalFactor, unitSuggestions } from "../../lib/inventory-units";
import { fromMinorUnits } from "../../lib/money";
import {
  growLadder,
  ladderSizes,
  shrinkLadder,
  suggestedSizePrice,
  type SizeLadder,
} from "../../lib/size-ladder";
import {
  countDigits,
  howManyText,
  moneyText,
  say,
  sizeSentence,
  stockText,
} from "../../lib/stock-text";
import { radius, space, TOUCH_MIN, typography } from "../../lib/tokens";
import { CalculatorTextInput } from "../CalculatorTextInput";
import { EntrySaveBar } from "../EntrySaveBar";
import { LTR_INPUT } from "../FormField";
import { ScreenHeader } from "../SettingsScreen";
import { Heading, IconButton, LARGE_TEXT, middle, p, ProductPicture, useLocaleText } from "./parts";

/** One line is one sentence: «۱ کارتن = 6 پتنوس». Nobody meets a factor here. */
export function SizeSetup({
  product,
  uri,
  ladder,
  onChange,
  used,
  newId,
  saving,
  onBack,
  onSave,
}: {
  product: Product;
  uri?: string;
  ladder: SizeLadder;
  onChange: (ladder: SizeLadder) => void;
  /** It has opening stock or a movement: what is saved now stays. */
  used: boolean;
  newId: () => string;
  saving?: boolean;
  onBack: () => void;
  onSave: (sizes: NonNullable<Product["sizes"]>) => void;
}) {
  const { c, rtl, row, dir, locale } = useLocaleText();
  const { fontScale } = useWindowDimensions();
  // The unit whose name is being chosen.
  const [naming, setNaming] = useState<string | null>(null);
  const sizes = ladderSizes(ladder, product);
  const names = ladder.units.map((unit) => unit.name.trim());
  const free = unitSuggestions[locale].filter((name) => !names.includes(name));
  const last = ladder.units.length - 1;
  const asked = ladder.steps.findIndex((step, i) => !step.trim() && names[i] && names[i + 1]);
  const large = fontScale > LARGE_TEXT;
  const rename = (id: string, name: string) =>
    onChange({
      ...ladder,
      units: ladder.units.map((unit) => (unit.id === id ? { ...unit, name } : unit)),
    });
  const grow = (end: "smaller" | "bigger") => {
    // The next smaller word is the likely one: carton, tray, box, piece.
    const order = unitSuggestions[locale] as readonly string[];
    const at = order.indexOf(names[end === "smaller" ? last : 0]);
    const likely =
      end === "smaller"
        ? (free.find((name) => order.indexOf(name) > at) ?? "")
        : ([...free].reverse().find((name) => order.indexOf(name) < at) ?? "");
    const id = newId();
    onChange(growLadder(ladder, end, { id, name: likely, price: "" }));
    setNaming(id);
  };
  return (
    <View style={p.page}>
      <ScreenHeader title={c.sizes} isRTL={rtl} onBack={onBack} backDisabled={saving} />
      <ScrollView
        style={p.grow}
        contentContainerStyle={s.content}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
      >
        <View style={[s.product, row]}>
          <ProductPicture product={product} uri={uri} size={40} />
          <View style={p.grow}>
            <Text style={[p.title, dir]}>{product.name}</Text>
            <Text style={[p.small, dir]}>{`${c.original}: ${product.unit}`}</Text>
          </View>
        </View>

        <View style={s.ladder}>
          <Add label={say(locale, "bigger", { unit: names[0] })} onPress={() => grow("bigger")} />
          {ladder.steps.map((step, i) => {
            const small = ladder.units[i + 1];
            // The original unit keeps its name, so the other one of the pair is named.
            const named = small.name === product.unit ? ladder.units[i] : small;
            const end = i === last - 1 ? "smaller" : i === 0 ? "bigger" : null;
            const gone = end === "smaller" ? small : ladder.units[i];
            const own = gone.name === product.unit;
            return (
              <View key={small.id} style={s.step}>
                <View style={[s.equation, row, large && s.wraps]}>
                  <Text style={[s.one, dir]}>
                    {countDigits(locale, 1) + " "}
                    <Text style={s.oneUnit}>{ladder.units[i].name || "…"}</Text>
                  </Text>
                  <Text style={s.equals}>=</Text>
                  <CalculatorTextInput
                    value={step}
                    onChangeText={(value) =>
                      onChange({
                        ...ladder,
                        steps: ladder.steps.map((old, at) => (at === i ? value : old)),
                      })
                    }
                    accessibilityLabel={`${c.howMany} ${small.name}`}
                    calculatorPrecision={0}
                    keyboardType="number-pad"
                    maxLength={7}
                    placeholder="0"
                    placeholderTextColor={colors.textMuted}
                    selectTextOnFocus
                    style={[LTR_INPUT, s.count, middle(step, 60, fontScale)]}
                  />
                  {small.name === product.unit ? (
                    <Text style={[s.oneUnit, p.grow, dir]}>{small.name}</Text>
                  ) : (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={c.unitName}
                      accessibilityValue={{ text: small.name }}
                      accessibilityState={{ expanded: naming === small.id }}
                      onPress={() => setNaming(naming === small.id ? null : small.id)}
                      style={({ pressed }) => [
                        s.unit,
                        p.grow,
                        row,
                        large && s.ownLine,
                        pressed && p.pressed,
                      ]}
                    >
                      <Text numberOfLines={1} style={[s.unitText, p.grow, dir]}>
                        {small.name || c.unitName}
                      </Text>
                      <Ionicons name="chevron-down" size={16} color={colors.textSubtle} />
                    </Pressable>
                  )}
                  {end && !own ? (
                    <IconButton
                      name="close"
                      label={say(locale, "removeUnit", { unit: gone.name })}
                      color={colors.textSubtle}
                      onPress={() => onChange(shrinkLadder(ladder, end))}
                    />
                  ) : null}
                </View>
                {naming === named.id && (
                  <View style={[s.names, row]}>
                    {free.map((name) => (
                      <Pressable
                        key={name}
                        accessibilityRole="button"
                        onPress={() => {
                          rename(named.id, name);
                          setNaming(null);
                        }}
                        style={({ pressed }) => [s.name, pressed && p.pressed]}
                      >
                        <Text style={p.body}>{name}</Text>
                      </Pressable>
                    ))}
                    <TextInput
                      value={named.name}
                      onChangeText={(name) => rename(named.id, name)}
                      accessibilityLabel={c.unitName}
                      placeholder={c.unitName}
                      placeholderTextColor={colors.textMuted}
                      maxLength={20}
                      style={[s.ownName, dir]}
                    />
                  </View>
                )}
              </View>
            );
          })}
          <Add
            label={say(locale, "smaller", { unit: names[last] })}
            onPress={() => grow("smaller")}
          />
        </View>

        {sizes && sizes.length > 1 ? (
          <>
            <View style={s.result} accessibilityLiveRegion="polite">
              <Text style={[s.sentence, dir]}>{sizeSentence(locale, sizes)}</Text>
              <Text style={[p.hint, dir]}>
                {say(locale, "stockThen", {
                  count: stockText(
                    locale,
                    { unit: product.unit, sizes },
                    convertMilli(
                      product.on_hand_milli,
                      originalFactor({ unit: product.unit, sizes }),
                      originalFactor(product),
                    ),
                  ),
                })}
              </Text>
            </View>
            <View>
              <Heading
                title={`${c.unitPrices} (\u2066${getCurrencyLabel(product.currency)}\u2069)`}
              />
              {ladder.units.map((unit) => (
                <View key={unit.id} style={[s.price, row]}>
                  <Text style={[p.body, p.grow, dir]}>{unit.name}</Text>
                  {unit.name === product.unit ? (
                    <Text style={[p.amount, s.fixedPrice]}>
                      {product.price_minor ? moneyText(product.price_minor) : c.noPrice}
                    </Text>
                  ) : (
                    <CalculatorTextInput
                      value={unit.price}
                      onChangeText={(price) =>
                        onChange({
                          ...ladder,
                          units: ladder.units.map((old) =>
                            old.id === unit.id ? { ...old, price } : old,
                          ),
                        })
                      }
                      accessibilityLabel={`${c.sellingPrice} · ${unit.name}`}
                      keyboardType="decimal-pad"
                      placeholder={String(
                        fromMinorUnits(suggestedSizePrice(product, sizes, unit.id)) || "",
                      )}
                      placeholderTextColor={colors.textMuted}
                      selectTextOnFocus
                      style={[LTR_INPUT, s.priceInput]}
                    />
                  )}
                </View>
              ))}
              <Text style={[p.small, dir, s.workedOut]}>{c.workedOut}</Text>
            </View>
          </>
        ) : (
          // The question stands where its answer will stand.
          ladder.steps.length > 0 && (
            <View style={[s.result, s.question]} accessibilityLiveRegion="polite">
              <Text style={[asked >= 0 ? s.sentence : p.body, dir]}>
                {asked >= 0
                  ? howManyText(locale, names[asked], names[asked + 1])
                  : names.includes("")
                    ? c.nameIt
                    : c.unfinished}
              </Text>
            </View>
          )
        )}
      </ScrollView>
      <EntrySaveBar
        action={{
          label: c.save,
          loading: saving,
          disabled: !sizes || sizes.length < 2,
          onPress: () => sizes && onSave(sizes),
        }}
      >
        {used && sizes && sizes.length > 1 && (
          <View style={[s.fixed, row]}>
            <Ionicons name="lock-closed-outline" size={16} color={colors.needsYouText} />
            <Text style={[p.attention, p.grow, dir]}>
              {say(locale, "fixedAfter", {
                sentence: sizeSentence(locale, [
                  sizes[0],
                  ...sizes.filter((size, i) => i > 0 && size.name === product.unit),
                ]),
              })}
            </Text>
          </View>
        )}
      </EntrySaveBar>
    </View>
  );
}

function Add({ label, onPress }: { label: string; onPress: () => void }) {
  const { row, dir } = useLocaleText();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [s.add, row, pressed && p.pressed]}
    >
      <Ionicons name="add" size={18} color={colors.textEmphasis} />
      <Text style={[p.body, p.grow, dir]}>{label}</Text>
    </Pressable>
  );
}

const field = {
  minHeight: 48,
  borderWidth: 1,
  borderColor: colors.borderDefault,
  borderRadius: radius.sm,
  backgroundColor: colors.bgDefault,
} as const;

const s = StyleSheet.create({
  content: { padding: space.lg, gap: space.lg },
  product: { alignItems: "center", gap: space.md },
  ladder: { gap: space.xs },
  step: {
    gap: space.sm,
    padding: space.sm,
    borderRadius: radius.md,
    backgroundColor: colors.bgMuted,
  },
  equation: { alignItems: "center", gap: space.sm },
  // With large text the unit takes the next line, with its remove button.
  wraps: { flexWrap: "wrap" },
  ownLine: { flexBasis: "70%" },
  one: { ...typography.label, color: colors.textEmphasis, maxWidth: "32%" },
  oneUnit: { ...typography.labelBold, color: colors.textEmphasis },
  equals: { ...typography.heading, color: colors.textSubtle },
  count: { ...field, ...typography.numRow, color: colors.textEmphasis, padding: 0 },
  unit: { ...field, alignItems: "center", gap: 4, paddingHorizontal: 10 },
  unitText: { ...typography.label, color: colors.textEmphasis },
  names: { flexWrap: "wrap", gap: 6 },
  name: {
    minHeight: 40,
    justifyContent: "center",
    paddingHorizontal: space.md,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.borderDefault,
    backgroundColor: colors.bgDefault,
  },
  ownName: {
    ...field,
    ...typography.body,
    color: colors.textEmphasis,
    minHeight: 40,
    flexGrow: 1,
    flexBasis: 110,
    paddingHorizontal: 10,
  },
  add: { minHeight: TOUCH_MIN, alignItems: "center", gap: space.sm, paddingHorizontal: space.sm },
  result: {
    gap: 4,
    padding: space.lg,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.textEmphasis,
  },
  question: { borderColor: colors.borderDefault },
  sentence: { ...typography.heading, color: colors.textEmphasis },
  price: {
    minHeight: 56,
    alignItems: "center",
    gap: space.md,
  },
  fixedPrice: { width: 120, paddingHorizontal: 12 },
  priceInput: {
    ...field,
    ...typography.numRow,
    minHeight: TOUCH_MIN,
    color: colors.textEmphasis,
    width: 120,
    paddingHorizontal: 12,
    paddingVertical: 0,
  },
  workedOut: { marginTop: space.xs },
  fixed: { alignItems: "flex-start", gap: space.sm },
});
