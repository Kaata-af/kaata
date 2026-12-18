import { Ionicons } from "@expo/vector-icons";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Keyboard,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import {
  getBillCustomers,
  type BillCustomer,
  type CustomerBillLanguage,
} from "../lib/bill-link-settings";
import { colors } from "../lib/colors";
import { usePrimary } from "../lib/primary-theme";
import { toAsciiDigits } from "../lib/digits";
import { bidiIsolate, rowDir, textDir, useIsRTL } from "../lib/direction";
import { t } from "../lib/i18n";
import { PHONE_SEARCH_MIN_DIGITS, searchContacts, searchPeople } from "../lib/search";
import { space, TOUCH_MIN, typography } from "../lib/tokens";
import { Button } from "./Button";
import { FormField } from "./FormField";
import { SheetKeyboardAvoidingView, SheetFlatList, SheetScrollView } from "./PageSheet";
import { ProtectedModal } from "./ProtectedModal";
import { NavRow, ScreenHeader } from "./SettingsScreen";
import { LoadingIndicator } from "./LoadingIndicator";

const choices = ["default", "fa", "ps", "en", "ask"] as const;

function label(value: CustomerBillLanguage) {
  if (value === "default") return t("vaultSettings.billCustomers.default");
  if (value === "ask") return t("settings.messageLang.option.ask");
  return t(`settings.language.option.${value}`);
}

// Keep the picker in the same protected window as the list. This preserves
// the search and scroll position when editing several customers in a row.
export function CustomerBillLanguages(props: {
  vaultId: string;
  defaultLabel: string;
  onSave: (customer: BillCustomer, value: CustomerBillLanguage) => Promise<void>;
  onDismiss: () => void;
}) {
  const primary = usePrimary();
  const rtl = useIsRTL();
  const [customers, setCustomers] = useState<BillCustomer[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<BillCustomer | null>(null);
  const [saving, setSaving] = useState<CustomerBillLanguage | null>(null);
  const [error, setError] = useState("");
  const busy = useRef(false);
  const live = useRef(false);

  useEffect(() => {
    let current = true;
    live.current = true;
    setFailed(false);
    setCustomers(null);
    void getBillCustomers(props.vaultId).then(
      (people) => {
        if (current) setCustomers(people);
      },
      () => {
        if (current) setFailed(true);
      },
    );
    return () => {
      current = false;
      live.current = false;
    };
  }, [props.vaultId, reload]);

  const results = useMemo(() => {
    if (!customers) return [];
    const text = toAsciiDigits(query.trim());
    return /^[+\d\s()-]+$/.test(text) && text.replace(/\D/g, "").length >= PHONE_SEARCH_MIN_DIGITS
      ? searchContacts("", "", text, customers)
      : searchPeople(text, customers);
  }, [customers, query]);

  function back() {
    if (busy.current) return;
    if (!selected) return props.onDismiss();
    setError("");
    setSelected(null);
  }

  async function choose(next: CustomerBillLanguage) {
    if (!selected || busy.current || !live.current) return;
    if (next === selected.language) return back();
    busy.current = true;
    setSaving(next);
    setError("");
    try {
      await props.onSave(selected, next);
      if (!live.current) return;
      setCustomers(
        (rows) =>
          rows?.map((row) => (row.id === selected.id ? { ...row, language: next } : row)) ?? null,
      );
      setSelected(null);
    } catch (err) {
      if (!live.current) return;
      if (
        err instanceof Error &&
        (err.message === "bill_customer_language_changed" ||
          err.message === "bill_customer_missing")
      ) {
        setSelected(null);
        setCustomers(null);
        setReload((count) => count + 1);
        setError(t("vaultSettings.billCustomers.changed"));
      } else {
        setError(t("vaultSettings.billLinks.saveFailed"));
      }
    } finally {
      busy.current = false;
      if (live.current) setSaving(null);
    }
  }

  return (
    <ProtectedModal
      sheet={saving !== null ? "locked" : selected ? "guarded" : "dismissible"}
      visible
      animationType="slide"
      onRequestClose={back}
    >
      <SafeAreaView style={styles.page}>
        <ScreenHeader
          title={t("vaultSettings.billCustomers.label")}
          onBack={back}
          backLabel={selected ? t("common.back") : t("common.done")}
          backDisabled={saving !== null}
          isRTL={rtl}
        />
        {error ? (
          <Text accessibilityRole="alert" style={[styles.info, styles.error, textDir(rtl)]}>
            {error}
          </Text>
        ) : null}
        <SheetKeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : "height"}
          style={[styles.page, selected && styles.hidden]}
        >
          {failed ? (
            <View style={styles.inset}>
              <Text style={[styles.text, textDir(rtl)]}>
                {t("vaultSettings.billCustomers.failed")}
              </Text>
              <Button label={t("common.retry")} onPress={() => setReload((count) => count + 1)} />
            </View>
          ) : !customers ? (
            <LoadingIndicator style={styles.info} accessibilityLabel={t("common.loading")} />
          ) : customers.length === 0 ? (
            <Text style={[styles.info, textDir(rtl)]}>{t("home.empty.title")}</Text>
          ) : (
            <>
              <View style={styles.inset}>
                <FormField
                  accessibilityLabel={t("customers.search")}
                  placeholder={t("customers.search")}
                  value={query}
                  onChangeText={setQuery}
                  autoCorrect={false}
                  returnKeyType="search"
                  clearButtonMode="while-editing"
                />
              </View>
              <SheetFlatList
                data={results}
                keyboardShouldPersistTaps="handled"
                keyboardDismissMode="on-drag"
                keyExtractor={(item) => item.id}
                ListEmptyComponent={
                  <Text style={[styles.info, textDir(rtl)]}>{t("customers.noResults")}</Text>
                }
                renderItem={({ item }) => (
                  <NavRow
                    isRTL={rtl}
                    icon={item.language === "default" ? "person-outline" : "language-outline"}
                    label={item.name}
                    hint={item.phone ? bidiIsolate(item.phone) : undefined}
                    trailing={label(item.language)}
                    accessibilityLabel={[item.name, item.phone, label(item.language)]
                      .filter(Boolean)
                      .join(", ")}
                    onPress={() => {
                      Keyboard.dismiss();
                      setError("");
                      setSelected(item);
                    }}
                  />
                )}
              />
            </>
          )}
        </SheetKeyboardAvoidingView>
        {selected ? (
          <SheetScrollView>
            <View style={styles.inset}>
              <Text style={[styles.name, textDir(rtl)]}>{selected.name}</Text>
              {selected.phone ? (
                <Text style={[styles.hint, textDir(rtl)]}>{bidiIsolate(selected.phone)}</Text>
              ) : null}
            </View>
            {choices.map((key) => {
              const checked = selected.language === key;
              return (
                <Pressable
                  key={key}
                  accessibilityRole="radio"
                  accessibilityState={{ checked, disabled: saving !== null, busy: key === saving }}
                  disabled={saving !== null}
                  onPress={() => void choose(key)}
                  style={({ pressed }) => [styles.row, rowDir(rtl), pressed && styles.pressed]}
                >
                  <View style={styles.choice}>
                    <Text style={[styles.text, textDir(rtl)]}>{label(key)}</Text>
                    {key === "default" ? (
                      <Text style={[styles.hint, textDir(rtl)]}>{props.defaultLabel}</Text>
                    ) : null}
                  </View>
                  {key === saving ? (
                    <LoadingIndicator size="small" />
                  ) : checked ? (
                    <Ionicons name="checkmark" size={22} color={primary.color} />
                  ) : null}
                </Pressable>
              );
            })}
          </SheetScrollView>
        ) : null}
      </SafeAreaView>
    </ProtectedModal>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bgDefault },
  hidden: { display: "none" },
  inset: { paddingHorizontal: space.xl, paddingVertical: space.lg, gap: space.sm },
  info: { padding: space.xl, ...typography.body, color: colors.textSubtle },
  error: { color: colors.danger },
  name: { ...typography.heading, color: colors.textEmphasis },
  text: { ...typography.label, color: colors.textDefault },
  hint: { ...typography.bodySm, color: colors.textSubtle },
  choice: { flex: 1, gap: space.xs },
  row: {
    minHeight: TOUCH_MIN,
    paddingHorizontal: space.xl,
    paddingVertical: space.lg,
    alignItems: "center",
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderDefault,
  },
  pressed: { backgroundColor: colors.bgMuted },
});
