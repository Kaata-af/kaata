import { colors, goldBalance } from "../colors";
import { compileUI, jsx } from "./ui-fixture";

const lineHeight = (_size: number, height: number) => height;

export const balanceFilterButton = compileUI("../../components/BalanceFilterButton", {
  "react/jsx-runtime": { jsx, jsxs: jsx },
  "react-native": {
    Pressable: "Pressable",
    Text: "Text",
    View: "View",
    StyleSheet: { create: (styles: unknown) => styles },
  },
  "react-native-reanimated": {
    __esModule: true,
    default: { createAnimatedComponent: () => "Animated.Pressable" },
  },
  "@expo/vector-icons": { Ionicons: "Icon" },
  "../lib/colors": { colors, goldBalance },
  "../lib/fonts": {
    fonts: { sansRegular: "sans", monoMedium: "mono" },
    sansLineHeight: lineHeight,
    monoLineHeight: lineHeight,
  },
});
