import { useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { colors } from "../lib/colors";
import { textDir } from "../lib/direction";
import {
  ENTRY_ACTION_PRESETS,
  getEntryActionLabels,
  setEntryActionPreset,
  useEntryActionPreset,
} from "../lib/entry-action-labels";
import { t } from "../lib/i18n";
import { gutter, space, typography } from "../lib/tokens";
import { Button } from "./Button";
import { EntryActionPair } from "./EntryActionPair";
import { OptionSheet } from "./OptionSheet";
import { NavRow } from "./SettingsScreen";

const previewOnly = () => {};

function pairLabel({ incoming, outgoing }: ReturnType<typeof getEntryActionLabels>) {
  return `${incoming} / ${outgoing}`;
}

export function EntryActionLabelSetting({ isRTL }: { isRTL: boolean }) {
  const preset = useEntryActionPreset();
  const labels = getEntryActionLabels(preset);
  const title = t("settings.entryActionLabels.title");
  const defaultLabel = t("settings.entryActionLabels.default");
  const [visible, setVisible] = useState(false);
  const [failed, setFailed] = useState(false);
  const attempt = useRef(0);

  async function select(key: string) {
    const next = ENTRY_ACTION_PRESETS.find((value) => value === key);
    if (!next) return;
    const current = ++attempt.current;
    setFailed(false);
    try {
      await setEntryActionPreset(next);
    } catch {
      if (current === attempt.current) setFailed(true);
    }
  }

  function dismiss() {
    attempt.current++;
    setVisible(false);
  }

  return (
    <>
      <NavRow
        icon="text-outline"
        label={title}
        hint={pairLabel(labels)}
        hintLines={2}
        trailing={preset === "default" ? defaultLabel : undefined}
        onPress={() => {
          setFailed(false);
          setVisible(true);
        }}
        isRTL={isRTL}
      />
      <OptionSheet
        visible={visible}
        title={title}
        description={t("settings.entryActionLabels.description")}
        options={ENTRY_ACTION_PRESETS.map((key) => ({
          key,
          label: pairLabel(getEntryActionLabels(key)),
          hint: key === "default" ? defaultLabel : undefined,
        }))}
        selected={preset}
        onSelect={select}
        onDismiss={dismiss}
        isRTL={isRTL}
        footer={
          <View style={s.footer}>
            <View
              style={s.preview}
              pointerEvents="none"
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
            >
              <Text style={[s.label, textDir(isRTL)]}>
                {t("settings.entryActionLabels.preview")}
              </Text>
              <EntryActionPair
                rtl={isRTL}
                incoming={{ label: labels.incoming, onPress: previewOnly }}
                outgoing={{ label: labels.outgoing, onPress: previewOnly }}
              />
            </View>
            {failed ? (
              <Text
                accessibilityRole="alert"
                accessibilityLiveRegion="polite"
                style={[s.error, textDir(isRTL)]}
              >
                {t("settings.entryActionLabels.saveFailed")}
              </Text>
            ) : null}
            <Button label={t("common.done")} variant="secondary" fullWidth onPress={dismiss} />
          </View>
        }
      />
    </>
  );
}

const s = StyleSheet.create({
  footer: { paddingHorizontal: gutter.settings, paddingTop: space.lg, gap: space.md },
  preview: { gap: space.sm },
  label: { ...typography.bodySm, color: colors.textSubtle },
  error: { ...typography.bodySm, color: colors.danger },
});
