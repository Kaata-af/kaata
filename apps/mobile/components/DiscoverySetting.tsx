import { StyleSheet, Switch, Text, View } from "react-native";
import { accountFailureText } from "../lib/account-rules";
import { colors } from "../lib/colors";
import { textDir } from "../lib/direction";
import { t } from "../lib/i18n";
import { usePrimary } from "../lib/primary-theme";
import { gutter, typography } from "../lib/tokens";
import type { useAccountMe } from "../lib/use-account-me";
import { NavRow, SettingRow } from "./SettingsScreen";

/** "Let people find me", on Account settings and on the profile. It saves at once. */
export function DiscoverySetting(props: {
  account: ReturnType<typeof useAccountMe>;
  /** The page is busy with something else. */
  disabled: boolean;
  isRTL: boolean;
  isLast?: boolean;
}) {
  const primary = usePrimary();
  const { account, isRTL, isLast } = props;
  const label = t("account.discovery.label");
  const hint = t("account.discovery.hint");
  // No switch before the setting was read: it would show "off" to everyone.
  if (!account.me)
    return account.failure ? (
      <NavRow
        icon="refresh-outline"
        label={label}
        hint={accountFailureText(account.failure)}
        hintLines={0}
        onPress={account.reload}
        isRTL={isRTL}
        isLast={isLast}
      />
    ) : null;
  const { saving, failed, change } = account.discovery;
  const checked = account.me.discoveryEnabled;
  const disabled = props.disabled || saving;
  return (
    <View style={[styles.setting, !isLast && styles.divider]}>
      <SettingRow icon="search-outline" label={label} isRTL={isRTL} isLast>
        <Switch
          value={checked}
          onValueChange={(enabled) => void change(enabled)}
          disabled={disabled}
          accessibilityLabel={label}
          accessibilityHint={hint}
          accessibilityState={{ checked, disabled, busy: saving }}
          trackColor={{ false: colors.borderDefault, true: primary.color }}
          thumbColor={colors.bgDefault}
        />
      </SettingRow>
      <Text style={[styles.hint, textDir(isRTL)]}>{hint}</Text>
      {failed ? (
        <Text style={[styles.hint, styles.error, textDir(isRTL)]} accessibilityLiveRegion="polite">
          {t("account.discovery.failed")}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  setting: { paddingBottom: 14 },
  divider: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderSubtle,
  },
  hint: { ...typography.hint, color: colors.textSubtle, paddingHorizontal: gutter.settings },
  error: { color: colors.danger, marginTop: 6 },
});
