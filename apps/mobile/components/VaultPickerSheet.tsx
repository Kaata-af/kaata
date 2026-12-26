import { ProtectedModal as Modal } from "./ProtectedModal";
import { BottomSheet, type SheetAction } from "./BottomSheet";
import { ConfirmDialog } from "./ConfirmDialog";
import { SheetBackdrop } from "./SheetBackdrop";
import { SheetHandle } from "./SheetHandle";
import { SheetSurface } from "./SheetSurface";
import { useToast } from "./Toast";
import { useOverlayAnimation } from "../lib/use-overlay-animation";
import { useSheetDrag } from "../lib/use-sheet-drag";
import { Ionicons } from "@expo/vector-icons";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ComponentProps } from "react";
import { Animated, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { colors } from "../lib/colors";
import { usePrimary } from "../lib/primary-theme";
import { getCurrencyLabel } from "../lib/currency";
import { getAppMeta, healActiveVaultId } from "../lib/db";
import { getActiveVaultIdSyncMaybe, getDb, isLimitedVault, setActiveVaultId } from "../lib/db-tx";
import { bidiIsolate, rowDir, textDir, trackingSafe, useIsRTL } from "../lib/direction";
import { fonts } from "../lib/fonts";
import { t } from "../lib/i18n";
import { restoreDaysLeft } from "../lib/kaata-deletion";
import { syncOnce } from "../lib/sync";
import { icon, radius, ROW_MIN } from "../lib/tokens";
import { readVaultRole } from "../lib/use-vault-role";
import { customRoleAllowsAction, readCachedCustomRole } from "../lib/vault-custom-role-policy";
import { canPerformAction, type VaultAction } from "../lib/vault-roles";
import { archiveVaultRouted, unarchiveVault } from "../lib/vault-router";

// The kaata switcher, opened from the kaata's name in every tab's header.
//
// Contents (top to bottom): the kaatas with the open one ticked, "Add a Kaata",
// and the ones I deleted with the days left to restore them. Three dots beside
// a kaata open its menu: Edit and Delete, or Restore. Whoever may do none of
// these gets the row alone, as on the web.
//
// The wrapper chain mirrors components/BottomSheet.tsx so the dismiss animation,
// scrim blur and Modal lifecycle behave identically. The 220ms chained() defer
// is critical: without it two Modals stack on Android and the second renders
// blank but tappable. See BottomSheet.tsx for the full write-up.

const OFFSCREEN = 600;
const EXIT_DURATION_MS = 220;

export type VaultPickerItem = {
  id: string;
  name: string;
  // Enabled ISO codes, with the legacy currency as a fallback for older reads.
  // Codes distinguish currencies that share a symbol, such as USD and CAD.
  currencies?: readonly string[];
  currency?: string;
  archived: boolean;
};

type Rights = { edit: boolean; remove: boolean };

// The rules of the settings page, for a kaata that is not open.
async function readRights(vaultId: string, accountId: string | null): Promise<Rights> {
  // Only the server knows what a limited seat may do, and it is never these.
  if (isLimitedVault(vaultId)) return { edit: false, remove: false };
  const me = accountId ?? (await getAppMeta("account_id"));
  const role = await readVaultRole(vaultId, me);
  const custom = await readCachedCustomRole(await getDb(), vaultId, me);
  const allowed = (action: VaultAction) =>
    canPerformAction(role, action) && (role === "owner" || customRoleAllowsAction(custom, action));
  return { edit: allowed("vault.rename"), remove: allowed("vault.archive") };
}

export function VaultPickerSheet(props: {
  visible: boolean;
  activeVaultId: string | null;
  accountId: string | null;
  vaults: VaultPickerItem[];
  /** The kaatas I can still restore. */
  deleted: { id: string; name: string; archived_at: number }[];
  onSelectVault: (vaultId: string) => void;
  onAddVault: () => void;
  /** Opens this kaata's settings. */
  onEdit: (vaultId: string) => void;
  /** A kaata was deleted or restored. */
  onChanged: () => void;
  onDismiss: () => void;
}) {
  const primary = usePrimary();
  const toast = useToast();
  const { rendered, opacity, position: translateY } = useOverlayAnimation(props.visible, OFFSCREEN);
  const drag = useSheetDrag(props.visible, translateY, props.onDismiss);
  const isRTL = useIsRTL();
  const actionQueued = useRef(false);
  const actionTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (actionTimer.current) clearTimeout(actionTimer.current);
    },
    [],
  );
  useEffect(() => {
    if (props.visible) {
      actionQueued.current = false;
      if (actionTimer.current) clearTimeout(actionTimer.current);
      actionTimer.current = null;
    }
  }, [props.visible]);

  // Defer navigation/action by EXIT_DURATION_MS so the Modal unmounts before
  // a router.push opens a second Modal — same Android stacking mitigation as
  // BottomSheet.tsx + HamburgerMenuSheet.tsx.
  function chained(action: () => void) {
    return () => {
      if (actionQueued.current) return;
      actionQueued.current = true;
      props.onDismiss();
      actionTimer.current = setTimeout(action, EXIT_DURATION_MS);
    };
  }

  // The host hands us the open and the deleted kaatas apart. Still filter
  // defensively in case a stale caller wires an unfiltered list.
  const activeVaults = useMemo(() => props.vaults.filter((v) => !v.archived), [props.vaults]);

  // Read each time the sheet opens. Until then, or when it fails: no dots.
  const [rights, setRights] = useState<Record<string, Rights | null>>({});
  const ids = [...activeVaults, ...props.deleted].map((v) => v.id).join();
  useEffect(() => {
    if (!props.visible) return;
    let current = true;
    setRights({});
    void Promise.all(
      ids
        .split(",")
        .map(async (id) => [id, await readRights(id, props.accountId).catch(() => null)] as const),
    ).then((rows) => {
      if (current) setRights(Object.fromEntries(rows));
    });
    return () => {
      current = false;
    };
  }, [props.visible, ids, props.accountId]);

  // `chosen` stays while the menu and the question slide away with its name.
  const [chosen, setChosen] = useState<{ id: string; name: string; deleted: boolean } | null>(null);
  const [step, setStep] = useState<"menu" | "delete" | null>(null);
  useEffect(() => setStep(null), [props.accountId]);

  const working = useRef(false);
  const [busy, setBusy] = useState(false);
  async function change(work: () => Promise<string>, failed: string) {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    try {
      toast.push(await work(), "success");
    } catch (err) {
      if (__DEV__) console.warn("[vault-picker] change failed", err);
      toast.push(failed, "error");
    } finally {
      working.current = false;
      setBusy(false);
    }
  }
  function changed(id: string) {
    // Send it now, so that it holds even if the app is closed right after.
    void syncOnce({ vaultId: id }).catch(() => undefined);
    props.onChanged();
  }
  const remove = (id: string, name: string) =>
    change(async () => {
      const wasOpen = getActiveVaultIdSyncMaybe() === id;
      await archiveVaultRouted(id);
      // Leave it before Home reads again. It is deleted either way, and Home
      // also moves on by itself.
      if (wasOpen) await healActiveVaultId().catch(() => undefined);
      changed(id);
      const next = wasOpen && activeVaults.find((v) => v.id === getActiveVaultIdSyncMaybe());
      return next && next.id !== id
        ? t("vaultSettings.archive.successSwitched", {
            old: bidiIsolate(name),
            name: bidiIsolate(next.name),
          })
        : t("vaultSettings.archive.success");
    }, t("vaultSettings.toast.archiveFailed"));
  const restore = (id: string, name: string) =>
    change(async () => {
      await unarchiveVault(id);
      if (!getActiveVaultIdSyncMaybe()) await setActiveVaultId(id);
      changed(id);
      return t("vaultArchived.restoredToast", { name: bidiIsolate(name) });
    }, t("vaultArchived.restoreFailed"));

  // What the three dots do, or nothing when there is nothing to offer.
  function optionsFor(kaata: { id: string; name: string }, deleted: boolean) {
    const may = rights[kaata.id];
    if (!may?.remove && (deleted || !may?.edit)) return undefined;
    return chained(() => {
      setChosen({ id: kaata.id, name: kaata.name, deleted });
      setStep("menu");
    });
  }
  const actions: SheetAction[] = [];
  if (chosen && !chosen.deleted && rights[chosen.id]?.edit)
    actions.push({
      label: t("person.sheet.edit"),
      icon: "create-outline",
      onPress: () => props.onEdit(chosen.id),
    });
  if (chosen && rights[chosen.id]?.remove)
    actions.push(
      chosen.deleted
        ? {
            label: t("vaultArchived.restoreButton"),
            icon: "arrow-undo-outline",
            disabled: busy,
            onPress: () => void restore(chosen.id, chosen.name),
          }
        : {
            label: t("vaultSettings.confirm.archive.cta"),
            icon: "trash-outline",
            destructive: true,
            disabled: busy,
            onPress: () => setStep("delete"),
          },
    );

  const switcher = rendered ? (
    <Modal
      visible
      transparent
      animationType="none"
      statusBarTranslucent
      onRequestClose={drag.dismiss}
    >
      <Animated.View style={[StyleSheet.absoluteFill, { opacity }]}>
        <SheetBackdrop onDismiss={drag.dismiss} />
      </Animated.View>

      <Animated.View
        style={[styles.sheetContainer, { transform: [{ translateY: drag.translateY }] }]}
        pointerEvents={props.visible ? "box-none" : "none"}
      >
        {/* The surface supplies a concrete height cap so the inner
            ScrollView stays bounded even with many vaults. */}
        <SheetSurface {...drag.surfacePanHandlers} maxHeightRatio={0.75} style={styles.sheetWrap}>
          {/* No onStartShouldSetResponder — it was blocking ScrollView pans
              from gap areas. Modal backdrop already handles outside-taps. */}
          <View style={styles.sheet}>
            <SheetHandle panHandlers={drag.panHandlers} onDismiss={drag.dismiss} />
            <Text style={[styles.title, textDir(isRTL), trackingSafe(isRTL)]}>
              {t("menu.allKaatas")}
            </Text>

            <ScrollView
              {...drag.scrollProps}
              showsVerticalScrollIndicator={false}
              bounces={false}
              contentContainerStyle={{
                paddingBottom: 12,
              }}
            >
              {activeVaults.length === 0 ? (
                <Text style={[styles.emptyHint, textDir(isRTL)]}>{t("menu.allKaatas.empty")}</Text>
              ) : (
                activeVaults.map((v) => {
                  const isActive = v.id === props.activeVaultId;
                  const currencies = v.currencies?.length
                    ? v.currencies
                    : v.currency
                      ? [v.currency]
                      : [];
                  return (
                    <PickerItem
                      key={v.id}
                      icon={isActive ? "checkmark-circle" : "ellipse-outline"}
                      iconColor={isActive ? primary.color : colors.textMuted}
                      label={v.name}
                      trailing={[...new Set(currencies)].map(getCurrencyLabel).join(" · ")}
                      bold={isActive}
                      // Engineering critique #6: announce active-vault
                      // selection via a11y so TalkBack / VoiceOver users
                      // hear "selected" before the row's label rather
                      // than relying on font-weight alone.
                      selected={isActive}
                      onPress={
                        isActive
                          ? // Tapping the active vault is a no-op + close —
                            // matches HamburgerMenuSheet's behavior so the
                            // user can use it as an "I'm done" affordance.
                            () => props.onDismiss()
                          : chained(() => props.onSelectVault(v.id))
                      }
                      onOptions={optionsFor(v, false)}
                      isRTL={isRTL}
                    />
                  );
                })
              )}

              {/* "+ Add a Kaata" — emphasis styling lifts it above the
                  vault rows so it reads as an action, not another vault. */}
              <PickerItem
                icon="add-circle-outline"
                label={t("menu.allKaatas.add")}
                onPress={chained(props.onAddVault)}
                isRTL={isRTL}
                emphasis
                isLast={!props.deleted.length}
              />

              {props.deleted.length ? (
                <>
                  <View style={styles.sectionGap} />
                  <Text
                    accessibilityRole="header"
                    style={[styles.title, styles.deletedTitle, textDir(isRTL), trackingSafe(isRTL)]}
                  >
                    {t("vaultArchived.title")}
                  </Text>
                  {props.deleted.map((v, i) => {
                    const days = restoreDaysLeft(v.archived_at);
                    // It can't be opened, so the row leads to its menu as well.
                    const options = optionsFor(v, true);
                    return (
                      <PickerItem
                        key={v.id}
                        icon="trash-outline"
                        iconColor={colors.textMuted}
                        label={v.name}
                        detail={
                          days > 1
                            ? t("vaultArchived.daysLeft", { n: days })
                            : // Past the 30 days, only a Kaata the server never had is still listed.
                              t(days === 1 ? "vaultArchived.lastDay" : "vaultArchived.onlyHere")
                        }
                        onPress={options}
                        onOptions={options}
                        isRTL={isRTL}
                        isLast={i === props.deleted.length - 1}
                      />
                    );
                  })}
                </>
              ) : null}
            </ScrollView>
          </View>
        </SheetSurface>
      </Animated.View>
    </Modal>
  ) : null;

  return (
    <>
      {switcher}
      <BottomSheet
        visible={step === "menu"}
        title={chosen?.name}
        actions={actions}
        onDismiss={() => setStep(null)}
      />
      <ConfirmDialog
        visible={step === "delete"}
        title={t("vaultSettings.confirm.archive.titleNamed", { name: bidiIsolate(chosen?.name ?? "") })}
        description={t("vaultSettings.confirm.archive.body")}
        confirmLabel={t("vaultSettings.confirm.archive.cta")}
        destructive
        onConfirm={() => {
          // It still takes taps while it fades out.
          if (step !== "delete" || !chosen) return;
          setStep(null);
          void remove(chosen.id, chosen.name);
        }}
        onCancel={() => setStep(null)}
      />
    </>
  );
}

// --------------------------------------------------------------------------
// Sub-components
// --------------------------------------------------------------------------

function PickerItem(props: {
  icon: ComponentProps<typeof Ionicons>["name"];
  iconColor?: string;
  label: string;
  // The currency list uses the space left by the name, with native ellipsis.
  trailing?: string;
  /** A second line under the name. */
  detail?: string;
  onPress?: () => void;
  /** Shows the three dots. Their own button beside the row, so that a tap on
   * them never switches the kaata and TalkBack reads both. */
  onOptions?: () => void;
  isRTL: boolean;
  bold?: boolean;
  emphasis?: boolean;
  isLast?: boolean;
  // Engineering critique #6: forwarded to accessibilityState.selected
  // so screen readers announce "selected" on the active vault row.
  // Defaults to undefined (no a11y state) on rows where selection
  // doesn't apply — add/manage/archived/etc.
  selected?: boolean;
}) {
  const color = props.emphasis ? colors.textEmphasis : colors.textDefault;
  const more = props.trailing || props.detail;
  return (
    <View style={[rowDir(props.isRTL), !props.isLast && styles.menuItemDivider]}>
      <Pressable
        onPress={props.onPress}
        disabled={!props.onPress}
        accessibilityRole="button"
        accessibilityLabel={more ? `${props.label}, ${more}` : props.label}
        accessibilityState={props.selected != null ? { selected: props.selected } : undefined}
        style={({ pressed }) => [
          styles.menuItem,
          rowDir(props.isRTL),
          props.onOptions && (props.isRTL ? { paddingLeft: 0 } : { paddingRight: 0 }),
          pressed && { backgroundColor: colors.bgMuted },
        ]}
      >
        <Ionicons
          name={props.icon}
          size={icon.row}
          color={props.iconColor ?? color}
          style={props.isRTL ? { marginLeft: 14 } : { marginRight: 14 }}
        />
        <View style={[styles.menuItemTextCol, props.trailing && styles.menuItemNameWithCurrencies]}>
          <Text
            style={[
              styles.menuItemLabel,
              textDir(props.isRTL),
              { color },
              (props.bold || props.emphasis) && { fontFamily: fonts.sansSemi },
            ]}
            numberOfLines={1}
          >
            {props.label}
          </Text>
          {props.detail ? (
            <Text style={[styles.menuItemDetail, textDir(props.isRTL)]} numberOfLines={1}>
              {props.detail}
            </Text>
          ) : null}
        </View>
        {props.trailing ? (
          <Text
            style={[styles.menuItemTrailing, { textAlign: props.isRTL ? "left" : "right" }]}
            numberOfLines={1}
            ellipsizeMode="tail"
          >
            {props.trailing}
          </Text>
        ) : null}
      </Pressable>
      {props.onOptions ? (
        <Pressable
          onPress={props.onOptions}
          accessibilityRole="button"
          accessibilityLabel={t("menu.allKaatas.options", { name: props.label })}
          style={({ pressed }) => [styles.options, pressed && { backgroundColor: colors.bgMuted }]}
        >
          <Ionicons name="ellipsis-horizontal" size={icon.row} color={colors.textSubtle} />
        </Pressable>
      ) : null}
    </View>
  );
}

// --------------------------------------------------------------------------
// Styles — mirror components/BottomSheet.tsx for the outer wrapper chain so the
// two sheets feel like one consistent surface.
// --------------------------------------------------------------------------

const styles = StyleSheet.create({
  sheetContainer: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
  },
  sheetWrap: {
    backgroundColor: colors.bgDefault,
    // Screen-anchored sheet top — radius.sheet (18). Same value as before.
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    borderTopWidth: 1,
    borderTopColor: colors.borderDefault,
  },
  // flexShrink so SheetSurface's height cap propagates to the ScrollView.
  sheet: { paddingTop: 8, paddingBottom: 0, flexShrink: 1 },
  title: {
    fontSize: 11,
    fontFamily: fonts.sansSemi,
    color: colors.textSubtle,
    paddingHorizontal: 20,
    paddingTop: 6,
    paddingBottom: 4,
    textTransform: "uppercase",
    letterSpacing: 0.6,
  },
  deletedTitle: { paddingTop: 14 },
  sectionGap: {
    height: 4,
    backgroundColor: colors.bgMuted,
    marginTop: 12,
    marginBottom: 0,
  },
  menuItem: {
    flex: 1,
    alignItems: "center",
    paddingHorizontal: 20,
    paddingVertical: 14,
    // ROW_MIN (52) — same literal as before, now named. Clears TOUCH_MIN (44)
    // with margin, so no extra minHeight/hitSlop is needed on the Pressable.
    minHeight: ROW_MIN,
  },
  menuItemDivider: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderSubtle,
  },
  menuItemTextCol: {
    flex: 1,
  },
  menuItemNameWithCurrencies: {
    flex: 0,
    flexShrink: 1,
    minWidth: 0,
    maxWidth: "50%",
  },
  menuItemLabel: {
    fontSize: 15,
    fontFamily: fonts.sansMedium,
  },
  menuItemDetail: {
    fontSize: 12,
    fontFamily: fonts.sansRegular,
    color: colors.textSubtle,
    marginTop: 2,
  },
  // Wide and as tall as the row, without a hitSlop that would reach into it.
  options: { width: 56, minHeight: ROW_MIN, alignItems: "center", justifyContent: "center" },
  menuItemTrailing: {
    flex: 1,
    minWidth: 0,
    fontSize: 14,
    fontFamily: fonts.sansMedium,
    color: colors.textMuted,
    marginHorizontal: 4,
    writingDirection: "ltr",
  },
  emptyHint: {
    fontSize: 13,
    fontFamily: fonts.sansRegular,
    color: colors.textSubtle,
    paddingHorizontal: 20,
    paddingVertical: 12,
  },
});
