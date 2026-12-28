// Choosing one customer: a search field and rows with name, number and balance.
// It has no window of its own, so a sheet and a page that is already open can both
// show it. The keyboard opens only when the search is tapped.
import { Ionicons } from "@expo/vector-icons";
import { memo, useMemo, useState, type ComponentType, type ReactNode } from "react";
import { FlatList, Platform, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import type { FlatListProps } from "react-native";
import { colors } from "../lib/colors";
import { customerPickerMatches } from "../lib/customer-picker-search";
import { customerDetails } from "../lib/customer-reference";
import { bidiIsolate, rowDir, textDir, useIsRTL } from "../lib/direction";
import { amountText, editText } from "../lib/edit-text";
import { getLocale, t } from "../lib/i18n";
import { icon, radius, space, TOUCH_MIN, typography } from "../lib/tokens";
import { transferCopy } from "../lib/transfer-copy";

export type ListedCustomer = {
  id: string;
  name: string;
  phone?: string | null;
  customer_number?: string | null;
  /** Hundredths, positive when they owe me. null: not known on this phone. */
  balance: number | null;
  currency: string;
  /** Shares an account with me, so it can be read here but not chosen. */
  shared?: boolean;
};

export function CustomerList<T extends ListedCustomer>({
  customers,
  selectedId,
  placeholder,
  onPick,
  header,
  empty,
  gutter = space.xl,
  List = FlatList,
}: {
  customers: readonly T[];
  selectedId?: string;
  placeholder: string;
  onPick: (customer: T) => void;
  /** Between the search field and the rows. */
  header?: ReactNode;
  /** What stands there when nobody matches. `query` is what was typed. */
  empty: (query: string) => ReactNode;
  gutter?: number;
  /** A sheet has its own list, which knows about pulling the sheet down. */
  List?: ComponentType<FlatListProps<T>>;
}) {
  const isRTL = useIsRTL();
  const [query, setQuery] = useState("");
  const matches = useMemo(() => customerPickerMatches(query, customers as T[]), [query, customers]);
  return (
    <>
      <View style={[styles.head, { paddingHorizontal: gutter }]}>
        {customers.length > 0 ? (
          <View style={[styles.search, rowDir(isRTL)]}>
            <Ionicons name="search-outline" size={18} color={colors.textMuted} />
            <TextInput
              testID="customer-search"
              accessibilityLabel={placeholder}
              placeholder={placeholder}
              placeholderTextColor={colors.textMuted}
              value={query}
              onChangeText={setQuery}
              maxLength={150}
              autoCorrect={false}
              returnKeyType="search"
              style={[styles.input, textDir(isRTL)]}
            />
            {query ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("search.clearQuery")}
                onPress={() => setQuery("")}
                hitSlop={10}
                style={styles.clear}
              >
                <Ionicons name="close" size={16} color={colors.textSubtle} />
              </Pressable>
            ) : null}
          </View>
        ) : null}
        {header}
      </View>
      <List
        testID="customer-list"
        style={styles.list}
        contentContainerStyle={{ paddingHorizontal: gutter, paddingBottom: space.xl }}
        data={matches}
        keyExtractor={(item) => item.id}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets={Platform.OS === "ios"}
        initialNumToRender={12}
        ListEmptyComponent={<View style={styles.empty}>{empty(query.trim())}</View>}
        renderItem={({ item }) => (
          <CustomerListRow
            customer={item}
            selected={item.id === selectedId}
            onPick={onPick as (customer: ListedCustomer) => void}
          />
        )}
      />
    </>
  );
}

/** "They owe me 1,200 AFN", or that nothing is open. */
export function customerBalance({ balance, currency }: ListedCustomer): string {
  if (balance === null) return "…";
  const copy = transferCopy[getLocale()];
  if (balance === 0) return copy.settled;
  return `${balance > 0 ? copy.theyOwe : copy.weOwe} ${amountText(Math.abs(balance), currency)}`;
}

export const CustomerListRow = memo(function CustomerListRow({
  customer,
  selected,
  onPick,
}: {
  customer: ListedCustomer;
  selected: boolean;
  onPick: (customer: ListedCustomer) => void;
}) {
  const isRTL = useIsRTL();
  const dir = textDir(isRTL);
  const { name, shared, balance } = customer;
  const reference = customerDetails(customer);
  const words = shared ? editText("pickShared") : customerBalance(customer);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[bidiIsolate(name), reference, words].join(" · ")}
      accessibilityState={{ selected, disabled: !!shared }}
      disabled={shared}
      onPress={() => onPick(customer)}
      style={({ pressed }) => [styles.row, rowDir(isRTL), pressed && styles.pressed]}
    >
      <View style={styles.words}>
        <Text style={[styles.name, dir, shared && styles.off]}>{bidiIsolate(name)}</Text>
        {shared ? (
          <Text style={[styles.hint, dir]}>{words}</Text>
        ) : (
          <Text style={[styles.hint, dir]}>
            {reference}
            {" · "}
            <Text
              style={
                balance ? { color: balance > 0 ? colors.collectText : colors.payText } : undefined
              }
            >
              {words}
            </Text>
          </Text>
        )}
      </View>
      {shared ? (
        <Ionicons name="people-outline" size={icon.trailing + 2} color={colors.textMuted} />
      ) : selected ? (
        <Ionicons name="checkmark" size={20} color={colors.textEmphasis} />
      ) : null}
    </Pressable>
  );
});

const styles = StyleSheet.create({
  head: { paddingTop: space.lg, paddingBottom: space.sm, gap: space.sm },
  search: {
    minHeight: TOUCH_MIN,
    alignItems: "center",
    gap: space.sm,
    paddingHorizontal: 14,
    borderWidth: 1,
    borderColor: colors.borderDefault,
    borderRadius: radius.md,
  },
  input: {
    ...typography.label,
    flex: 1,
    minWidth: 0,
    minHeight: TOUCH_MIN - 2,
    paddingVertical: 8,
    color: colors.textEmphasis,
  },
  clear: { minWidth: 24, minHeight: 24, alignItems: "center", justifyContent: "center" },
  list: { flex: 1 },
  empty: { paddingVertical: space.md, gap: space.md },
  row: {
    minHeight: 60,
    alignItems: "center",
    gap: space.md,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderDefault,
  },
  pressed: { backgroundColor: colors.bgMuted },
  words: { flex: 1, minWidth: 0 },
  name: { ...typography.labelBold, color: colors.textEmphasis },
  off: { color: colors.textMuted },
  hint: { ...typography.hint, color: colors.textSubtle },
});
