import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect } from "expo-router";
import { useCallback, useMemo, useRef, useState } from "react";
import { Keyboard, Pressable, StyleSheet, Text, View } from "react-native";
import { captureCurrentSession } from "../lib/auth";
import { billBookCopy } from "../lib/bill-book-copy";
import { colors } from "../lib/colors";
import { customerPickerMatches } from "../lib/customer-picker-search";
import { customerReference } from "../lib/customer-reference";
import {
  getActiveVaultIdSyncMaybe,
  getSessionAccountIdSync,
  isLimitedVault,
  onAccountIdentityChanged,
  onLimitedAccessChanged,
} from "../lib/db-tx";
import { bidiIsolate, ltrIsolate, rowDir, textDir, useIsRTL } from "../lib/direction";
import { formatAmount } from "../lib/format";
import { getLocale, t } from "../lib/i18n";
import { useLedgerRefresh } from "../lib/ledger-events";
import { space, TOUCH_MIN, typography } from "../lib/tokens";
import { transferCopy } from "../lib/transfer-copy";
import { readTransferAccounts, TransferError, type TransferAccount } from "../lib/transfers";
import { Button } from "./Button";
import { FormField } from "./FormField";
import { SheetFlatList } from "./PageSheet";
import { ProtectedModal } from "./ProtectedModal";
import { ScreenHeader } from "./SettingsScreen";
import { useSheetMotionPreference } from "./SheetBackdrop";
import { SheetSurface } from "./SheetSurface";
import { LoadingIndicator } from "./LoadingIndicator";

type Props = {
  vault: string;
  personId: string;
  currency: string;
  selectedId?: string;
  onPick: (account: TransferAccount) => void;
  onClose: () => void;
  onExchange?: () => void;
};

type Result = { accounts: TransferAccount[]; version: number } | { error: string };

export function TallyPartyPicker({
  vault,
  personId,
  currency,
  selectedId,
  onPick,
  onClose,
  onExchange,
}: Props) {
  const rtl = useIsRTL(),
    dir = textDir(rtl),
    row = rowDir(rtl);
  const reduced = useSheetMotionPreference();
  const locale = getLocale(),
    copy = transferCopy[locale];
  const [account] = useState(getSessionAccountIdSync);
  const [search, setSearch] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const focused = useRef(false);
  const version = useRef(0);
  const current = useCallback(
    () =>
      account === getSessionAccountIdSync() &&
      vault === getActiveVaultIdSyncMaybe() &&
      !isLimitedVault(vault),
    [account, vault],
  );

  const load = useCallback(async () => {
    if (!focused.current) return;
    const run = ++version.current;
    try {
      if (!current()) throw new TransferError("access");
      const session = await captureCurrentSession();
      if (run !== version.current) return;
      if (!current() || session.accountId !== account) throw new TransferError("changed");
      const { accounts, canCreate } = await readTransferAccounts(session, vault);
      if (run !== version.current) return;
      if (!current() || !canCreate) throw new TransferError("access");
      // The customer underneath this picker must still be private too.
      if (!accounts.some((a) => a.id === personId)) throw new TransferError("shared");
      setResult({ accounts: accounts.filter((a) => a.id !== personId), version: run });
    } catch (error) {
      if (run !== version.current) return;
      setResult({
        error:
          error instanceof TransferError && error.code !== "storage"
            ? copy[error.code]
            : copy.failed,
      });
    }
  }, [account, current, vault, personId, copy]);

  useLedgerRefresh(vault, load);
  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      void load();
      const identity = onAccountIdentityChanged(load);
      const access = onLimitedAccessChanged(load);
      return () => {
        focused.current = false;
        version.current++;
        identity();
        access();
      };
    }, [load]),
  );

  const list = result && "accounts" in result && current() ? result : null;
  const matches = useMemo(
    () => (list ? customerPickerMatches(search, list.accounts) : []),
    [list, search],
  );

  const close = () => {
    version.current++;
    Keyboard.dismiss();
    onClose();
  };
  return (
    <ProtectedModal
      sheet="dismissible"
      visible
      animationType={reduced ? "none" : "slide"}
      onRequestClose={close}
    >
      <SheetSurface fullScreen style={s.page}>
        <ScreenHeader title={billBookCopy[locale].chooseAccount} isRTL={rtl} onBack={close} />
        {!result ? (
          <LoadingIndicator style={s.content} color={colors.textDefault} />
        ) : !list ? (
          <View style={s.header}>
            <Text style={[s.hint, dir]} accessibilityLiveRegion="polite">
              {"error" in result ? result.error : copy.access}
            </Text>
            <Button label={t("common.retry")} onPress={load} />
          </View>
        ) : (
          <>
            <View style={s.header}>
              {!!list.accounts.length && (
                <FormField
                  accessibilityLabel={copy.search}
                  placeholder={copy.search}
                  value={search}
                  maxLength={150}
                  autoCorrect={false}
                  returnKeyType="search"
                  onChangeText={setSearch}
                />
              )}
              <Text style={[s.hint, dir]}>{copy.privateOnly}</Text>
              {onExchange && list.accounts.length > 0 && (
                <Button
                  label={copy.exchange}
                  variant="secondary"
                  icon="swap-horizontal-outline"
                  onPress={() => {
                    if (!focused.current || !current() || list.version !== version.current) return;
                    version.current++;
                    Keyboard.dismiss();
                    onExchange();
                  }}
                />
              )}
            </View>
            <SheetFlatList<TransferAccount>
              style={s.list}
              data={matches}
              keyExtractor={(item) => item.id}
              keyboardDismissMode="on-drag"
              keyboardShouldPersistTaps="handled"
              automaticallyAdjustKeyboardInsets
              ListEmptyComponent={
                <Text style={[s.hint, dir]}>
                  {list.accounts.length ? copy.noMatches : copy.noAccounts}
                </Text>
              }
              renderItem={({ item }) => {
                const selected = item.id === selectedId;
                const value = item.balances[currency] ?? 0;
                const reference = customerReference(item);
                const balance = value
                  ? (value > 0 ? copy.theyOwe : copy.weOwe) +
                    " " +
                    ltrIsolate(formatAmount(Math.abs(value)) + " " + currency)
                  : copy.settled;
                return (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={[bidiIsolate(item.name), reference, balance].join(" · ")}
                    accessibilityState={{ selected }}
                    style={({ pressed }) => [s.item, row, pressed && s.pressed]}
                    onPress={() => {
                      if (!current() || version.current !== list.version) return;
                      version.current++;
                      Keyboard.dismiss();
                      onPick(item);
                    }}
                  >
                    <View style={s.content}>
                      <Text style={[s.name, dir]}>{bidiIsolate(item.name)}</Text>
                      <Text style={[s.hint, dir]}>{reference}</Text>
                      <Text
                        style={[
                          s.hint,
                          dir,
                          value !== 0 && { color: value > 0 ? colors.collectText : colors.payText },
                        ]}
                      >
                        {balance}
                      </Text>
                    </View>
                    {selected && <Ionicons name="checkmark" size={20} color={colors.textDefault} />}
                  </Pressable>
                );
              }}
            />
          </>
        )}
      </SheetSurface>
    </ProtectedModal>
  );
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bgDefault },
  header: { padding: space.lg, paddingBottom: space.sm, gap: space.sm },
  list: { flex: 1, paddingHorizontal: space.lg },
  item: {
    alignItems: "center",
    minHeight: TOUCH_MIN,
    paddingVertical: space.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderDefault,
    gap: space.md,
  },
  content: { flex: 1, gap: space.xs },
  name: { ...typography.labelBold, color: colors.textEmphasis },
  hint: { ...typography.bodySm, color: colors.textSubtle },
  pressed: { backgroundColor: colors.bgMuted },
});
