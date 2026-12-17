import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useMemo, useState, type ComponentProps } from "react";
import {
  BackHandler,
  FlatList,
  Keyboard,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { initialOf } from "../lib/attribution";
import { colors } from "../lib/colors";
import { splitSearchQuery } from "../lib/contacts-merge";
import { bidiIsolate, ltrIsolate, rowDir, textDir, useIsRTL } from "../lib/direction";
import { getLocale, t } from "../lib/i18n";
import { inventoryHomeCopy } from "../lib/inventory-copy";
import { proCopy } from "../lib/pro-copy";
import { searchCustomerMatches } from "../lib/search";
import { gutter, icon, radius, ROW_MIN, space, TOUCH_MIN, typography } from "../lib/tokens";
import type { EntryType, PersonWithBalance } from "../lib/types";
import { Button } from "./Button";
import { InitialAvatar } from "./InitialAvatar";

const labels = {
  en: {
    title: "Add",
    customer: "New customer",
    choose: "Choose a customer",
    more: "More",
  },
  fa: {
    title: "افزودن",
    customer: "مشتری جدید",
    choose: "مشتری را انتخاب کنید",
    more: "بیشتر",
  },
  ps: {
    title: "زیاتول",
    customer: "نوی پېرودونکی",
    choose: "پېرودونکی وټاکئ",
    more: "نور",
  },
};

// Home owns permission checks and navigation. An absent callback keeps that
// action out of both the layout and the accessibility tree.
export type AddPageProps = {
  bottomClearance?: number;
  vaultName: string;
  people: readonly PersonWithBalance[];
  gold: { ready: boolean; active: boolean };
  onNewVault: () => void;
  onNewCustomer?: () => void;
  onEntry?: (personId: string, type: EntryType) => void;
  onInventory?: () => void;
  onGroups?: () => void;
};

type Tool = {
  id: string;
  icon: ComponentProps<typeof Ionicons>["name"];
  label: string;
  onPress: () => void;
  locked?: boolean;
  busy?: boolean;
};

export function AddPage(props: AddPageProps) {
  const { bottomClearance = 0 } = props;
  const rtl = useIsRTL();
  const locale = getLocale();
  const copy = labels[locale];
  const { width, fontScale } = useWindowDimensions();
  const compact = width / fontScale < 300;
  const [entry, setEntry] = useState<EntryType | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const { onEntry, onNewCustomer, onInventory, onGroups, onNewVault, gold } = props;
  const customers = useMemo(
    () => props.people.filter((person) => person.archived_at == null),
    [props.people],
  );
  const canPick = !!onEntry && customers.length > 0;
  useEffect(() => {
    if (!canPick) setEntry(null);
  }, [canPick]);

  const dismiss = useCallback(() => {
    Keyboard.dismiss();
    setEntry(null);
  }, []);
  if (entry && onEntry && canPick) {
    return (
      <CustomerPicker
        bottomClearance={bottomClearance}
        people={customers}
        type={entry}
        onBack={dismiss}
        onSelect={(id) => {
          dismiss();
          onEntry(id, entry);
        }}
      />
    );
  }

  const tools: Tool[] = [];
  if (onInventory)
    tools.push({
      id: "inventory",
      icon: "cube-outline",
      label: inventoryHomeCopy[locale].title,
      onPress: onInventory,
      locked: gold.ready && !gold.active,
      busy: !gold.ready,
    });
  if (onGroups)
    tools.push({
      id: "groups",
      icon: "people-outline",
      label: t("groups.manage"),
      onPress: onGroups,
    });
  if (onNewCustomer)
    tools.push({
      id: "vault",
      icon: "book-outline",
      label: t("menu.allKaatas.add"),
      onPress: onNewVault,
    });

  return (
    <ScrollView
      style={s.page}
      contentContainerStyle={[s.content, { paddingBottom: space.xxxl + bottomClearance }]}
      scrollIndicatorInsets={{ bottom: bottomClearance }}
      showsVerticalScrollIndicator={false}
    >
      <View style={[s.heading, rowDir(rtl)]}>
        <Text accessibilityRole="header" style={[s.title, textDir(rtl)]}>
          {copy.title}
        </Text>
        {props.vaultName ? (
          <View style={[s.vault, rowDir(rtl)]}>
            <Ionicons name="book-outline" size={icon.trailing} color={colors.textSubtle} />
            <Text style={[s.vaultName, textDir(rtl)]} numberOfLines={1}>
              {bidiIsolate(props.vaultName)}
            </Text>
          </View>
        ) : null}
      </View>
      <Button
        fullWidth
        size="hero"
        label={onNewCustomer ? copy.customer : t("menu.allKaatas.add")}
        icon={onNewCustomer ? "person-add-outline" : "add"}
        onPress={onNewCustomer ?? onNewVault}
      />
      {canPick && (
        // Keep the physical positions from the customer ledger in every locale.
        <View style={[s.choices, compact && s.stacked]}>
          {(["payment", "debt"] as const).map((type) => {
            const received = type === "payment";
            const label = t(received ? "person.action.iReceived" : "person.action.iGave");
            return (
              <Pressable
                key={type}
                testID={`add-${type}`}
                accessibilityRole="button"
                accessibilityLabel={label}
                accessibilityHint={copy.choose}
                onPress={() => setEntry(type)}
                style={({ pressed }) => [s.choice, !compact && s.flex, pressed && s.pressed]}
              >
                <View
                  style={[s.arrow, { backgroundColor: received ? colors.collectBg : colors.payBg }]}
                >
                  <Ionicons
                    name={received ? "arrow-down-outline" : "arrow-up-outline"}
                    color={received ? colors.collectStrong : colors.payStrong}
                    size={icon.row}
                  />
                </View>
                <Text style={s.choiceLabel}>{label}</Text>
              </Pressable>
            );
          })}
        </View>
      )}
      {tools.length > 0 && (
        <View style={s.tools}>
          <Pressable
            testID="add-more"
            accessibilityRole="button"
            accessibilityState={{ expanded: moreOpen }}
            accessibilityLabel={copy.more}
            onPress={() => setMoreOpen((previous) => !previous)}
            style={({ pressed }) => [s.row, rowDir(rtl), pressed && s.pressed]}
          >
            <Ionicons name="ellipsis-horizontal" size={icon.row} color={colors.textDefault} />
            <Text style={[s.label, textDir(rtl)]}>{copy.more}</Text>
            <Ionicons
              name={moreOpen ? "chevron-up" : "chevron-down"}
              size={icon.trailing}
              color={colors.textMuted}
            />
          </Pressable>
          {moreOpen &&
            tools.map(({ id, icon: glyph, label, onPress, locked, busy }) => (
              <Pressable
                key={id}
                testID={`add-${id}`}
                accessibilityRole="button"
                accessibilityState={{ busy, disabled: busy }}
                accessibilityLabel={locked ? `${label}, ${proCopy().title}` : label}
                disabled={busy}
                onPress={onPress}
                style={({ pressed }) => [
                  s.row,
                  rowDir(rtl),
                  s.divider,
                  busy && s.busy,
                  pressed && s.pressed,
                ]}
              >
                <Ionicons name={glyph} size={icon.row} color={colors.textDefault} />
                <View
                  style={[
                    s.flex,
                    s.toolLabel,
                    compact ? { alignItems: rtl ? "flex-end" : "flex-start" } : rowDir(rtl),
                  ]}
                >
                  <Text style={[s.label, textDir(rtl)]}>{label}</Text>
                  {locked && (
                    <View style={[s.badge, rowDir(rtl)]}>
                      <Ionicons name="lock-closed-outline" size={14} color={colors.textSubtle} />
                      <Text style={s.badgeText}>{proCopy().title}</Text>
                    </View>
                  )}
                </View>
                <Ionicons
                  name={rtl ? "chevron-back" : "chevron-forward"}
                  size={icon.trailing}
                  color={colors.textMuted}
                />
              </Pressable>
            ))}
        </View>
      )}
    </ScrollView>
  );
}

// Search only the current Kaata's local snapshot. No network or address book
// permission is needed to add a tally while offline.
function CustomerPicker(props: {
  bottomClearance: number;
  people: PersonWithBalance[];
  type: EntryType;
  onBack: () => void;
  onSelect: (id: string) => void;
}) {
  const { people, type, onBack, onSelect } = props;
  const rtl = useIsRTL();
  const [query, setQuery] = useState("");
  const matches = useMemo(() => {
    if (!query.trim()) return people;
    const result = searchCustomerMatches(splitSearchQuery(query), people);
    return result.people
      .slice()
      .sort(
        (a, b) => (result.relevanceById.get(b.id) ?? 0) - (result.relevanceById.get(a.id) ?? 0),
      );
  }, [query, people]);
  useFocusEffect(
    useCallback(() => {
      const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
        onBack();
        return true;
      });
      return () => subscription.remove();
    }, [onBack]),
  );
  return (
    <View style={[s.page, s.picker]}>
      <View style={[s.pickerHeading, rowDir(rtl)]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("common.back")}
          onPress={onBack}
          style={({ pressed }) => [s.iconButton, pressed && s.pressed]}
        >
          <Ionicons
            name={rtl ? "chevron-forward" : "chevron-back"}
            size={icon.header}
            color={colors.textDefault}
          />
        </Pressable>
        <View style={s.flex}>
          <Text style={[s.subtitle, textDir(rtl)]}>
            {t(type === "payment" ? "person.action.iReceived" : "person.action.iGave")}
          </Text>
          <Text accessibilityRole="header" style={[s.pickerTitle, textDir(rtl)]}>
            {labels[getLocale()].choose}
          </Text>
        </View>
      </View>
      <View style={[s.search, rowDir(rtl)]}>
        <Ionicons name="search-outline" size={icon.row} color={colors.textMuted} />
        <TextInput
          accessibilityLabel={t("customers.search")}
          placeholder={t("customers.search")}
          placeholderTextColor={colors.textMuted}
          value={query}
          onChangeText={setQuery}
          autoCorrect={false}
          returnKeyType="search"
          style={[s.input, textDir(rtl)]}
        />
        {!!query && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("customers.search.clear")}
            onPress={() => setQuery("")}
            style={({ pressed }) => [s.iconButton, pressed && s.pressed]}
          >
            <Ionicons name="close-circle" size={icon.row} color={colors.textMuted} />
          </Pressable>
        )}
      </View>
      <FlatList
        data={matches}
        contentContainerStyle={{ paddingBottom: props.bottomClearance }}
        scrollIndicatorInsets={{ bottom: props.bottomClearance }}
        keyExtractor={(person) => person.id}
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        ListEmptyComponent={<Text style={s.empty}>{t("customers.noResults")}</Text>}
        renderItem={({ item }) => (
          <Pressable
            accessibilityRole="button"
            onPress={() => onSelect(item.id)}
            style={({ pressed }) => [s.customer, rowDir(rtl), pressed && s.pressed]}
          >
            <View
              accessible={false}
              importantForAccessibility="no-hide-descendants"
              accessibilityElementsHidden
            >
              <InitialAvatar label={initialOf(item.name)} size={36} />
            </View>
            <View style={s.flex}>
              <Text style={[s.label, textDir(rtl)]} numberOfLines={2}>
                {bidiIsolate(item.name)}
              </Text>
              {item.phone ? (
                <Text style={[s.subtitle, textDir(rtl)]}>{ltrIsolate(item.phone)}</Text>
              ) : null}
            </View>
            <Ionicons
              name={rtl ? "chevron-back" : "chevron-forward"}
              size={icon.trailing}
              color={colors.textMuted}
            />
          </Pressable>
        )}
      />
    </View>
  );
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bgDefault },
  flex: { flex: 1 },
  content: { paddingHorizontal: gutter.settings, paddingTop: space.lg },
  heading: {
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.md,
    marginBottom: space.xl,
  },
  title: { ...typography.display, color: colors.textEmphasis },
  vault: { flexShrink: 1, gap: space.sm, alignItems: "center" },
  vaultName: { ...typography.body, color: colors.textSubtle, flexShrink: 1 },
  choices: { flexDirection: "row", gap: space.md, marginTop: space.md },
  stacked: { flexDirection: "column" },
  choice: {
    minHeight: 102,
    alignItems: "center",
    justifyContent: "center",
    gap: space.sm,
    padding: space.md,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.borderDefault,
  },
  arrow: {
    height: 36,
    width: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
  },
  choiceLabel: { ...typography.labelBold, textAlign: "center", color: colors.textEmphasis },
  tools: {
    marginTop: space.md,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.borderDefault,
    overflow: "hidden",
  },
  row: {
    alignItems: "center",
    minHeight: ROW_MIN + space.sm,
    paddingVertical: space.md,
    paddingHorizontal: space.lg,
    gap: space.md,
  },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.borderDefault },
  label: { ...typography.label, flexShrink: 1, flexGrow: 1, color: colors.textEmphasis },
  toolLabel: { alignItems: "center", gap: space.xs },
  badge: {
    alignItems: "center",
    gap: space.xs,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    borderRadius: radius.pill,
    backgroundColor: colors.bgMuted,
  },
  badgeText: { ...typography.hint, color: colors.textSubtle },
  busy: { opacity: 0.6 },
  pressed: { backgroundColor: colors.bgSubtle },
  picker: { paddingHorizontal: gutter.ledger },
  pickerHeading: { gap: space.sm, alignItems: "center", paddingVertical: space.md },
  pickerTitle: { ...typography.heading, color: colors.textEmphasis },
  subtitle: { ...typography.bodySm, color: colors.textSubtle },
  iconButton: {
    height: TOUCH_MIN,
    width: TOUCH_MIN,
    borderRadius: TOUCH_MIN / 2,
    alignItems: "center",
    justifyContent: "center",
  },
  search: {
    borderRadius: radius.md,
    backgroundColor: colors.bgMuted,
    gap: space.sm,
    paddingHorizontal: space.md,
    alignItems: "center",
    marginBottom: space.sm,
  },
  input: {
    flex: 1,
    minHeight: TOUCH_MIN,
    ...typography.label,
    color: colors.textEmphasis,
    paddingVertical: space.sm,
  },
  customer: {
    minHeight: ROW_MIN,
    alignItems: "center",
    gap: space.md,
    paddingVertical: space.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderDefault,
  },
  empty: { ...typography.body, color: colors.textSubtle, textAlign: "center", padding: space.xxl },
});
