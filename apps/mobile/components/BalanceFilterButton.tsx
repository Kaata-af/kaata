import { Ionicons } from "@expo/vector-icons";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Animated, { type useAnimatedStyle } from "react-native-reanimated";
import { colors, goldBalance } from "../lib/colors";
import { fonts, monoLineHeight, sansLineHeight } from "../lib/fonts";

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

type Props = {
  ids: { button: string; content: string; label: string; amount?: string };
  incoming: boolean;
  gold?: boolean;
  selected: boolean;
  compact: boolean;
  compactLabelLines?: 1 | 2;
  disabled: boolean;
  isRTL: boolean;
  largeText: boolean;
  widthStyle: ReturnType<typeof useAnimatedStyle<{ width: number }>>;
  targetWidth: number;
  label: string;
  amount: string;
  accessibilityLabel: string;
  accessibilityHint?: string;
  onPress: () => void;
};

/** Shared by Home's customer totals and the customer's transaction totals. */
export function BalanceFilterButton({
  ids,
  incoming,
  gold,
  selected,
  compact,
  compactLabelLines = 2,
  disabled,
  isRTL,
  largeText,
  widthStyle,
  targetWidth,
  label,
  amount,
  accessibilityLabel,
  accessibilityHint,
  onPress,
}: Props) {
  // Fit text to its final width once. Only the clipping button resizes during
  // a filter animation, so long amounts never pulse between font sizes.
  const contentWidth = Math.max(0, targetWidth - (compact ? 12 : 24) - (incoming ? 0 : 1));
  const palette = gold ? goldBalance[incoming ? "collect" : "pay"] : undefined;
  const tone = palette?.fg ?? (incoming ? colors.entryActionReceivedText : colors.payStrong);
  const foreground = gold ? colors.textInverted : selected ? tone : undefined;
  return (
    <AnimatedPressable
      testID={ids.button}
      accessible
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[
        styles.flowButton,
        !incoming && styles.flowButtonGave,
        compact && styles.compactFlowButton,
        selected && {
          backgroundColor: palette?.bg ?? (incoming ? colors.entryActionReceived : colors.payBg),
        },
        disabled && styles.disabledFlowButton,
        widthStyle,
        largeText && !incoming && styles.largeFlowButtonGave,
        gold && !incoming && styles.goldDivider,
      ]}
    >
      {gold && selected ? (
        <View style={[styles.goldSelection, { backgroundColor: tone }]} pointerEvents="none" />
      ) : null}
      <View
        testID={ids.content}
        style={[
          styles.flowContent,
          { width: contentWidth, alignSelf: incoming ? "flex-start" : "flex-end" },
        ]}
      >
        <View style={[styles.flowHeading, compact && styles.compactFlowHeading]}>
          <Ionicons
            accessible={false}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            name={incoming ? "arrow-down-outline" : "arrow-up-outline"}
            size={compact ? 18 : 12}
            color={tone}
          />
          <Text
            testID={ids.label}
            accessible={false}
            numberOfLines={largeText ? undefined : compact ? compactLabelLines : 1}
            adjustsFontSizeToFit={!largeText}
            maxFontSizeMultiplier={largeText ? 0 : 1.3}
            style={[
              styles.footerLabel,
              compact ? styles.compactFlowLabel : styles.flowButtonLabel,
              { writingDirection: isRTL ? "rtl" : "ltr" },
              foreground && { color: foreground },
            ]}
          >
            {label}
          </Text>
        </View>
        {!compact ? (
          <Text
            testID={ids.amount}
            accessible={false}
            style={[styles.footerAmount, foreground && { color: foreground }]}
            numberOfLines={largeText ? undefined : 1}
            adjustsFontSizeToFit={!largeText}
            minimumFontScale={largeText ? undefined : 0.1}
            maxFontSizeMultiplier={largeText ? 0 : 1.3}
          >
            {amount}
          </Text>
        ) : null}
      </View>
    </AnimatedPressable>
  );
}

const styles = StyleSheet.create({
  largeFlowButtonGave: {
    borderLeftWidth: 0,
    borderTopWidth: 1,
    borderTopColor: colors.borderDefault,
  },
  flowButton: {
    flexShrink: 0,
    minWidth: 0,
    minHeight: 66,
    paddingHorizontal: 12,
    paddingVertical: 10,
    justifyContent: "center",
    overflow: "hidden",
  },
  flowContent: { flexShrink: 0, gap: 4 },
  flowButtonGave: { borderLeftWidth: 1, borderLeftColor: colors.borderDefault },
  goldDivider: { borderLeftColor: colors.goldBorder, borderTopColor: colors.goldBorder },
  goldSelection: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    height: 2,
  },
  flowHeading: { flexDirection: "row", direction: "ltr", alignItems: "center", gap: 5 },
  flowButtonLabel: { flex: 1, minWidth: 0 },
  compactFlowButton: { paddingHorizontal: 6, alignItems: "center" },
  compactFlowHeading: { flexDirection: "column", gap: 4, maxWidth: "100%" },
  compactFlowLabel: { width: "100%", textAlign: "center", color: colors.textDefault },
  disabledFlowButton: { opacity: 0.55 },
  footerLabel: {
    fontFamily: fonts.sansRegular,
    fontSize: 12,
    lineHeight: sansLineHeight(12, 18),
    color: colors.textSubtle,
    textAlign: "left",
  },
  footerAmount: {
    width: "100%",
    minWidth: 0,
    fontFamily: fonts.monoMedium,
    fontVariant: ["tabular-nums"],
    fontSize: 15,
    lineHeight: monoLineHeight(15, 20),
    color: colors.textEmphasis,
    writingDirection: "ltr",
    textAlign: "left",
  },
});
