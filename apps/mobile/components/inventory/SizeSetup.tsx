import { Ionicons } from "@expo/vector-icons";
import { useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, useWindowDimensions, View } from "react-native";
import { colors } from "../../lib/colors";
import { getCurrencyLabel } from "../../lib/currency";
import { inventoryCopy } from "../../lib/inventory-copy";
import type { Product } from "../../lib/inventory-model";
import { convertMilli, originalFactor, unitSuggestions } from "../../lib/inventory-units";
import { parsePrice } from "../../lib/inventory-view";
import { fromMinorUnits } from "../../lib/money";
import {
  growLadder,
  insertUnit,
  ladderSizes,
  likelyName,
  misfit,
  nameChoices,
  removeUnit,
  stepHeld,
  suggestedSizePrice,
  writeStep,
  type LadderUnit,
  type SizeLadder,
} from "../../lib/size-ladder";
import {
  countDigits,
  countOf,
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
import { SheetScrollView } from "../PageSheet";
import { ScreenHeader } from "../SettingsScreen";
import {
  Heading,
  IconButton,
  LARGE_TEXT,
  middle,
  p,
  ProductPicture,
  useLocaleText,
  type PictureOf,
} from "./parts";

const NOTHING: ReadonlySet<string> = new Set();
/** More than a product can have. */
const MOST = 12;

/** One line is one sentence: «1 کارتن = 6 پتنوس». Nobody meets a factor here. */
export function SizeSetup({
  product,
  uri,
  pictureOf = (item, look) => <ProductPicture product={item} uri={uri} {...look} />,
  ladder,
  onChange,
  used,
  held = NOTHING,
  uneven,
  newId,
  saving,
  changed = true,
  problem,
  onBack,
  onSave,
}: {
  product: Product;
  uri?: string;
  pictureOf?: PictureOf;
  ladder: SizeLadder;
  onChange: (ladder: SizeLadder) => void;
  /** It has opening stock or a movement: what is saved now stays. */
  used: boolean;
  /** Saved sizes that were already counted in. */
  held?: ReadonlySet<string>;
  /** A quantity from before that this count would break into halves. */
  uneven?: number;
  newId: () => string;
  saving?: boolean;
  /** There is something to save. */
  changed?: boolean;
  problem?: string;
  onBack: () => void;
  onSave: (sizes: NonNullable<Product["sizes"]>) => void;
}) {
  const { c, rtl, row, dir, locale } = useLocaleText();
  const { fontScale } = useWindowDimensions();
  // The unit whose name is being chosen.
  const [naming, setNaming] = useState<string | null>(null);
  // A price that can't be one waits at its own field. Without it the sizes are known.
  const mispriced = new Set(
    ladder.units.filter((unit) => parsePrice(unit.price) === null).map((unit) => unit.id),
  );
  const sizes = ladderSizes(
    {
      ...ladder,
      units: ladder.units.map((unit) => (mispriced.has(unit.id) ? { ...unit, price: "" } : unit)),
    },
    product,
  );
  const names = ladder.units.map((unit) => unit.name.trim());
  const last = ladder.units.length - 1;
  const twice = names.some((name, i) => name && names.indexOf(name) !== i);
  const asked = ladder.steps.findIndex((step, i) => !step.trim() && names[i] && names[i + 1]);
  const wrong = misfit(ladder, held);
  const large = fontScale > LARGE_TEXT;
  const free = nameChoices(names, unitSuggestions[locale]);
  const rename = (id: string, name: string) =>
    onChange({
      ...ladder,
      units: ladder.units.map((unit) => (unit.id === id ? { ...unit, name } : unit)),
    });
  /** A new unit comes in with its names open, the likely one already chosen. */
  const add = (above: string | undefined, below: string | undefined, step?: number) => {
    const name = likelyName(above, below, names, unitSuggestions[locale]);
    const unit = { id: newId(), name, price: "" };
    onChange(
      step === undefined
        ? growLadder(ladder, above ? "smaller" : "bigger", unit)
        : insertUnit(ladder, step, unit),
    );
    setNaming(unit.id);
  };
  const more = ladder.units.length + ladder.retired.length < MOST;
  // The last extra size may go again as long as nothing was sold in it.
  const least = product.sizes ? 1 : 2;
  // What the first count was written in holds as many as now, for good. The smallest one
  // holds nothing, so then every number stays free.
  const original = sizes?.find((size) => size.id === ladder.original);
  const fixes = used && !held.size && sizes && original && original.factor > 1;
  const complete = !!sizes && sizes.length >= least && !uneven && !mispriced.size;
  return (
    <>
      <ScreenHeader title={c.sizes} isRTL={rtl} onBack={onBack} backDisabled={saving} />
      <SheetScrollView
        style={p.grow}
        contentContainerStyle={s.content}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        pointerEvents={saving ? "none" : "auto"}
      >
        <View style={[s.product, row]}>
          {pictureOf(product, { size: 40 })}
          <View style={p.grow}>
            <Text style={[p.title, dir]}>{product.name}</Text>
            <Text style={[p.small, dir]}>{`${c.original}: ${product.unit}`}</Text>
          </View>
        </View>

        <View style={s.ladder}>
          {more && !!names[0] && (
            <Add
              label={say(locale, "bigger", { unit: names[0] })}
              onPress={() => add(undefined, names[0])}
            />
          )}
          {ladder.steps.map((step, i) => {
            const [big, small] = [ladder.units[i], ladder.units[i + 1]];
            // Every unit is named and removed in one place: the largest one in the first
            // line, any other where it is counted. The original unit stays as it is.
            const top = i === 0 && big.id !== ladder.original;
            const mine = [...(top ? [big] : []), ...(small.id !== ladder.original ? [small] : [])];
            const named = mine.find((unit) => unit.id === naming);
            const fixed = stepHeld(ladder, held, i);
            const loose = !!big.within || !!small.within;
            const name = (unit: LadderUnit) => (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={c.unitName}
                accessibilityValue={{ text: unit.name }}
                accessibilityState={{ expanded: naming === unit.id }}
                onPress={() => setNaming(naming === unit.id ? null : unit.id)}
                style={({ pressed }) => [
                  s.unit,
                  p.grow,
                  row,
                  large && s.ownLine,
                  pressed && p.pressed,
                ]}
              >
                <Text numberOfLines={1} style={[s.unitText, p.grow, dir]}>
                  {unit.name || c.unitName}
                </Text>
                <Ionicons name="chevron-down" size={16} color={colors.textSubtle} />
              </Pressable>
            );
            const remove = (unit: LadderUnit) => {
              const at = ladder.units.indexOf(unit);
              // Without the smallest one, all that was counted in it would be wrong.
              if (at === last && held.size) return null;
              const saved = held.has(unit.id)
                ? product.sizes?.find((size) => size.id === unit.id)
                : undefined;
              return (
                <IconButton
                  name="close"
                  label={say(locale, "removeUnit", { unit: unit.name || c.unitName })}
                  color={colors.textSubtle}
                  onPress={() => onChange(removeUnit(ladder, at, saved))}
                />
              );
            };
            const one = (
              <Text style={[s.one, dir]}>
                {countDigits(1)}
                {!top && <Text style={s.oneUnit}>{" " + (big.name || "…")}</Text>}
              </Text>
            );
            const count = (
              <>
                <Text style={s.equals}>=</Text>
                {fixed && !loose ? (
                  <Text style={s.fixedCount}>{countDigits(step)}</Text>
                ) : (
                  <CalculatorTextInput
                    value={step}
                    onChangeText={(value) => onChange(writeStep(ladder, held, i, value))}
                    accessibilityLabel={`${c.howMany} ${small.name}`}
                    calculatorPrecision={0}
                    keyboardType="number-pad"
                    maxLength={7}
                    placeholder="0"
                    placeholderTextColor={colors.textMuted}
                    selectTextOnFocus
                    style={[LTR_INPUT, s.count, middle(step, 60, fontScale)]}
                  />
                )}
              </>
            );
            return (
              <View key={small.id} style={s.step}>
                {/* Two names and their buttons don't fit beside each other. */}
                {mine.length > 1 && (
                  <View style={[s.equation, row]}>
                    {one}
                    {name(big)}
                    {remove(big)}
                  </View>
                )}
                <View style={[s.equation, row, large && s.wraps]}>
                  {mine.length < 2 && one}
                  {mine.length < 2 && top && name(big)}
                  {count}
                  {small.id === ladder.original ? (
                    <Text style={[s.oneUnit, !top && p.grow, dir]}>{small.name}</Text>
                  ) : (
                    name(small)
                  )}
                  {mine.length > 0 && remove(mine[mine.length - 1])}
                </View>
                {named && (
                  <View style={[s.names, row]}>
                    {free.map((choice) => (
                      <Pressable
                        key={choice}
                        accessibilityRole="button"
                        onPress={() => {
                          rename(named.id, choice);
                          setNaming(null);
                        }}
                        style={({ pressed }) => [s.name, pressed && p.pressed]}
                      >
                        <Text style={p.body}>{choice}</Text>
                      </Pressable>
                    ))}
                    <TextInput
                      value={named.name}
                      onChangeText={(value) => rename(named.id, value)}
                      accessibilityLabel={c.unitName}
                      placeholder={c.unitName}
                      placeholderTextColor={colors.textMuted}
                      maxLength={20}
                      style={[s.ownName, dir]}
                    />
                  </View>
                )}
                {/* What was counted already holds one new unit at a time. */}
                {more && !!names[i] && !!names[i + 1] && !(fixed && loose) && (
                  <Add
                    label={say(locale, "between", { big: names[i], small: names[i + 1] })}
                    onPress={() => add(names[i], names[i + 1], i)}
                  />
                )}
              </View>
            );
          })}
          {more && !held.size && !!names[last] && (
            <Add
              label={say(locale, "smaller", { unit: names[last] })}
              onPress={() => add(names[last], undefined)}
            />
          )}
          {ladder.steps.some((_, i) => stepHeld(ladder, held, i)) && (
            <Text style={[p.small, dir, s.counted]}>{c.counted}</Text>
          )}
        </View>

        {uneven ? (
          <View style={[s.result, s.question]} accessibilityLiveRegion="polite">
            <Text style={[p.attention, dir]}>
              {say(locale, "uneven", {
                count: countOf(locale, product.unit, uneven),
                small: names[last],
              })}
            </Text>
          </View>
        ) : sizes && sizes.length > 1 ? (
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
                <View key={unit.id} style={[s.price, row, mispriced.has(unit.id) && s.wraps]}>
                  <Text style={[p.body, p.grow, dir]}>{unit.name}</Text>
                  {unit.id === ladder.original ? (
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
                  {mispriced.has(unit.id) && (
                    <Text accessibilityLiveRegion="polite" style={[p.attention, s.wrongPrice, dir]}>
                      {inventoryCopy[locale].invalidPrice}
                    </Text>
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
              <Text style={[asked >= 0 && !twice && wrong < 0 ? s.sentence : p.body, dir]}>
                {twice
                  ? c.sameName
                  : wrong >= 0
                    ? say(locale, "misfit", {
                        sentence: `${countOf(locale, names[wrong - 1], 1000)} = ${countOf(
                          locale,
                          names[wrong + 1],
                          Number(ladder.units[wrong].within!.count) * 1000,
                        )}`,
                      })
                    : asked >= 0
                      ? howManyText(locale, names[asked], names[asked + 1])
                      : names.includes("")
                        ? c.nameIt
                        : c.unfinished}
              </Text>
            </View>
          )
        )}
      </SheetScrollView>
      <EntrySaveBar
        action={{
          label: c.save,
          loading: saving,
          disabled: !complete || !changed,
          onPress: () => sizes && onSave(sizes),
        }}
      >
        {!!problem && (
          <Text accessibilityLiveRegion="polite" style={[p.attention, dir]}>
            {problem}
          </Text>
        )}
        {fixes && (
          <View style={[s.fixed, row]}>
            <Ionicons name="lock-closed-outline" size={16} color={colors.needsYouText} />
            <Text style={[p.attention, p.grow, dir]}>
              {say(locale, "fixedAfter", {
                sentence: sizeSentence(locale, [sizes[0], original]),
              })}
            </Text>
          </View>
        )}
      </EntrySaveBar>
    </>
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
  fixedCount: { ...typography.numRow, color: colors.textEmphasis, paddingHorizontal: space.xs },
  counted: { paddingHorizontal: space.sm, paddingTop: space.xs },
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
  wrongPrice: { flexBasis: "100%" },
  workedOut: { marginTop: space.xs },
  fixed: { alignItems: "flex-start", gap: space.sm },
});
