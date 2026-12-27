import { useState } from "react";
import { Keyboard, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { colors } from "../lib/colors";
import { usePrimary } from "../lib/primary-theme";
import { ltrIsolate, rowDir, textDir, useIsRTL } from "../lib/direction";
import { getLocale } from "../lib/i18n";
import {
  fineGrams,
  fineMetalWeight,
  metalCopy,
  metalFinenessChoices,
  metalUnitLabel,
} from "../lib/metal-weight";
import { radius, space, TOUCH_MIN, typography } from "../lib/tokens";
import { Button } from "./Button";
import { EntrySaveBar } from "./EntrySaveBar";
import { FormField, LTR_INPUT } from "./FormField";
import { MetalMark } from "./MetalMark";
import { SheetKeyboardAvoidingView, SheetScrollView } from "./PageSheet";
import { ProtectedModal } from "./ProtectedModal";
import { ScreenHeader } from "./SettingsScreen";
import { useSheetMotionPreference } from "./SheetBackdrop";
import { SheetSurface } from "./SheetSurface";

export function MetalWeight({
  code,
  amount,
  disabled,
  onOpen,
  onApply,
}: {
  code: string;
  amount: string;
  disabled: boolean;
  onOpen: () => boolean;
  onApply: (amount: string) => void;
}) {
  const primary = usePrimary();
  const [open, setOpen] = useState(false);
  const [grams, setGrams] = useState("");
  const [purity, setPurity] = useState("");
  const rtl = useIsRTL();
  const reduced = useSheetMotionPreference();
  const dir = textDir(rtl);
  const copy = metalCopy[getLocale()];
  const title = code === "AUM" ? copy.gold : copy.silver;
  const unit = metalUnitLabel(code, getLocale());
  const current = fineGrams(amount);
  const result = fineMetalWeight(grams, purity);
  const close = () => {
    Keyboard.dismiss();
    setOpen(false);
    setGrams("");
    setPurity("");
  };
  return (
    <View style={s.block}>
      <View style={[s.unit, rowDir(rtl)]}>
        <MetalMark code={code} size={20} />
        <Text style={[s.hint, s.words, dir]}>
          {title}
          {current ? ` · ${ltrIsolate(current + " g")}` : ""}
        </Text>
      </View>
      <Button
        label={copy.open}
        variant="secondary"
        disabled={disabled}
        onPress={() => {
          if (!disabled && onOpen()) setOpen(true);
        }}
      />
      {open && !disabled && (
        <ProtectedModal
          sheet="dismissible"
          visible
          animationType={reduced ? "none" : "slide"}
          onRequestClose={close}
        >
          <SheetSurface fullScreen style={s.page}>
            <ScreenHeader title={copy.open} onBack={close} isRTL={rtl} />
            <SheetKeyboardAvoidingView
              style={s.flex}
              behavior={Platform.OS === "ios" ? "padding" : "height"}
            >
              <SheetScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.body}>
                <View style={[s.unit, rowDir(rtl)]}>
                  <MetalMark code={code} size={28} />
                  <Text style={[s.heading, s.words, dir]}>{title}</Text>
                </View>
                <Text style={[s.hint, dir]}>{copy.hint}</Text>
                <FormField
                  label={copy.grams}
                  accessibilityLabel={copy.grams}
                  style={LTR_INPUT}
                  value={grams}
                  onChangeText={setGrams}
                  placeholder="0.000"
                  keyboardType="decimal-pad"
                  calculatorPrecision={3}
                />
                <FormField
                  label={copy.purity}
                  accessibilityLabel={copy.purity}
                  style={LTR_INPUT}
                  value={purity}
                  onChangeText={setPurity}
                  placeholder="1–1000"
                  keyboardType="number-pad"
                  calculatorPrecision={0}
                />
                <View style={[s.choices, rowDir(rtl)]}>
                  {metalFinenessChoices(code).map((value) => (
                    <Pressable
                      key={value}
                      accessibilityRole="button"
                      accessibilityState={{ selected: purity === value }}
                      onPress={() => setPurity(value)}
                      style={[s.choice, purity === value && primary.fill]}
                    >
                      <Text style={[s.choiceText, purity === value && s.chosenText]}>{value}</Text>
                    </Pressable>
                  ))}
                </View>
                {result ? (
                  <View style={s.preview} accessibilityLiveRegion="polite">
                    <Text style={s.result}>
                      {result.amount} {unit}
                    </Text>
                    <Text style={s.equivalent}>{result.grams} g</Text>
                    {result.rounded && <Text style={[s.hint, dir]}>{copy.rounded}</Text>}
                  </View>
                ) : grams && purity ? (
                  <Text style={[s.hint, dir]}>{copy.invalid}</Text>
                ) : null}
              </SheetScrollView>
              <EntrySaveBar>
                <Button
                  label={copy.apply}
                  disabled={!result}
                  fullWidth
                  onPress={() => {
                    if (result && !disabled) {
                      onApply(result.amount);
                      close();
                    }
                  }}
                />
                <Button label={copy.cancel} variant="secondary" fullWidth onPress={close} />
              </EntrySaveBar>
            </SheetKeyboardAvoidingView>
          </SheetSurface>
        </ProtectedModal>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  block: { gap: space.sm, marginBottom: space.lg },
  unit: { alignItems: "center", gap: space.sm },
  words: { flex: 1 },
  page: { flex: 1, backgroundColor: colors.bgDefault },
  body: { padding: space.xl, gap: space.md },
  heading: { ...typography.title, color: colors.textEmphasis },
  hint: { ...typography.bodySm, color: colors.textSubtle },
  choices: { gap: space.sm, flexWrap: "wrap" },
  choice: {
    minHeight: TOUCH_MIN,
    minWidth: TOUCH_MIN,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radius.sm,
    backgroundColor: colors.bgMuted,
    paddingHorizontal: space.md,
  },
  choiceText: { ...typography.label, color: colors.textDefault },
  chosenText: { color: colors.textInverted },
  preview: {
    padding: space.lg,
    gap: space.sm,
    borderRadius: radius.md,
    backgroundColor: colors.bgMuted,
  },
  result: { ...typography.numRow, color: colors.textEmphasis, writingDirection: "ltr" },
  equivalent: { ...typography.numMeta, color: colors.textSubtle, writingDirection: "ltr" },
});
