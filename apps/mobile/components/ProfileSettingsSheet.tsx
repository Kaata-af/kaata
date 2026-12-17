import { refreshPro, usePro } from "../lib/pro";
import { proCopy } from "../lib/pro-copy";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useEffect, useMemo, useRef, type ComponentProps } from "react";
import { Keyboard, Pressable, ScrollView, StyleSheet, Switch, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import type { SessionUser } from "../lib/auth";
import { colors } from "../lib/colors";
import { getAccountIdSync, getActiveVaultIdSyncMaybe } from "../lib/db-tx";
import {
  SETTINGS_ROW_ICON_GAP,
  SETTINGS_ROW_ICON_SIZE,
  SETTINGS_ROW_PADDING_X,
} from "../lib/design-tokens";
import { getCurrencySymbol } from "../lib/currency";
import { rowDir, textDir, useIsRTL } from "../lib/direction";
import { fonts } from "../lib/fonts";
import { SOLO_STORE_MODE } from "../constants/env";
import { t } from "../lib/i18n";
import { useMembersCount } from "../lib/use-vault-summary";
import { ProfileIdentity, profileStyles } from "./ProfileIdentity";
import { NavRow, ScreenHeader, SectionHeader } from "./SettingsScreen";

export type VaultListItem = {
  id: string;
  name: string;
  // ISO code, shown as a trailing symbol on the row — mirrors
  // VaultPickerSheet so both kaata-selection surfaces read the same.
  currency?: string;
  archived: boolean;
};

export type ProfileSettingsProps = {
  /** Controls interactions and subscriptions. Embedded content also draws during stack transitions. */
  visible: boolean;
  /** Home already owns the safe areas, header and tab bar. */
  embedded?: boolean;
  bottomClearance?: number;
  localName?: string | null;

  // Identity
  signedInUser: SessionUser | null;
  activeAccountId: string | null;

  // Vault context
  activeVaultId: string | null;
  vaults: VaultListItem[];
  // D-ARCHIVED-SCREEN: archived vaults moved out of this sheet into
  // /vault/archived. Host passes the count so we can render an
  // "Archived (N) >" footer link below "Manage this Kaata". Hidden when
  // the count is 0.
  archivedCount?: number;
  onOpenArchived?: () => void;

  // Sync state (Nearby/mesh only — cloud backup is now automatic, no toggle)
  shopModeEnabled: boolean;
  shopModeBusy?: boolean;
  activePeers?: number;

  // --- Actions ---
  // Profile
  onSignOut: () => void;

  // Kaatas
  onSelectVault: (vaultId: string) => void;
  onAddVault: () => void;
  // Mesh pairing remains parked. The people QR shortcut is for user profiles.
  onScanPairingCode?: () => void;
  onManageCurrentKaata: () => void;

  // Account security, personal preferences and privacy.
  onOpenAccount: () => void;

  // Sync
  onToggleShopMode: (next: boolean) => void;

  // Dismiss
  onDismiss: () => void;
  onNavigate?: (
    path:
      | "/pro"
      | "/sign-in"
      | "/guide"
      | "/profile-edit"
      | "/people/qr"
      | "/dev/btc-test"
      | "/notification-settings"
      | "/backups",
  ) => void;
};

/** Shared between Home’s profile tab and the native /profile route. */
export function ProfileSettingsSheet(props: ProfileSettingsProps) {
  const pro = usePro();
  useEffect(() => {
    if (props.visible && pro.account) void refreshPro();
  }, [props.visible, pro.account]);
  const isRTL = useIsRTL();
  const router = useRouter();
  const actionQueued = useRef(false);
  const latest = useRef(props);
  latest.current = props;
  const mounted = useRef(true);
  const previousVisible = useRef(props.visible);
  const presentation = useRef(0);
  if (previousVisible.current !== props.visible) {
    previousVisible.current = props.visible;
    if (props.visible) presentation.current++;
  }
  const currentPresentation = presentation.current;
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (props.visible) {
      Keyboard.dismiss();
      actionQueued.current = false;
    }
  }, [props.visible]);

  function current() {
    return (
      mounted.current &&
      latest.current.visible &&
      presentation.current === currentPresentation &&
      latest.current.activeAccountId === props.activeAccountId &&
      latest.current.activeVaultId === props.activeVaultId &&
      getAccountIdSync() === props.activeAccountId &&
      getActiveVaultIdSyncMaybe() === props.activeVaultId
    );
  }

  // Navigation claims this presentation until the route loses focus. The
  // embedded tab can also open a confirmation or change books in place.
  function chained(action: () => void, inPlace = false) {
    return () => {
      if (!current() || actionQueued.current) return;
      actionQueued.current = true;
      const result = action();
      if (props.embedded && inPlace) {
        void Promise.resolve(result).finally(() => {
          if (presentation.current === currentPresentation) actionQueued.current = false;
        });
      }
    };
  }

  const navigate: NonNullable<ProfileSettingsProps["onNavigate"]> = (path) => {
    if (props.onNavigate) props.onNavigate(path);
    else if (props.embedded) router.push(path);
    else router.replace(path);
  };

  const membersCount = useMembersCount(props.activeVaultId, props.visible);
  const activeVaults = useMemo(() => props.vaults.filter((v) => !v.archived), [props.vaults]);
  const activeVault = activeVaults.find((v) => v.id === props.activeVaultId);
  const archivedCount = props.archivedCount ?? 0;

  // A native push blurs Profile before it finishes drawing the outgoing page.
  // Keep the embedded scroll view and its position for both push and pop.
  if (!props.visible && !props.embedded) return null;

  const user = props.signedInUser;
  const contact = user?.email?.trim() || user?.phone?.trim() || user?.username?.trim();
  const name = user
    ? user.name?.trim() || contact || t("menu.account")
    : props.localName?.trim() || t("menu.account");
  const membership = proCopy();

  function shortcut(
    icon: ComponentProps<typeof Ionicons>["name"],
    label: string,
    hint: string,
    action: () => void,
  ) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityHint={hint}
        onPress={chained(action)}
        style={({ pressed }) => [styles.shortcut, pressed && styles.shortcutPressed]}
      >
        <Ionicons name={icon} size={24} color={colors.actionPrimary} />
        <Text style={styles.shortcutLabel}>{label}</Text>
      </Pressable>
    );
  }

  const bottomClearance = props.embedded ? (props.bottomClearance ?? 0) : 0;
  const content = (
    <ScrollView
      style={profileStyles.scroll}
      pointerEvents={props.visible ? "auto" : "none"}
      accessibilityElementsHidden={!props.visible}
      importantForAccessibility={props.visible ? "auto" : "no-hide-descendants"}
      showsVerticalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      contentContainerStyle={[
        profileStyles.content,
        bottomClearance > 0 && {
          paddingBottom: profileStyles.content.paddingBottom + bottomClearance,
        },
      ]}
      scrollIndicatorInsets={props.embedded ? { bottom: bottomClearance } : undefined}
    >
      <ProfileIdentity
        name={name}
        picture={user?.picture_url}
        subtitle={user ? (contact !== name ? contact : undefined) : t("menu.account.localOnlyHint")}
      />
      <View style={[styles.shortcuts, rowDir(isRTL)]}>
        {shortcut("create-outline", t("person.sheet.edit"), t("account.profile.edit"), () =>
          navigate("/profile-edit"),
        )}
        {user && props.activeAccountId
          ? shortcut("qr-code-outline", t("peopleQr.myCode"), t("peopleQr.title"), () =>
              navigate("/people/qr"),
            )
          : null}
        {shortcut("help-circle-outline", t("menu.help"), t("menu.guide.hint"), () =>
          navigate("/guide"),
        )}
      </View>

      <View style={profileStyles.group}>
        {!user ? (
          <NavRow
            icon="log-in-outline"
            label={t("menu.account.signIn.choose")}
            onPress={chained(() => navigate("/sign-in"))}
            isRTL={isRTL}
            emphasis
          />
        ) : null}
        <NavRow
          icon="person-circle-outline"
          label={t("menu.account.settings")}
          hint={t("menu.account.settings.hint")}
          hintLines={2}
          onPress={chained(props.onOpenAccount)}
          isRTL={isRTL}
          isLast={!user}
        />
        {user ? (
          <NavRow
            icon="diamond-outline"
            label={membership.title}
            hint={pro.active ? membership.checked : membership.hint}
            hintLines={2}
            onPress={chained(() => navigate("/pro"))}
            isRTL={isRTL}
            isLast
          />
        ) : null}
      </View>

      <View style={profileStyles.group}>
        <NavRow
          icon="notifications-outline"
          label={t("notificationSettings.title")}
          onPress={chained(() => navigate("/notification-settings"))}
          isRTL={isRTL}
        />
        <NavRow
          icon="cloud-upload-outline"
          label={t("backups.title")}
          hint={t("backups.menuHint")}
          hintLines={2}
          onPress={chained(() => navigate("/backups"))}
          isRTL={isRTL}
          isLast
        />
      </View>

      {activeVault ? (
        <View style={profileStyles.group}>
          <NavRow
            icon="settings-outline"
            label={t("menu.thisKaata.settings")}
            labelLines={0}
            hint={
              membersCount > 1
                ? `${activeVault.name} · ${t("members.plural", { count: membersCount })}`
                : activeVault.name
            }
            hintLines={0}
            accessibilityHint={t("peopleProfile.currentKaata", { kaata: activeVault.name })}
            onPress={chained(props.onManageCurrentKaata)}
            isRTL={isRTL}
            isLast
          />
        </View>
      ) : null}

      {!SOLO_STORE_MODE ? (
        <>
          <View style={profileStyles.group}>
            <SectionHeader label={t("menu.allKaatas")} isRTL={isRTL} />
            {activeVaults.length === 0 ? (
              <Text style={[styles.emptyHint, textDir(isRTL)]}>{t("menu.allKaatas.empty")}</Text>
            ) : (
              activeVaults.map((v) => {
                const isActive = v.id === props.activeVaultId;
                return (
                  <NavRow
                    key={v.id}
                    icon={isActive ? "checkmark-circle" : "ellipse-outline"}
                    iconColor={isActive ? colors.actionPrimary : colors.textMuted}
                    label={v.name}
                    labelLines={0}
                    trailing={v.currency ? getCurrencySymbol(v.currency) : undefined}
                    bold={isActive}
                    onPress={
                      isActive
                        ? chained(props.onDismiss, true)
                        : chained(() => props.onSelectVault(v.id), true)
                    }
                    isRTL={isRTL}
                  />
                );
              })
            )}
            <NavRow
              icon="add-circle-outline"
              label={t("menu.allKaatas.add")}
              onPress={chained(props.onAddVault)}
              isRTL={isRTL}
              emphasis
              isLast
            />
          </View>
          {archivedCount > 0 && props.onOpenArchived ? (
            <View style={profileStyles.group}>
              <NavRow
                icon="archive-outline"
                iconColor={colors.textMuted}
                label={t("menu.allKaatas.archived.view", { count: archivedCount })}
                onPress={chained(props.onOpenArchived)}
                isRTL={isRTL}
                isLast
              />
            </View>
          ) : null}

          <View style={profileStyles.group}>
            <SectionHeader label={t("menu.sync")} isRTL={isRTL} />
            <View
              style={[
                styles.toggleRow,
                rowDir(isRTL),
                // Last sync row when no dev BT row follows.
                !__DEV__ ? styles.toggleRowLast : null,
              ]}
            >
              <Ionicons
                name="bluetooth-outline"
                size={SETTINGS_ROW_ICON_SIZE}
                color={colors.textEmphasis}
                style={
                  isRTL
                    ? { marginLeft: SETTINGS_ROW_ICON_GAP }
                    : { marginRight: SETTINGS_ROW_ICON_GAP }
                }
              />
              <View style={{ flex: 1 }}>
                <Text style={[styles.toggleTitle, textDir(isRTL)]}>{t("menu.sync.shopMode")}</Text>
                <Text style={[styles.toggleHint, textDir(isRTL)]}>
                  {!props.shopModeEnabled
                    ? t("menu.sync.shopMode.hint")
                    : (props.activePeers ?? 0) === 0
                      ? t("menu.sync.shopMode.hintLooking")
                      : (props.activePeers ?? 0) === 1
                        ? t("menu.sync.shopMode.hintOnePeer")
                        : t("menu.sync.shopMode.hintWithPeers", {
                            count: props.activePeers ?? 0,
                          })}
                </Text>
              </View>
              <Switch
                trackColor={{ true: colors.actionPrimary }}
                value={props.shopModeEnabled}
                onValueChange={(next) => {
                  if (current()) props.onToggleShopMode(next);
                }}
                disabled={!!props.shopModeBusy}
                accessibilityRole="switch"
                accessibilityLabel={t("menu.sync.shopMode")}
                accessibilityState={{
                  checked: props.shopModeEnabled,
                  disabled: !!props.shopModeBusy,
                }}
              />
            </View>

            {__DEV__ ? (
              <NavRow
                icon="bluetooth-outline"
                label={t("menu.dev.bluetoothTest")}
                onPress={chained(() => navigate("/dev/btc-test"))}
                isRTL={isRTL}
                isLast
              />
            ) : null}
          </View>
        </>
      ) : null}

      {user ? (
        <View style={profileStyles.group}>
          <NavRow
            icon="log-out-outline"
            label={t("menu.account.signOut")}
            onPress={chained(props.onSignOut, true)}
            isRTL={isRTL}
            danger
            isLast
          />
        </View>
      ) : null}
    </ScrollView>
  );

  if (props.embedded) return content;
  return (
    <SafeAreaView style={styles.screen} onAccessibilityEscape={chained(props.onDismiss)}>
      <ScreenHeader
        title={t("menu.title.profile")}
        onBack={chained(props.onDismiss)}
        isRTL={isRTL}
        backLabel={t("common.close")}
      />
      {content}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bgDefault },
  shortcuts: { gap: 10 },
  shortcut: {
    flex: 1,
    minHeight: 72,
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    paddingHorizontal: 6,
    paddingVertical: 10,
    borderRadius: 16,
    backgroundColor: colors.bgDefault,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSubtle,
  },
  shortcutPressed: { backgroundColor: colors.bgSubtle },
  shortcutLabel: {
    fontSize: 13,
    fontFamily: fonts.sansMedium,
    color: colors.textEmphasis,
    textAlign: "center",
  },

  // Sync toggle ------------------------------------------------------------
  toggleRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: SETTINGS_ROW_PADDING_X,
    paddingVertical: 12,
    minHeight: 60,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderSubtle,
  },
  // Suppresses the hairline divider on the last sync toggle so it doesn't leave
  // a stray gray line above the section gap.
  toggleRowLast: { borderBottomWidth: 0 },
  toggleTitle: {
    fontSize: 15,
    fontFamily: fonts.sansSemi,
    color: colors.textEmphasis,
  },
  toggleHint: {
    fontSize: 12,
    fontFamily: fonts.sansRegular,
    color: colors.textSubtle,
    marginTop: 2,
  },
  emptyHint: {
    fontSize: 13,
    fontFamily: fonts.sansRegular,
    color: colors.textSubtle,
    paddingHorizontal: SETTINGS_ROW_PADDING_X,
    paddingVertical: 10,
  },
});
