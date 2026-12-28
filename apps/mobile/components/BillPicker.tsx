import { Ionicons } from "@expo/vector-icons";
import { useEffect, useMemo, useRef, useState } from "react";
import { Keyboard, Pressable, StyleSheet, Text, View } from "react-native";
import { nameInLine } from "../lib/bidi";
import type { BillCustomer } from "../lib/bill-book";
import { billBookCopy } from "../lib/bill-book-copy";
import { colors } from "../lib/colors";
import { getCurrencyLabel } from "../lib/currency";
import { customerPickerMatches } from "../lib/customer-picker-search";
import { customerReference } from "../lib/customer-reference";
import { getActiveVaultIdSyncMaybe, getSessionAccountIdSync, isLimitedVault } from "../lib/db-tx";
import { bidiIsolate, ltrIsolate, rowDir, textDir, useIsRTL } from "../lib/direction";
import { getLocale, t } from "../lib/i18n";
import { inventoryCopy } from "../lib/inventory-copy";
import type { Product } from "../lib/inventory-model";
import { productSearch } from "../lib/inventory-view";
import { balanceText, say } from "../lib/stock-text";
import { space, TOUCH_MIN, typography } from "../lib/tokens";
import { formatTransactionAmount as money } from "../lib/transaction-view";
import { BillAddCustomer, useBillCustomerAccess } from "./BillAddCustomer";
import { FormField } from "./FormField";
import { ProductForm } from "./inventory/ProductForm";
import type { Inventory } from "./InventoryControls";
import { ProductThumbnail } from "./ProductPhoto";
import { ProductBarcodeScanner } from "./ProductBarcodeScanner";
import { SheetFlatList } from "./PageSheet";
import { ProtectedModal } from "./ProtectedModal";
import { ScreenHeader } from "./SettingsScreen";
import { useSheetMotionPreference } from "./SheetBackdrop";
import { SheetSurface } from "./SheetSurface";

type Picker = { close: () => void; vault: string } & (
  | {
      mode: "customer";
      customers: BillCustomer[];
      initialCustomerName?: string;
      balanceCurrency?: string;
      due: boolean;
      select: (person: BillCustomer) => void;
    }
  | {
      mode: "product";
      products: Product[];
      inventory: Inventory;
      currency: string;
      select: (product: Product) => void;
    }
);

export function BillPicker(props: Picker) {
  const [search, setSearch] = useState(() =>
    props.mode === "customer" ? (props.initialCustomerName?.trim() ?? "") : "",
  );
  const [session] = useState(getSessionAccountIdSync);
  const latest = useRef(props);
  latest.current = props;
  const [scanned, setScanned] = useState(false);
  const [creating, setCreating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [createdProductId, setCreatedProductId] = useState<string>();
  const rtl = useIsRTL(),
    row = rowDir(rtl),
    dir = textDir(rtl);
  const locale = getLocale(),
    c = billBookCopy[locale],
    stock = inventoryCopy[locale];
  const reduced = useSheetMotionPreference();
  const account = props.mode === "customer";
  const canAddPerson = useBillCustomerAccess(account ? props.vault : null);
  const canCreate = account
    ? canAddPerson
    : props.inventory.canManage &&
      props.inventory.vaultId === props.vault &&
      props.inventory.isCurrent();
  // saveProduct triggers a fresh local inventory snapshot. Select the exact
  // committed record, including when two different products share a name.
  useEffect(() => {
    if (props.mode !== "product" || !createdProductId || !canCreate) return;
    const product = props.products.find((item) => item.id === createdProductId);
    if (product) {
      setCreatedProductId(undefined);
      props.select(product);
    }
  }, [createdProductId, canCreate, props]);
  const options = account ? props.customers : props.products;
  const filtered = useMemo(() => {
    if (props.mode === "product") return productSearch(props.products, search);
    return customerPickerMatches(search, props.customers);
  }, [options, search, account]);
  const selectCustomer = (person: BillCustomer) => {
    const current = latest.current;
    if (
      current.mode !== "customer" ||
      current.vault !== props.vault ||
      current.vault !== getActiveVaultIdSyncMaybe() ||
      isLimitedVault(current.vault) ||
      session !== getSessionAccountIdSync()
    )
      return;
    const fresh = current.customers.find((row) => row.id === person.id);
    if (!fresh || fresh.phone !== person.phone || (current.due && fresh.shared)) return;
    current.select(fresh);
  };
  const hint = account ? c.accountSearch : stock.search;
  const close = () => {
    if (saving) return;
    Keyboard.dismiss();
    if (account && creating) return setCreating(false);
    props.close();
  };
  if (account && creating)
    return (
      <ProtectedModal
        sheet={saving ? "locked" : "guarded"}
        visible
        animationType={reduced ? "none" : "slide"}
        onRequestClose={close}
      >
        <SheetSurface fullScreen style={s.page}>
          <ScreenHeader
            title={t("home.newCustomer")}
            isRTL={rtl}
            onBack={close}
            backDisabled={saving}
          />
          <BillAddCustomer
            vault={props.vault}
            query={search.trim()}
            customers={props.customers}
            due={props.due}
            allowed={canAddPerson}
            setSaving={setSaving}
            select={selectCustomer}
          />
        </SheetSurface>
      </ProtectedModal>
    );
  const matchesFirst = account && !!search.trim() && filtered.length > 0;
  const createAction = createdProductId ? (
    <Text style={[s.hint, dir]}>{t("common.loading")}</Text>
  ) : canCreate ? (
    <Pressable
      testID="bill-picker-create"
      accessibilityRole="button"
      style={({ pressed }) => [s.item, row, pressed && s.pressed]}
      onPress={() => {
        Keyboard.dismiss();
        setCreatedProductId(undefined);
        setCreating(true);
      }}
    >
      <Ionicons
        name={account ? "person-add-outline" : "add-circle-outline"}
        size={22}
        color={colors.textEmphasis}
      />
      <Text style={[s.title, dir]}>{account ? t("home.newCustomer") : stock.create}</Text>
    </Pressable>
  ) : undefined;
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
            onChangeText={(value) => {
              setScanned(false);
              setSearch(value);
            }}
            accessory={
              account ? undefined : (
                <ProductBarcodeScanner
                  onScan={(code) => {
                    setScanned(true);
                    setSearch(code);
                  }}
                />
              )
            }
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
          ListHeaderComponent={matchesFirst ? undefined : createAction}
          ListFooterComponent={matchesFirst ? createAction : undefined}
          ListEmptyComponent={
            <Text style={[s.hint, dir]}>
              {account
                ? options.length
                  ? t("customers.noResults")
                  : canCreate
                    ? t("home.empty.title")
                    : c.noCustomers
                : stock.noResults}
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
                  setCreatedProductId(undefined);
                  if ("shared" in item && props.mode === "customer" && !disabled)
                    selectCustomer(item);
                  if ("kind" in item && props.mode === "product") props.select(item);
                }}
                style={({ pressed }) => [s.item, row, pressed && s.pressed]}
              >
                {"kind" in item && props.mode === "product" && (
                  <ProductThumbnail inventory={props.inventory} id={item.id} />
                )}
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
                        item.sku && nameInLine(item.sku, rtl),
                        balanceText(locale, item, item.on_hand_milli),
                        item.price_minor
                          ? ltrIsolate(
                              money(item.price_minor) + " " + getCurrencyLabel(item.currency),
                            ) + (item.sizes ? " " + say(locale, "per", { unit: item.unit }) : "")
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
        {!account && creating && canCreate && (
          <ProductForm
            inventory={props.inventory}
            currency={props.currency}
            initialName={scanned ? undefined : search.trim()}
            initialSku={scanned ? search.trim() : undefined}
            close={(_, id) => {
              setCreating(false);
              if (id && props.inventory.isCurrent()) setCreatedProductId(id);
            }}
          />
        )}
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
