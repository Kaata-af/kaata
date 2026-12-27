// The parts around the cash book's page and forms, for every test that opens them.
import { billBookCopy } from "../bill-book-copy";
import { cashCopy } from "../cash-copy";
import { colors } from "../colors";
import { transactionCopy } from "../transaction-copy";
import { bookParts } from "./book-fixture";
import { compileUI, jsx, uiHooks } from "./ui-fixture";

export function cashFixture(locale: keyof typeof cashCopy) {
  const hooks = uiHooks();
  const runtime = {
    react: hooks.react,
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
    ...bookParts(locale),
    "@expo/vector-icons": { Ionicons: "Icon" },
    "react-native": {
      AccessibilityInfo: { announceForAccessibility() {} },
      ActivityIndicator: "ActivityIndicator",
      AppState: { addEventListener: () => ({ remove() {} }) },
      FlatList: "FlatList",
      Keyboard: { dismiss() {} },
      KeyboardAvoidingView: "Avoid",
      Platform: { OS: "android", select: (styles: { android?: object }) => styles.android },
      Pressable: "Pressable",
      ScrollView: "Scroll",
      Text: "Text",
      TextInput: "TextInput",
      View: "View",
      StyleSheet: { create: (s: unknown) => s },
    },
    "../lib/bill-book-copy": { billBookCopy },
    "../lib/cash-copy": { cashCopy },
    "../lib/cash-count": require("../cash-count"),
    "../lib/transaction-view": require("../transaction-view"),
    "../lib/transaction-copy": { transactionCopy },
    "../lib/money": require("../money"),
    "../lib/colors": { colors },
    "../lib/currency": {
      getCurrencyLabel: (code: string) => code,
      amountLabelWithCurrency: (label: string, currency: string) => `${label} (${currency})`,
      hasCurrencyChoice: (currency: string, codes: string[]) =>
        codes.some((code) => code !== currency),
      getCurrentCurrencyCode: () => "USD",
    },
    "../lib/direction": {
      useIsRTL: () => locale !== "en",
      textDir: () => ({}),
      rowDir: (rtl: boolean) => ({ flexDirection: rtl ? "row-reverse" : "row" }),
      trackingSafe: (rtl: boolean) => (rtl ? { letterSpacing: 0 } : null),
      ltrIsolate: String,
      bidiIsolate: String,
    },
    "../lib/format": { formatDate: String, formatTime: String },
    "../lib/i18n": { getLocale: () => locale, t: String },
    "../lib/refused-deletion": compileUI("../refused-deletion", {
      "./i18n": { getLocale: () => locale },
    }),
    "../lib/fonts": {
      fonts: { sansSemi: "Semi" },
      sansLineHeight: (_: number, height: number) => height,
    },
    "../lib/tokens": compileUI("../tokens", {
      "./fonts": { fonts: {}, monoLineHeight: Number, sansLineHeight: Number },
    }),
    "./Button": { Button: "Button" },
    "./FormField": { FormField: "Input", LTR_INPUT: {} },
    "./ProtectedModal": { ProtectedModal: "Modal" },
    "./PageSheet": {
      SheetKeyboardAvoidingView: "Avoid",
      SheetScrollView: "ScrollView",
      SheetFlatList: "FlatList",
    },
    "./SettingsScreen": { ScreenHeader: "Header" },
    "./SheetSurface": { SheetSurface: "Surface" },
    "./SheetBackdrop": { useSheetMotionPreference: () => true },
  };
  return { hooks, runtime };
}
