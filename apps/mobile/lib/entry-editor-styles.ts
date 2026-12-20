import type { TextStyle, ViewStyle } from "react-native";
import { colors } from "./colors";
import { fonts, sansLineHeight } from "./fonts";
import { radius } from "./tokens";

export const entryEditorStyles = {
  body: { width: "100%", maxWidth: 640, alignSelf: "center", padding: 16, gap: 16 },
  saveBar: {
    width: "100%",
    maxWidth: 640,
    alignSelf: "center",
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 10,
    borderTopWidth: 1,
    borderColor: colors.borderSubtle,
    gap: 8,
  },
  amount: {
    minHeight: 64,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 28,
    fontFamily: fonts.monoBold,
    color: colors.textEmphasis,
    backgroundColor: colors.bgDefault,
    textAlign: "left",
    textAlignVertical: "center",
    writingDirection: "ltr",
  },
  note: {
    borderWidth: 1,
    borderColor: colors.borderDefault,
    borderRadius: radius.md,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 16,
    lineHeight: sansLineHeight(16, 23),
    textAlignVertical: "top",
    overflow: "hidden",
    fontFamily: fonts.sansRegular,
    color: colors.textEmphasis,
    backgroundColor: colors.bgDefault,
  },
} satisfies { body: ViewStyle; saveBar: ViewStyle; amount: TextStyle; note: TextStyle };
