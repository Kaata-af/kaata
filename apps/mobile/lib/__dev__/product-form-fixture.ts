// The real add and edit form of a product, with names in place of what is drawn.
import type { ProductForm as Form } from "../../components/inventory/ProductForm";
import type { LocaleCode } from "../i18n";
import { compileUI, jsx, type uiHooks } from "./ui-fixture";

/** `more` replaces a boundary, by the name the form imports it under. */
export function productFormIn(
  react: ReturnType<typeof uiHooks>["react"],
  locale: LocaleCode,
  more: Record<string, unknown> = {},
  currencies: (vault: string) => string[] = () => ["AFN"],
) {
  const native = {
    Keyboard: { dismiss() {} },
    Platform: { OS: "android" },
    Pressable: "Pressable",
    StyleSheet: { create: (styles: unknown) => styles },
    Text: "Text",
    View: "View",
    useWindowDimensions: () => ({ fontScale: 1, width: 360 }),
  };
  const i18n = { getLocale: () => locale, t: (key: string) => key };
  const drawn = { "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" } };
  const dismissal = compileUI("../../components/useDraftDismissal", {
    ...drawn,
    react,
    "react-native": native,
    "../lib/i18n": i18n,
    "../lib/transaction-copy": require("../transaction-copy"),
    "./ConfirmDialog": { ConfirmDialog: "Confirm" },
  });
  return compileUI("../../components/inventory/ProductForm", {
    ...drawn,
    react,
    "react-native": native,
    "@expo/vector-icons": { Ionicons: "Icon" },
    "../../lib/colors": require("../colors"),
    "../../lib/currency": {
      getCurrentCurrencyCode: () => "AFN",
      getEnabledCurrencies: async (vault: string) => currencies(vault),
      hasCurrencyChoice: (value: string, all: string[]) => all.some((code) => code !== value),
      amountLabelWithCurrency: (label: string, code: string) => `${label} (${code})`,
    },
    "../../lib/edit-text": { editText: (key: string) => key },
    "../../lib/i18n": i18n,
    "../../lib/inventory-copy": require("../inventory-copy"),
    "../../lib/inventory-model": require("../inventory-model"),
    "../../lib/inventory-units": require("../inventory-units"),
    "../../lib/inventory-view": require("../inventory-view"),
    "../../lib/product-barcode": require("../product-barcode"),
    "../../lib/stock-text": require("../stock-text"),
    "../../lib/tokens": { space: {}, radius: {}, typography: { labelBold: {}, numRow: {} } },
    "../../lib/transaction-copy": require("../transaction-copy"),
    "../ConfirmDialog": { ConfirmDialog: "Confirm" },
    "../CurrencySelector": { CurrencySelector: "Currency" },
    "../FormField": { FormField: "Field", LTR_INPUT: {} },
    "../InventoryControls": {
      priceInput: (minor: number) => (minor ? String(minor / 100) : ""),
    },
    "../PageSheet": { SheetScrollView: "Scroll", SheetKeyboardAvoidingView: "Keyboard" },
    "../ProductBarcodeScanner": { ProductBarcodeScanner: "Scanner" },
    "../ProductPhoto": { useProductPhotoEditor: () => ({ busy: false }) },
    "../ProtectedModal": { ProtectedModal: "Modal" },
    "../SettingsScreen": { ScreenHeader: "Header" },
    "../SheetBackdrop": { useSheetMotionPreference: () => true },
    "../SheetSurface": { SheetSurface: "Surface" },
    "../useDraftDismissal": dismissal,
    "./parts": {
      Chip: "Chip",
      Heading: "Heading",
      p: { page: { flex: 1 } },
      useLocaleText: () => ({
        c: require("../stock-copy").stockCopy[locale],
        rtl: locale !== "en",
        row: {},
        dir: {},
        locale,
      }),
    },
    ...more,
    // A test gives only what the form asks for, not the whole stock of a kaata.
  }).ProductForm as (props: Record<string, any>) => ReturnType<typeof Form>;
}
