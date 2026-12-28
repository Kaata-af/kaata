import { Ionicons } from "@expo/vector-icons";
import { useRef, useState } from "react";
import { FlatList, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import type { AllKaataScope, AllKaataSearchResult } from "../lib/all-kaata-search";
import { colors } from "../lib/colors";
import { usePrimary } from "../lib/primary-theme";
import { customerDetails, customerNumberLabel, customerReference } from "../lib/customer-reference";
import { rowDir, textDir, useIsRTL } from "../lib/direction";
import { getLocale, t } from "../lib/i18n";
import { space, typography, TOUCH_MIN } from "../lib/tokens";
import { useAllKaataSearch } from "../lib/use-all-kaata-search";
import { Button } from "./Button";
import { EmptyState } from "./EmptyState";
import { InitialAvatar } from "./InitialAvatar";
import { LoadingIndicator } from "./LoadingIndicator";
import { LoadingSkeleton } from "./LoadingSkeleton";
import { useToast } from "./Toast";

const labels = {
  en: {
    current: "This Kaata",
    all: "All Kaatas",
    prompt: "Enter a customer’s name or phone number.",
    hint: "Opening a customer switches to their Kaata.",
  },
  fa: {
    current: "این کاتا",
    all: "همهٔ کاتاها",
    prompt: "نام یا شمارهٔ مشتری را وارد کنید.",
    hint: "با باز کردن مشتری، کاتای او فعال می‌شود.",
  },
  ps: {
    current: "دا کاټه",
    all: "ټولې کاټې",
    prompt: "د پېرودونکي نوم یا د ټیلیفون شمېره ولیکئ.",
    hint: "د پېرودونکي په پرانیستلو سره د هغه کاټه فعالېږي.",
  },
};

export function SearchScope({
  all,
  disabled,
  onChange,
}: {
  all: boolean;
  disabled: boolean;
  onChange: (all: boolean) => void;
}) {
  const primary = usePrimary();
  const rtl = useIsRTL();
  const copy = labels[getLocale()];
  return (
    <View style={[s.switcher, rowDir(rtl)]} accessibilityRole="tablist">
      {[false, true].map((across) => {
        const selected = all === across;
        const title = across ? copy.all : copy.current;
        return (
          <Pressable
            key={String(across)}
            testID={across ? "search-all-kaatas" : "search-current-kaata"}
            style={[s.scope, selected && primary.fill]}
            disabled={disabled}
            onPress={() => {
              if (!selected) onChange(across);
            }}
            accessibilityRole="tab"
            accessibilityLabel={title}
            accessibilityState={{ selected, disabled }}
          >
            <Text numberOfLines={1} style={[s.choice, selected && s.bright]}>
              {title}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function AllKaataResults({
  accountId,
  activeVaultId,
  query,
  onOpen,
}: AllKaataScope & {
  query: string;
  onOpen: (item: AllKaataSearchResult) => Promise<void>;
}) {
  const rtl = useIsRTL(),
    row = rowDir(rtl),
    dir = textDir(rtl);
  const toast = useToast();
  const copy = labels[getLocale()];
  const { results, loading, failed, revalidate, refresh } = useAllKaataSearch({
    enabled: true,
    query,
    accountId,
    activeVaultId,
  });
  const [pending, setPending] = useState<string | null>(null);
  const opening = useRef(false);
  const open = async (item: AllKaataSearchResult) => {
    if (opening.current) return;
    opening.current = true;
    setPending(item.key);
    try {
      if (await revalidate(item)) await onOpen(item);
    } catch {
      toast.push(t("menu.allKaatas.switchFailed"), "error");
    } finally {
      opening.current = false;
      setPending(null);
    }
  };
  return (
    <FlatList
      key={query}
      testID="all-kaata-results"
      data={results}
      extraData={pending}
      keyExtractor={(item) => item.key}
      style={s.list}
      contentContainerStyle={s.content}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
      ListEmptyComponent={
        loading ? (
          <LoadingSkeleton variant="list" style={s.loading} />
        ) : failed ? (
          <EmptyState
            isRTL={rtl}
            title={t("common.refreshFailed")}
            action={<Button label={t("common.retry")} onPress={refresh} />}
          />
        ) : (
          <EmptyState
            isRTL={rtl}
            size="inline"
            title={query.trim() ? t("customers.noResults") : t("customers.search")}
            subtitle={query.trim() ? undefined : copy.prompt}
            icon="search-outline"
          />
        )
      }
      renderItem={({ item }) => {
        const whom = { ...item, id: item.personId };
        return (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={[item.name, item.vaultName, customerDetails(whom)].join(", ")}
            accessibilityHint={item.vaultId !== activeVaultId ? copy.hint : undefined}
            disabled={pending != null}
            onPress={() => void open(item)}
            style={({ pressed }) => [s.result, row, pressed && s.pressed]}
          >
            <InitialAvatar
              label={Array.from(item.name.trim())[0]?.toUpperCase() ?? "?"}
              size={38}
            />
            <View style={s.person}>
              <Text style={[s.name, dir]} numberOfLines={2}>
                {item.name}
              </Text>
              <View style={[s.meta, row]}>
                <Ionicons name="storefront-outline" size={14} color={colors.textSubtle} />
                <Text style={[s.subtitle, dir]} numberOfLines={2}>
                  {item.vaultName}
                </Text>
              </View>
            </View>
            <View style={s.reference}>
              {item.phone && item.customer_number ? (
                <Text numberOfLines={1} style={s.phone}>
                  {customerNumberLabel(item.customer_number)}
                </Text>
              ) : null}
              <Text numberOfLines={1} adjustsFontSizeToFit style={s.phone}>
                {customerReference(whom)}
              </Text>
            </View>
            {pending === item.key ? (
              <LoadingIndicator size={16} />
            ) : (
              <Ionicons
                name={rtl ? "chevron-back" : "chevron-forward"}
                size={16}
                color={colors.textSubtle}
              />
            )}
          </Pressable>
        );
      }}
    />
  );
}

const s = StyleSheet.create({
  switcher: {
    marginHorizontal: space.lg,
    marginBottom: space.sm,
    padding: 3,
    borderRadius: 14,
    backgroundColor: colors.bgMuted,
  },
  scope: {
    flex: 1,
    minWidth: 0,
    minHeight: TOUCH_MIN,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: space.sm,
  },
  choice: { ...typography.label, flexShrink: 1, color: colors.textDefault },
  bright: { color: colors.textInverted },
  list: { flex: 1 },
  loading: { marginHorizontal: -space.lg },
  content: { paddingHorizontal: space.lg, paddingBottom: space.xxl },
  result: {
    alignItems: "center",
    gap: space.sm,
    paddingVertical: space.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderSubtle,
  },
  pressed: { backgroundColor: colors.bgMuted },
  person: { flex: 1, minWidth: 0, gap: space.xs },
  name: { ...typography.labelBold, color: colors.textEmphasis },
  meta: { alignItems: "center", gap: space.xs },
  subtitle: { ...typography.bodySm, flexShrink: 1, color: colors.textSubtle },
  reference: { alignItems: "flex-end", maxWidth: "39%" },
  phone: { ...typography.numMeta, color: colors.textSubtle },
});
