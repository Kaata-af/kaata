import { BlurTargetView, BlurView } from "expo-blur";
import { GlassView, isGlassEffectAPIAvailable, isLiquidGlassAvailable } from "expo-glass-effect";
import { memo, useRef } from "react";
import { Platform, StyleSheet, View, type ViewInstance } from "react-native";
import Svg, { Defs, RadialGradient, Rect, Stop } from "react-native-svg";
import { colors } from "../lib/colors";
import { useSheetTransparencyPreference } from "./SheetBackdrop";

const PAY_GLOW = "#F8DCE2";
const COLLECT_GLOW = "#BFE5CF";
const supportsLiquidGlass =
  Platform.OS === "ios" && isGlassEffectAPIAvailable() && isLiquidGlassAvailable();

/** The Home board opts into glass with its inner corner radius. Keep the
 * material below all text and hit targets, including during currency swipes. */
export const BalanceCardGlass = memo(function BalanceCardGlass(
  props: {
    reducedTransparency?: boolean;
    tone?: "collect" | "pay" | "neutral";
    glassRadius?: number;
  } = {},
) {
  const target = useRef<ViewInstance | null>(null);
  const android = Platform.OS === "android";
  const pay = props.tone === "pay";
  const neutral = props.tone === "neutral";
  // Soft rose light complements cherry pay controls and amounts. Customer
  // owed balances use it in both corners, without a green ray.
  const primary = pay ? PAY_GLOW : COLLECT_GLOW;
  const contextReducedTransparency = useSheetTransparencyPreference();
  const reducedTransparency = props.reducedTransparency ?? contextReducedTransparency;
  const decorated = !reducedTransparency && !neutral;
  const glass = decorated && props.glassRadius !== undefined;
  const liquid = glass && supportsLiquidGlass;
  const androidFrost = glass && android && Number(Platform.Version) >= 31;
  const blur = decorated && !liquid && Platform.OS === "ios";
  return (
    <View
      style={StyleSheet.absoluteFill}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {android || !decorated || liquid ? <View style={styles.whiteBase} /> : null}
      {liquid || (android && decorated && !androidFrost) ? (
        <Svg
          width="100%"
          height="100%"
          viewBox="0 0 440 180"
          preserveAspectRatio="none"
          // Customer cards are taller than the homepage board. Soften their
          // full-card tint to match iOS's fixed-size, more localized glows.
          opacity={props.tone ? 0.85 : 1}
          style={StyleSheet.absoluteFill}
        >
          <Defs>
            <RadialGradient id="balance-collect" cx="0%" cy="0%" rx="80%" ry="140%">
              <Stop offset="0" stopColor={primary} />
              <Stop offset="0.5" stopColor={primary} stopOpacity="0.35" />
              <Stop offset="1" stopColor={primary} stopOpacity="0" />
            </RadialGradient>
            <RadialGradient id="balance-pay" cx="100%" cy="100%" rx="75%" ry="140%">
              <Stop offset="0" stopColor={PAY_GLOW} />
              <Stop offset="0.5" stopColor={PAY_GLOW} stopOpacity="0.35" />
              <Stop offset="1" stopColor={PAY_GLOW} stopOpacity="0" />
            </RadialGradient>
          </Defs>
          <Rect width="440" height="180" fill="url(#balance-collect)" />
          <Rect width="440" height="180" fill="url(#balance-pay)" />
        </Svg>
      ) : null}
      {androidFrost ? (
        // Android 12+ blurs only these two lights in hardware, without a
        // live capture of the scrolling page for each currency.
        <View style={styles.frostedLights}>
          <View style={[styles.glow, styles.collectGlow, { backgroundColor: primary }]} />
          <View style={[styles.glow, styles.payGlow, styles.roseLight]} />
        </View>
      ) : null}
      {blur ? (
        <>
          {/* This sibling's ref attaches before BlurView mounts. The source
              contains decoration only, so the amounts are never blurred. */}
          <BlurTargetView ref={target} collapsable={false} style={styles.source}>
            <View style={[styles.glow, styles.collectGlow, pay && styles.owedGlow]} />
            <View style={[styles.glow, styles.payGlow, pay && styles.owedGlow]} />
          </BlurTargetView>
          <BlurView
            blurTarget={target}
            blurMethod="dimezisBlurViewSdk31Plus"
            intensity={55}
            blurReductionFactor={1}
            tint="light"
            style={StyleSheet.absoluteFill}
          />
        </>
      ) : null}
      {liquid ? (
        <GlassView
          pointerEvents="none"
          glassEffectStyle="regular"
          colorScheme="light"
          style={[styles.source, { borderRadius: props.glassRadius }]}
        />
      ) : (
        <View
          style={
            glass
              ? [
                  styles.rim,
                  { borderRadius: props.glassRadius },
                  androidFrost && styles.androidGlass,
                ]
              : [styles.highlight, android && styles.androidHighlight]
          }
        />
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  source: { ...StyleSheet.absoluteFill, overflow: "hidden" },
  whiteBase: { ...StyleSheet.absoluteFill, backgroundColor: "#FFFFFF" },
  frostedLights: { ...StyleSheet.absoluteFill, filter: [{ blur: 32 }] },
  roseLight: { bottom: -105, right: -60 },
  rim: {
    ...StyleSheet.absoluteFill,
    borderWidth: 1,
    borderColor: "#FFFFFFC9",
    borderTopColor: "#FFFFFF",
    backgroundColor: "#FFFFFF24",
  },
  androidGlass: {
    backgroundImage:
      "linear-gradient(125deg, #FFFFFF99 0%, #FFFFFF4D 32%, #FFFFFFAD 49%, #FFFFFF55 72%, #FFFFFF80 100%)",
    boxShadow: "inset 0 2px 7px rgba(255,255,255,0.7), inset 0 -2px 6px rgba(23,23,23,0.065)",
  },
  glow: { position: "absolute", width: 240, height: 200, borderRadius: 120 },
  collectGlow: { top: -90, left: -55, backgroundColor: colors.entryActionReceived },
  payGlow: { bottom: -140, right: -75, backgroundColor: PAY_GLOW },
  owedGlow: { backgroundColor: PAY_GLOW },
  androidHighlight: { backgroundColor: "#FFFFFF1F" },
  highlight: {
    ...StyleSheet.absoluteFill,
    backgroundColor: "#FFFFFF33",
    borderTopWidth: 1,
    borderTopColor: "#FFFFFFCC",
  },
});
