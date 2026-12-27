import type { ScrollViewInstance, TextInputInstance } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { LoadingIndicator } from "../components/LoadingIndicator";
import { Button } from "../components/Button";
import { ScreenHeader } from "../components/SettingsScreen";
import { ToastHost } from "../components/Toast";
import { colors } from "../lib/colors";
import { groupErrorText } from "../lib/customer-group-words";
import { saveCustomerGroup } from "../lib/customer-groups";
import { getAccountIdSync, getActiveVaultIdSyncMaybe } from "../lib/db-tx";
import { rowDir, textDir, useIsRTL } from "../lib/direction";
import { editText } from "../lib/edit-text";
import { fonts } from "../lib/fonts";
import { t } from "../lib/i18n";
import { getReducedMotion } from "../lib/reduced-motion";
import { useCustomerGroups } from "../lib/use-customer-groups";
import { useActiveVaultWriteCaps } from "../lib/use-vault-role";
import { icon, radius } from "../lib/tokens";

// The groups of a kaata and a new one. A group's own page ends with Edit and
// Delete (app/group-members.tsx), so no row here needs a menu.
export default function GroupsScreen() {
  const router = useRouter(),
    isRTL = useIsRTL();
  const params = useLocalSearchParams<{ vaultId?: string }>();
  const [vaultId] = useState(() => params.vaultId ?? getActiveVaultIdSyncMaybe());
  const [viewAccount] = useState(() => getAccountIdSync());
  const { groups, loaded, failed, refresh } = useCustomerGroups(vaultId);
  const caps = useActiveVaultWriteCaps(vaultId);
  const inScope = viewAccount === getAccountIdSync() && vaultId === getActiveVaultIdSyncMaybe();
  const canManage = caps.resolved && caps.canManageGroups && inScope;
  const [adding, setAdding] = useState<string | null>(null);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState<string | null>(null);
  const writing = useRef(false);
  const mounted = useRef(true);
  const nameRef = useRef<TextInputInstance>(null);
  const scrollRef = useRef<ScrollViewInstance>(null);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  // The field sits under the list. As soon as it has its place it comes into view
  // and takes the keyboard, once for each time it is opened.
  const revealed = useRef(false);
  const reveal = () => {
    if (revealed.current) return;
    revealed.current = true;
    scrollRef.current?.scrollToEnd({ animated: !getReducedMotion() });
    nameRef.current?.focus();
  };
  const current = () =>
    mounted.current &&
    viewAccount === getAccountIdSync() &&
    vaultId === getActiveVaultIdSyncMaybe();
  async function save() {
    if (!vaultId || adding === null || !canManage || writing.current) return;
    writing.current = true;
    setBusy(true);
    setError(null);
    const account = getAccountIdSync();
    try {
      await saveCustomerGroup(vaultId, null, adding);
      if (!current() || getAccountIdSync() !== account) return;
      setAdding(null);
      await refresh();
    } catch (e) {
      if (current()) setError(groupErrorText(e));
    } finally {
      writing.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  return (
    <SafeAreaView edges={["top", "bottom"]} style={styles.page}>
      <ScreenHeader title={t("groups.manage")} onBack={() => router.back()} isRTL={isRTL} />
      {/* Android does not resize for the keyboard (edge-to-edge); iOS adjusts
          the ScrollView's insets itself, so the KAV is Android-only. */}
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior="height"
        enabled={Platform.OS === "android"}
      >
        <ScrollView
          ref={scrollRef}
          keyboardShouldPersistTaps="handled"
          automaticallyAdjustKeyboardInsets
          contentContainerStyle={styles.body}
        >
          <Text style={[styles.hint, textDir(isRTL)]}>{t("groups.help")}</Text>
          {failed ? (
            <Text style={[styles.error, textDir(isRTL)]}>{t("home.loadFailed")}</Text>
          ) : null}
          {!loaded ? (
            <LoadingIndicator color={colors.textDefault} />
          ) : inScope ? (
            groups.map((group) => (
              // Opens who is in the group, where several customers can be put in
              // or taken out at once, and its name and the group itself changed.
              <Pressable
                key={group.id}
                style={({ pressed }) => [
                  styles.groupRow,
                  rowDir(isRTL),
                  pressed && { opacity: 0.6 },
                ]}
                accessibilityRole="button"
                accessibilityHint={canManage ? t("groups.members.open") : undefined}
                disabled={busy}
                onPress={() =>
                  router.push({
                    pathname: "/group-members",
                    params: { vaultId: vaultId!, groupId: group.id },
                  })
                }
              >
                <View style={styles.groupWords}>
                  <Text style={[styles.name, textDir(isRTL)]}>{group.name}</Text>
                  <Text style={[styles.hint, textDir(isRTL)]}>
                    {t(group.member_count === 1 ? "groups.memberCountOne" : "groups.memberCount", {
                      count: group.member_count,
                    })}
                  </Text>
                </View>
                <Ionicons
                  name={isRTL ? "chevron-back" : "chevron-forward"}
                  size={icon.row}
                  color={colors.textSubtle}
                />
              </Pressable>
            ))
          ) : null}
          {inScope && loaded && !failed && groups.length === 0 ? (
            <Text style={[styles.hint, textDir(isRTL)]}>{t("groups.empty")}</Text>
          ) : null}
          {canManage && adding !== null ? (
            <View style={styles.editor} onLayout={reveal}>
              <TextInput
                ref={nameRef}
                value={adding}
                onChangeText={(name) => {
                  setAdding(name);
                  setError(null);
                }}
                editable={!busy}
                placeholder={t("groups.namePlaceholder")}
                accessibilityLabel={t("groups.name")}
                maxLength={80}
                style={[styles.input, textDir(isRTL)]}
              />
              <View style={[styles.actions, rowDir(isRTL)]}>
                <Button label={t("entry.save")} onPress={() => void save()} loading={busy} />
                <Pressable
                  accessibilityRole="button"
                  disabled={busy}
                  onPress={() => {
                    setAdding(null);
                    setError(null);
                  }}
                  style={styles.cancel}
                >
                  <Text style={styles.name}>{editText("close")}</Text>
                </Pressable>
              </View>
            </View>
          ) : canManage ? (
            <Pressable
              disabled={busy}
              style={[styles.add, rowDir(isRTL)]}
              accessibilityRole="button"
              onPress={() => {
                revealed.current = false;
                setAdding("");
                setError(null);
              }}
            >
              <Ionicons name="add" size={icon.row} color={colors.textDefault} />
              <Text style={styles.name}>{t("groups.add")}</Text>
            </Pressable>
          ) : null}
          {inScope && error ? (
            <Text accessibilityRole="alert" style={[styles.error, textDir(isRTL)]}>
              {error}
            </Text>
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>
      {/* "Group deleted" is said here, after its page has closed. */}
      <ToastHost />
    </SafeAreaView>
  );
}
const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bgDefault },
  body: { padding: 20, gap: 16 },
  hint: { fontFamily: fonts.sansRegular, fontSize: 13, color: colors.textSubtle, lineHeight: 21 },
  name: { fontFamily: fonts.sansRegular, fontSize: 15, color: colors.textDefault },
  groupRow: {
    alignItems: "center",
    gap: 12,
    minHeight: 48,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderDefault,
  },
  groupWords: { flex: 1, minWidth: 0 },
  add: { alignItems: "center", gap: 8, minHeight: 48 },
  editor: { gap: 12 },
  input: {
    fontFamily: fonts.sansRegular,
    fontSize: 16,
    color: colors.textDefault,
    borderWidth: 1,
    borderColor: colors.borderDefault,
    borderRadius: radius.sm,
    padding: 14,
  },
  actions: { alignItems: "center", gap: 20 },
  cancel: { minHeight: 44, justifyContent: "center", paddingHorizontal: 12 },
  error: { fontFamily: fonts.sansRegular, fontSize: 13, color: colors.danger },
});
