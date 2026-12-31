import { refreshPro, usePro } from "../lib/pro";
import { proCopy } from "../lib/pro-copy";
import { Ionicons } from "@expo/vector-icons";
import { useEffect, useMemo, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { Keyboard, Pressable, ScrollView, StyleSheet, Switch, Text, View } from "react-native";
import type { SessionUser } from "../lib/auth";
import { colors } from "../lib/colors";
import { usePrimary } from "../lib/primary-theme";
import { getAccountIdSync, getActiveVaultIdSyncMaybe } from "../lib/db-tx";
import {
  SETTINGS_ROW_ICON_GAP,
  SETTINGS_ROW_ICON_SIZE,
  SETTINGS_ROW_PADDING_X,
} from "../lib/design-tokens";
import { getCurrencySymbol } from "../lib/currency";
import { debtsAfterCopy } from "../lib/debts-after-copy";
import { useDebtsAfter } from "../lib/debts-after-store";
import { rowDir, textDir, useIsRTL } from "../lib/direction";
import { fonts } from "../lib/fonts";
import { goldCheckoutRoute } from "../lib/gold-checkout-intent";
import { SOLO_STORE_MODE } from "../constants/env";
import { useRates } from "../lib/exchange-rates-store";
import { getLocale, t } from "../lib/i18n";
import { ratesCopy } from "../lib/rates-copy";
import { KAATA_USES, type KaataUse } from "../lib/kaata-use";
import { useMembersCount } from "../lib/use-vault-summary";
import { GoldIcon } from "./GoldIcon";
import type { DockScroll } from "./HomeTabBar";
import { OptionSheet } from "./OptionSheet";
import { MyProfileActivity } from "./ProfileActivity";
import { ProfileIdentity, profileStyles } from "./ProfileIdentity";
import { NavRow, SectionHeader } from "./SettingsScreen";

export type VaultListItem = {
  id: string;
  name: string;
  // ISO code, shown as a trailing symbol on the row — mirrors
  // VaultPickerSheet so both kaata-selection surfaces read the same.
  currency?: string;
  archived: boolean;
};

export type ProfileSettingsProps = {
  /** A stacked child leaves Profile visible behind it but takes focus. */
  visible: boolean;
  focused: boolean;
  bottomClearance: number;
  dockScroll?: DockScroll;
  localName?: string | null;

  // Identity
  signedInUser: SessionUser | null;
  gravatar?: string | null;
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
  useCase: KaataUse;
  useCaseBusy?: boolean;
  onChangeUseCase: (next: KaataUse) => void;

  // Sync
  onToggleShopMode: (next: boolean) => void;

  // Dismiss
  onDismiss: () => void;
  onNavigate: (
    path:
      | "/pro"
      | ReturnType<typeof goldCheckoutRoute>
      | "/sign-in"
      | "/guide"
      | "/profile-edit"
      | "/people/qr"
      | "/dev/btc-test"
      | "/notification-settings"
      | "/rates"
      | "/backups"
      | "/debts-after-me",
  ) => void;
};

/** Home owns the safe area, navigation bar and live account actions. */
export function ProfileSettingsSheet(props: ProfileSettingsProps & { header: ReactNode }) {
  const primary = usePrimary();
  const pro = usePro();
  const active = props.visible && props.focused;
  useEffect(() => {
    if (active && pro.account) void refreshPro();
  }, [active, pro.account]);
  const isRTL = useIsRTL();
  const actionQueued = useRef(false);
  const latest = useRef(props);
  const mounted = useRef(true);
  const presentation = useRef(0);
  const [pickerPresentation, setPickerPresentation] = useState<number | null>(null);
  if (
    latest.current.visible !== props.visible ||
    latest.current.focused !== props.focused ||
    latest.current.activeAccountId !== props.activeAccountId ||
    latest.current.activeVaultId !== props.activeVaultId
  ) {
    presentation.current++;
  }
  latest.current = props;
  const currentPresentation = presentation.current;
  const choosingUse = active && pickerPresentation === currentPresentation;
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (active) {
      Keyboard.dismiss();
      actionQueued.current = false;
    }
  }, [active, props.activeAccountId, props.activeVaultId]);

  function current(inPicker = false) {
    return (
      mounted.current &&
      choosingUse === inPicker &&
      !actionQueued.current &&
      latest.current.visible &&
      latest.current.focused &&
      presentation.current === currentPresentation &&
      getAccountIdSync() === props.activeAccountId &&
      getActiveVaultIdSyncMaybe() === props.activeVaultId
    );
  }

  // Give each opening its own presentation so a late tap from a closing
  // sheet cannot select twice or change a new account's tabs.
  function openUsePicker() {
    if (!current() || latest.current.useCaseBusy) return;
    setPickerPresentation(++presentation.current);
  }

  function closeUsePicker(next?: KaataUse) {
    if (!current(true)) return;
    presentation.current++;
    setPickerPresentation(null);
    if (next && next !== latest.current.useCase) latest.current.onChangeUseCase(next);
  }

  // Ignore repeat taps until the tab regains focus or changes scope.
  function chained(action: () => void) {
    return () => {
      if (!current()) return;
      actionQueued.current = true;
      action();
    };
  }

  const navigate = props.onNavigate;

  const membersCount = useMembersCount(props.activeVaultId, active);
  const { on: ratesOn } = useRates();
  const payer = useDebtsAfter().value.name;
  const activeVaults = useMemo(() => props.vaults.filter((v) => !v.archived), [props.vaults]);
  const activeVault = activeVaults.find((v) => v.id === props.activeVaultId);
  const archivedCount = props.archivedCount ?? 0;

  if (!props.visible) return null;

  const user = props.signedInUser;
  const contact = user?.email?.trim() || user?.phone?.trim() || user?.username?.trim();
  const name = user
    ? user.name?.trim() || contact || t("menu.account")
    : props.localName?.trim() || t("menu.account");
  const membership = proCopy();
  const gold = !!user && pro.active && pro.account === props.activeAccountId;
  const useTitle = t("kaataUse.setting");
  const after = debtsAfterCopy[getLocale()];
  const useLabel = t(`kaataUse.${props.useCase}`);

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
        <Ionicons name={icon} size={24} color={primary.color} />
        <Text style={styles.shortcutLabel}>{label}</Text>
      </Pressable>
    );
  }

  const content = (
    <ScrollView
      {...props.dockScroll}
      style={profileStyles.scroll}
      showsVerticalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      contentContainerStyle={[
        profileStyles.content,
        { paddingBottom: profileStyles.content.paddingBottom + props.bottomClearance },
      ]}
      scrollIndicatorInsets={{ bottom: props.bottomClearance }}
    >
      <ProfileIdentity
        name={name}
        gold={gold}
        picture={user?.picture_url}
        gravatar={user ? props.gravatar : null}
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

      {/* The person, what they do every day, then the calendar: the shortcuts
          stay on the first screen of a small phone. */}
      {user && props.activeAccountId ? (
        <MyProfileActivity
          key={props.activeAccountId}
          accountId={props.activeAccountId}
          active={active}
        />
      ) : null}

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
            icon={(look) => <GoldIcon {...look} filled={gold} />}
            iconColor={gold ? colors.gold : undefined}
            label={membership.title}
            hint={gold ? membership.checked : membership.hint}
            hintLines={2}
            onPress={chained(() => navigate(gold ? "/pro" : goldCheckoutRoute()))}
            isRTL={isRTL}
            isLast
          />
        ) : null}
      </View>

      <View style={profileStyles.group}>
        <NavRow
          icon="grid-outline"
          label={useTitle}
          labelLines={2}
          trailing={useLabel}
          accessibilityLabel={`${useTitle}, ${useLabel}`}
          accessibilityHint={t("kaataUse.description")}
          disabled={!active || choosingUse || props.useCaseBusy}
          onPress={openUsePicker}
          isRTL={isRTL}
        />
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
        />
        <NavRow
          icon="person-outline"
          label={after.title}
          labelLines={2}
          hint={payer || after.invite}
          hintLines={2}
          onPress={chained(() => navigate("/debts-after-me"))}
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
            isLast={!ratesOn}
          />
          {ratesOn ? (
            <NavRow
              icon="swap-horizontal-outline"
              label={ratesCopy[getLocale()].title}
              onPress={chained(() => navigate("/rates"))}
              isRTL={isRTL}
              isLast
            />
          ) : null}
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
                    iconColor={isActive ? primary.color : colors.textMuted}
                    label={v.name}
                    labelLines={0}
                    trailing={v.currency ? getCurrencySymbol(v.currency) : undefined}
                    bold={isActive}
                    onPress={
                      isActive ? chained(props.onDismiss) : chained(() => props.onSelectVault(v.id))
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
                trackColor={{ true: primary.color }}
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
            onPress={chained(props.onSignOut)}
            isRTL={isRTL}
            danger
            isLast
          />
        </View>
      ) : null}
    </ScrollView>
  );

  return (
    <View
      collapsable={false}
      style={styles.screen}
      pointerEvents={active ? "auto" : "none"}
      accessibilityElementsHidden={!active}
      importantForAccessibility={active ? "auto" : "no-hide-descendants"}
      onAccessibilityEscape={choosingUse ? () => closeUsePicker() : chained(props.onDismiss)}
    >
      {props.header}
      {content}
      <OptionSheet
        visible={choosingUse}
        title={useTitle}
        description={t("kaataUse.description")}
        options={KAATA_USES.map((key) => ({
          key,
          label: t(`kaataUse.${key}`),
          hint: t(`kaataUse.${key}.hint`),
        }))}
        selected={props.useCase}
        onSelect={(key) => {
          const next = KAATA_USES.find((value) => value === key);
          if (next) closeUsePicker(next);
        }}
        onDismiss={() => closeUsePicker()}
        isRTL={isRTL}
      />
    </View>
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
