import { useRef, useState } from "react";
import {
  Animated,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { colors } from "../lib/colors";
import { rowDir, textDir, useIsRTL } from "../lib/direction";
import { t, type LocaleCode } from "../lib/i18n";
import { radius, space, TOUCH_MIN, typography } from "../lib/tokens";
import { useOverlayAnimation } from "../lib/use-overlay-animation";
import { Button } from "./Button";
import { FormField } from "./FormField";
import { ProtectedModal } from "./ProtectedModal";
import { SheetBackdrop } from "./SheetBackdrop";

/** Mounted for one reminder. Only the editable text lives in this draft. */
export function WhatsAppMessageEditor(props: {
  initialMessage: string;
  lang: LocaleCode;
  includeBillLink: boolean;
  onCancel: () => void;
  onConfirm: (message: string) => void;
}) {
  const rtl = useIsRTL();
  const { opacity, position: scale } = useOverlayAnimation(true, 0.96, true);
  const [draft, setDraft] = useState(props.initialMessage);
  const changed = draft !== props.initialMessage;
  const finished = useRef(false);
  const finish = (message?: string) => {
    if (finished.current || message === "") return;
    finished.current = true;
    Keyboard.dismiss();
    if (message === undefined) props.onCancel();
    else props.onConfirm(message);
  };
  const cancel = () => finish();

  return (
    <ProtectedModal
      visible
      transparent
      animationType="none"
      statusBarTranslucent
      onRequestClose={cancel}
    >
      <Animated.View style={[StyleSheet.absoluteFill, { opacity }]}>
        <SheetBackdrop onDismiss={cancel} />
      </Animated.View>
      <KeyboardAvoidingView
        style={styles.overlay}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
        pointerEvents="box-none"
      >
        <SafeAreaView style={styles.center} pointerEvents="box-none">
          <Animated.View
            accessibilityViewIsModal
            onAccessibilityEscape={cancel}
            style={[styles.card, { opacity, transform: [{ scale }] }]}
          >
            <ScrollView
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              contentContainerStyle={styles.content}
            >
              <View style={[styles.header, rowDir(rtl)]}>
                <Text accessibilityRole="header" style={[styles.title, textDir(rtl)]}>
                  {t("share.edit.title")}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ disabled: !changed }}
                  disabled={!changed}
                  onPress={() => setDraft(props.initialMessage)}
                  style={({ pressed }) => [styles.reset, (pressed || !changed) && styles.dim]}
                >
                  <Text style={[styles.resetLabel, textDir(rtl)]}>{t("share.edit.reset")}</Text>
                </Pressable>
              </View>
              <FormField
                accessibilityLabel={t("share.edit.message")}
                multiline
                scrollEnabled
                value={draft}
                onChangeText={setDraft}
                style={[styles.input, textDir(props.lang !== "en")]}
              />
              <Text style={[styles.hint, textDir(rtl)]}>
                {t(props.includeBillLink ? "share.edit.withBill" : "share.edit.withoutBill")}
              </Text>
              <View style={[styles.actions, rowDir(rtl)]}>
                <View style={styles.cancel}>
                  <Button label={t("common.cancel")} variant="secondary" onPress={cancel} />
                </View>
                <View style={styles.confirm}>
                  <Button
                    icon="logo-whatsapp"
                    label={t("share.edit.open")}
                    disabled={!draft.trim()}
                    onPress={() => finish(draft.trim())}
                  />
                </View>
              </View>
            </ScrollView>
          </Animated.View>
        </SafeAreaView>
      </KeyboardAvoidingView>
    </ProtectedModal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1 },
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: space.lg },
  card: {
    width: "100%",
    maxWidth: 460,
    flexShrink: 1,
    backgroundColor: colors.bgDefault,
    borderRadius: radius.lg,
    overflow: "hidden",
  },
  content: { padding: space.lg, paddingTop: space.sm },
  header: { alignItems: "center", gap: space.md, marginBottom: space.sm },
  title: { flex: 1, ...typography.title, color: colors.textEmphasis },
  reset: { minHeight: TOUCH_MIN, minWidth: TOUCH_MIN, maxWidth: "45%", justifyContent: "center" },
  resetLabel: { ...typography.label, color: colors.textDefault },
  dim: { opacity: 0.45 },
  input: {
    ...typography.body,
    minHeight: 152,
    maxHeight: 260,
    paddingVertical: space.md,
    textAlignVertical: "top",
  },
  hint: { ...typography.bodySm, color: colors.textSubtle, marginBottom: space.lg },
  actions: { flexWrap: "wrap", gap: space.sm },
  cancel: { flexBasis: 82, flexGrow: 1 },
  confirm: { flexBasis: 176, flexGrow: 2 },
});
