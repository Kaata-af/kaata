import { Ionicons } from "@expo/vector-icons";
import { useMemo, useState } from "react";
import { Keyboard, Pressable, StyleSheet, Text, View } from "react-native";
import type { BillCustomer } from "../lib/bill-book";
import { billBookCopy } from "../lib/bill-book-copy";
import { colors } from "../lib/colors";
import { toAsciiDigits } from "../lib/digits";
import { bidiIsolate, ltrIsolate, rowDir, textDir, useIsRTL } from "../lib/direction";
import { getLocale, t } from "../lib/i18n";
import { inventoryCopy } from "../lib/inventory-copy";
import { formatQuantity, type Product } from "../lib/inventory-model";
import { productSearch } from "../lib/inventory-view";
import { PHONE_SEARCH_MIN_DIGITS, searchContacts, searchPeople } from "../lib/search";
import { space, TOUCH_MIN, typography } from "../lib/tokens";
import { formatTransactionAmount as money } from "../lib/transaction-view";
import { FormField } from "./FormField";
import { ProductBarcodeScanner } from "./ProductBarcodeScanner";
import { SheetFlatList } from "./PageSheet";
import { ProtectedModal } from "./ProtectedModal";
import { ScreenHeader } from "./SettingsScreen";
import { useSheetMotionPreference } from "./SheetBackdrop";
import { SheetSurface } from "./SheetSurface";

type Picker = { close: () => void } & (
  | {
      mode: "customer";
      customers: BillCustomer[];
      balanceCurrency?: string;
      due: boolean;
      select: (person: BillCustomer) => void;
    }
  | { mode: "product"; products: Product[]; select: (product: Product) => void }
);

export function customerReference(person: BillCustomer) {
  return ltrIsolate(person.phone || "#" + person.id.slice(-8).toUpperCase());
}

export function BillPicker(props: Picker) {
  const [search, setSearch] = useState("");
  const rtl = useIsRTL(),
    row = rowDir(rtl),
    dir = textDir(rtl);
  const locale = getLocale(),
    c = billBookCopy[locale],
    stock = inventoryCopy[locale];
  const reduced = useSheetMotionPreference();
  const account = props.mode === "customer";
  const options = account ? props.customers : props.products;
  const filtered = useMemo(() => {
    if (props.mode === "product") return productSearch(props.products, search);
    const digits = toAsciiDigits(search).replace(/\D/g, "");
    return digits.length >= PHONE_SEARCH_MIN_DIGITS
      ? searchContacts("", "", search, props.customers)
      : searchPeople(search, props.customers);
  }, [options, search]);
  const hint = account ? c.accountSearch : stock.search;
  const close = () => {
    Keyboard.dismiss();
    props.close();
  };
  return (
    <ProtectedModal
      sheet="dismissible"
      visible
      animationType={reduced ? "none" : "slide"}
      onRequestClose={close}
    >
      <SheetSurface fullScreen style={s.page}>
        <ScreenHeader title={account ? c.chooseAccount : c.addStock} isRTL={rtl} onBack={close} />
        <View style={s.search}>
          <FormField
            accessibilityLabel={hint}
            placeholder={hint}
            autoCorrect={false}
            value={search}
            onChangeText={setSearch}
            accessory={account ? undefined : <ProductBarcodeScanner onScan={setSearch} />}
            maxLength={150}
            returnKeyType="search"
          />
          {account && props.due && <Text style={[s.hint, dir]}>{c.choosePrivate}</Text>}
          {!account && <Text style={[s.hint, dir]}>{c.stockHint}</Text>}
        </View>
        <SheetFlatList<BillCustomer | Product>
          data={filtered}
          keyExtractor={(item) => item.id}
          style={s.list}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          automaticallyAdjustKeyboardInsets
          ListEmptyComponent={
            <Text style={[s.hint, dir]}>
              {account ? (options.length ? c.noMatches : c.noCustomers) : stock.noResults}
            </Text>
          }
          renderItem={({ item }) => {
            const disabled =
              "shared" in item && item.shared && props.mode === "customer" && props.due;
            const balance =
              "shared" in item && props.mode === "customer" && !disabled
                ? item.balances.find((b) => b.currency === props.balanceCurrency)
                : undefined;
            return (
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ disabled }}
                disabled={disabled}
                onPress={() => {
                  Keyboard.dismiss();
                  if ("shared" in item && props.mode === "customer" && !disabled)
                    props.select(item);
                  if ("kind" in item && props.mode === "product") props.select(item);
                }}
                style={({ pressed }) => [s.item, row, pressed && s.pressed]}
              >
                <View style={s.content}>
                  <Text style={[s.title, dir]}>{bidiIsolate(item.name)}</Text>
                  {"shared" in item ? (
                    <Text style={[s.hint, dir]}>
                      {customerReference(item)}
                      {item.shared ? " · " + c.shared : ""}
                    </Text>
                  ) : (
                    <Text style={[s.hint, dir]}>
                      {[
                        item.sku && bidiIsolate(item.sku),
                        ltrIsolate(formatQuantity(item.on_hand_milli)) +
                          " " +
                          bidiIsolate(item.unit),
                        item.price_minor
                          ? ltrIsolate(money(item.price_minor) + " " + item.currency)
                          : "",
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </Text>
                  )}
                  {balance && (
                    <Text
                      style={[
                        s.hint,
                        dir,
                        { color: balance.minor > 0 ? colors.collectText : colors.payText },
                      ]}
                    >
                      {t(balance.minor > 0 ? "home.tab.collect" : "home.tab.pay") +
                        " · " +
                        ltrIsolate(money(Math.abs(balance.minor)) + " " + balance.currency)}
                    </Text>
                  )}
                  {disabled && <Text style={[s.hint, dir]}>{c.sharedHint}</Text>}
                </View>
                <Ionicons
                  name={
                    disabled
                      ? "lock-closed-outline"
                      : account
                        ? rtl
                          ? "chevron-back"
                          : "chevron-forward"
                        : "add-circle-outline"
                  }
                  size={21}
                  color={colors.textDefault}
                />
              </Pressable>
            );
          }}
        />
      </SheetSurface>
    </ProtectedModal>
  );
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bgDefault },
  search: { padding: space.lg, paddingBottom: space.sm },
  list: { flex: 1, paddingHorizontal: space.lg },
  item: {
    minHeight: TOUCH_MIN,
    paddingVertical: space.md,
    alignItems: "center",
    gap: space.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderDefault,
  },
  content: { flex: 1, gap: space.xs },
  title: { ...typography.labelBold, color: colors.textEmphasis },
  hint: { ...typography.bodySm, color: colors.textSubtle },
  pressed: { backgroundColor: colors.bgMuted },
});
