import { Ionicons } from "@expo/vector-icons";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import type { LayoutChangeEvent, StyleProp, ViewStyle } from "react-native";
import { colors } from "../lib/colors";
import { trackingSafe } from "../lib/direction";
import { fonts, sansLineHeight } from "../lib/fonts";
import { radius } from "../lib/tokens";

export const ENTRY_ACTION_HEIGHT = 54;
const ARROW_WELL_SIZE = 26;

type Action = { label: string; onPress: () => void; testID?: string };

export function EntryActionPair({
  incoming,
  outgoing,
  rtl,
  style,
  onLayout,
}: {
  incoming: Action;
  outgoing: Action;
  rtl: boolean;
  style?: StyleProp<ViewStyle>;
  onLayout?: (event: LayoutChangeEvent) => void;
}) {
  // Keep money in on the physical left and money out on the right in every locale.
  return (
    <View collapsable={false} style={[s.row, style]} onLayout={onLayout}>
      {(
        [
          ["in", incoming],
          ["out", outgoing],
        ] as const
      ).map(([direction, action]) => {
        const isIncoming = direction === "in";
        const ink = isIncoming ? colors.entryActionReceivedText : colors.payStrong;
        return (
          <View key={direction} style={s.wrap}>
            <Pressable
              accessibilityRole="button"
              onPress={action.onPress}
              testID={action.testID}
              style={({ pressed }) => [
                s.button,
                isIncoming ? s.incoming : s.outgoing,
                pressed && s.pressed,
              ]}
            >
              <View style={[s.arrowWell, isIncoming ? s.incomingWell : s.outgoingWell]}>
                <Ionicons
                  name={isIncoming ? "arrow-down-outline" : "arrow-up-outline"}
                  size={16}
                  color={ink}
                />
              </View>
              <Text style={[s.label, { color: ink }, trackingSafe(rtl)]}>{action.label}</Text>
            </Pressable>
          </View>
        );
      })}
    </View>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: "row", gap: 10 },
  wrap: { flex: 1, minWidth: 0 },
  button: {
    minHeight: ENTRY_ACTION_HEIGHT,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 13,
    borderRadius: radius.md,
    ...Platform.select({
      ios: {
        shadowColor: "#000",
        shadowOpacity: 0.1,
        shadowRadius: 8,
        shadowOffset: { width: 0, height: 3 },
      },
      android: { elevation: 2 },
    }),
  },
  incoming: { backgroundColor: colors.entryActionReceived },
  outgoing: { backgroundColor: colors.payBg },
  pressed: { opacity: 0.9, transform: [{ scale: 0.985 }] },
  arrowWell: {
    width: ARROW_WELL_SIZE,
    height: ARROW_WELL_SIZE,
    borderRadius: ARROW_WELL_SIZE / 2,
    alignItems: "center",
    justifyContent: "center",
  },
  incomingWell: { backgroundColor: colors.entryActionReceivedCoin },
  outgoingWell: { backgroundColor: colors.payCoin },
  label: {
    flexShrink: 1,
    textAlign: "center",
    lineHeight: sansLineHeight(15, 20),
    fontSize: 15,
    fontFamily: fonts.sansSemi,
    letterSpacing: 0.2,
  },
});
