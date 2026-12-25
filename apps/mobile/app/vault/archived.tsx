// Deleted Kaatas — Phase 7 D-ARCHIVED-SCREEN.
//
// Dedicated landing for the Kaatas I deleted, moved out of VaultPickerSheet
// and ProfileSettingsSheet so the main switching surfaces stay focused on
// active Kaatas. Entered from a small "Deleted (N) >" row in either sheet
// (only rendered when N >= 1). In code, deleting a Kaata is archiving it.
//
// Rows come from listRestorableVaults(): a Kaata can be restored for 30 days,
// then the server erases it. Restore is routed through
// vault-router.unarchiveVault().
//
// "Restore if there is no active vault" rule: if the user deleted their last
// Kaata and is now restoring one from this screen, set it as the active vault
// before returning to home. Home's load() would otherwise leave activeVaultId
// null and prompt the user to create one.

import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { FlatList, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { LoadingIndicator } from "../../components/LoadingIndicator";
import { Button } from "../../components/Button";
import { EmptyState } from "../../components/EmptyState";
import { ScreenHeader } from "../../components/SettingsScreen";
import { useToast } from "../../components/Toast";
import { colors } from "../../lib/colors";
import { listRestorableVaults } from "../../lib/db";
import { getActiveVaultIdSyncMaybe, setActiveVaultId } from "../../lib/db-tx";
import { SETTINGS_ROW_MIN_HEIGHT, SETTINGS_ROW_PADDING_X } from "../../lib/design-tokens";
import { rowDir, textDir, useIsRTL } from "../../lib/direction";
import { fonts } from "../../lib/fonts";
import { t } from "../../lib/i18n";
import { restoreDaysLeft } from "../../lib/kaata-deletion";
import { icon } from "../../lib/tokens";
import { unarchiveVault } from "../../lib/vault-router";

type DeletedRow = Awaited<ReturnType<typeof listRestorableVaults>>[number];

export default function VaultArchivedScreen() {
  const router = useRouter();
  const isRTL = useIsRTL();
  const toast = useToast();

  const [loaded, setLoaded] = useState(false);
  const [rows, setRows] = useState<DeletedRow[]>([]);
  const [restoringId, setRestoringId] = useState<string | null>(null);

  const load = useCallback(async () => setRows(await listRestorableVaults()), []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        await load();
      } catch (err) {
        if (__DEV__) console.warn("[vault/archived] load failed", err);
      } finally {
        if (!cancelled) setLoaded(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [load]);

  async function onRestore(row: DeletedRow) {
    if (restoringId) return;
    setRestoringId(row.id);
    try {
      await unarchiveVault(row.id);

      // Optimistic re-filter — drop the row from the local list without
      // waiting for a re-query. The applier has already mirrored
      // vaults.archived_at = NULL inside the same transaction as the
      // event append, so a fresh SELECT would return the same result.
      setRows((prev) => prev.filter((r) => r.id !== row.id));

      // Edge case: user archived their only Kaata, walked into this
      // screen, and is now restoring the same row. Home's load() runs
      // on focus and will pick a fallback when activeVaultId is in the
      // active set; if it's currently null, prime it here so the home
      // header has something to render immediately on pop.
      const activeId = getActiveVaultIdSyncMaybe();
      if (!activeId) {
        await setActiveVaultId(row.id);
      }

      toast.push(t("vaultArchived.restoredToast", { name: row.name }), "success");
    } catch (err) {
      if (__DEV__) console.warn("[vault/archived] restore failed", err);
      toast.push(t("vaultArchived.restoreFailed"), "error");
    } finally {
      setRestoringId(null);
    }
  }

  if (!loaded) {
    return (
      <SafeAreaView style={styles.container} edges={["top", "bottom"]}>
        <ScreenHeader
          title={t("vaultArchived.title")}
          onBack={() => router.back()}
          isRTL={isRTL}
          backLabel={t("common.back")}
        />
        <View style={styles.fillCenter}>
          <LoadingIndicator color={colors.textDefault} />
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container} edges={["top", "bottom"]}>
      <ScreenHeader
        title={t("vaultArchived.title")}
        onBack={() => router.back()}
        isRTL={isRTL}
        backLabel={t("common.back")}
      />

      {rows.length === 0 ? (
        // UX-fix #3: the user lands here either by restoring the last
        // deleted Kaata (success!) or by deep-link with nothing to
        // restore. The bare "No deleted Kaatas." copy stranded the
        // user — add a small subtitle + an explicit "Back to Kaatas" CTA
        // so they have a forward path without hunting for the header
        // chevron. Tap dismisses this screen (router.back which lands on
        // the entry point: home, ProfileSettingsSheet, or VaultPickerSheet).
        <View style={styles.emptyWrap}>
          <EmptyState
            title={t("vaultArchived.empty")}
            subtitle={t("vaultArchived.emptySubtitle")}
            // The escape hatch keeps its bgInverted pill shape via primary+pill.
            // Button announces `label` as its a11y label, which is the same
            // string the explicit accessibilityLabel used to pass.
            action={
              <Button
                label={t("vaultArchived.emptyCta")}
                onPress={() => router.back()}
                size="pill"
              />
            }
            isRTL={isRTL}
            icon="trash-outline"
          />
        </View>
      ) : (
        <FlatList
          data={rows}
          keyExtractor={(r) => r.id}
          contentContainerStyle={styles.listContent}
          renderItem={({ item }) => (
            <DeletedListRow
              row={item}
              isRTL={isRTL}
              busy={restoringId === item.id}
              anyBusy={restoringId !== null}
              onRestore={() => onRestore(item)}
            />
          )}
        />
      )}
    </SafeAreaView>
  );
}

function DeletedListRow(props: {
  row: DeletedRow;
  isRTL: boolean;
  busy: boolean;
  anyBusy: boolean;
  onRestore: () => void;
}) {
  const { row, isRTL, busy, anyBusy, onRestore } = props;
  const days = restoreDaysLeft(row.archived_at);
  const left =
    days > 1
      ? t("vaultArchived.daysLeft", { n: days })
      : // Past the 30 days, only a Kaata the server never had is still listed.
        t(days === 1 ? "vaultArchived.lastDay" : "vaultArchived.onlyHere");
  return (
    <View style={[styles.row, rowDir(isRTL)]}>
      <Ionicons
        name="trash-outline"
        size={icon.row}
        color={colors.textMuted}
        style={isRTL ? { marginLeft: 14 } : { marginRight: 14 }}
      />
      <View style={styles.rowTextCol}>
        <Text style={[styles.rowName, textDir(isRTL)]} numberOfLines={1}>
          {row.name}
        </Text>
        <Text style={[styles.rowSub, textDir(isRTL)]} numberOfLines={1}>
          {left}
        </Text>
      </View>
      <Button
        label={t("vaultArchived.restoreButton")}
        onPress={onRestore}
        variant="muted"
        size="pill"
        disabled={anyBusy}
        loading={busy}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bgDefault },
  fillCenter: { flex: 1, alignItems: "center", justifyContent: "center" },

  listContent: { paddingBottom: 32 },

  row: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: SETTINGS_ROW_PADDING_X,
    paddingVertical: 12,
    minHeight: SETTINGS_ROW_MIN_HEIGHT,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderSubtle,
  },
  rowTextCol: { flex: 1 },
  rowName: {
    fontSize: 15,
    fontFamily: fonts.sansMedium,
    color: colors.textDefault,
  },
  rowSub: {
    fontSize: 12,
    fontFamily: fonts.sansRegular,
    color: colors.textSubtle,
    marginTop: 2,
  },
  // Centering box only. The horizontal padding and 12px gap moved into
  // EmptyState (which pads 24/56 itself) — keeping them here would double up.
  emptyWrap: { flex: 1, alignItems: "center", justifyContent: "center" },
});
