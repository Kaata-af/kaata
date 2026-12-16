import { useEffect, useRef, useState } from "react";
import {
  Animated,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import type { ApprovedBillMedia, BillMediaReview } from "../lib/bill-media";
import { colors } from "../lib/colors";
import { rowDir, textDir, useIsRTL } from "../lib/direction";
import { t, type LocaleCode } from "../lib/i18n";
import { radius, space, TOUCH_MIN, typography } from "../lib/tokens";
import { useOverlayAnimation } from "../lib/use-overlay-animation";
import { Button } from "./Button";
import { FormField } from "./FormField";
import { ProtectedModal } from "./ProtectedModal";
import { SheetBackdrop } from "./SheetBackdrop";

const mediaHints = {
  loading: "share.media.loading",
  failed: "share.media.failed",
  ready: "share.media.permanent",
  pending: "share.media.pending",
  signIn: "share.media.signIn",
} as const;

/** Mounted for one reminder. Neither the text nor the attachment choice persists. */
export function WhatsAppMessageEditor(props: {
  initialMessage: string;
  lang: LocaleCode;
  includeBillLink: boolean;
  loadMedia?: (retryPending: boolean) => Promise<BillMediaReview>;
  onCancel: () => void;
  onConfirm: (message: string, media?: ApprovedBillMedia) => void;
}) {
  const rtl = useIsRTL();
  const { opacity, position: scale } = useOverlayAnimation(true, 0.96, true);
  const [draft, setDraft] = useState(props.initialMessage);
  const loadMedia = props.includeBillLink ? props.loadMedia : undefined;
  const [includeMedia, setIncludeMedia] = useState(true);
  const [media, setMedia] = useState<BillMediaReview | { state: "loading" | "failed" }>(
    loadMedia ? { state: "loading" } : null,
  );
  const [attempt, setAttempt] = useState(0);
  const retryPending = useRef(false);
  useEffect(() => {
    if (!loadMedia) return;
    let active = true;
    void loadMedia(retryPending.current).then(
      (result) => {
        if (active) setMedia(result);
      },
      () => {
        if (active) setMedia({ state: "failed" });
      },
    );
    return () => {
      active = false;
    };
  }, [loadMedia, attempt]);
  const blocked = includeMedia && !!media && media.state !== "ready";
  const mediaLabel =
    media?.state === "ready"
      ? t("share.media.files", { count: media.count })
      : t("share.media.label");
  const changed = draft !== props.initialMessage;
  const finished = useRef(false);
  const finish = (message?: string) => {
    if (finished.current || message === "" || (message !== undefined && blocked)) return;
    finished.current = true;
    Keyboard.dismiss();
    if (message === undefined) props.onCancel();
    else
      props.onConfirm(
        message,
        includeMedia && media?.state === "ready" ? media.approve : undefined,
      );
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
              {media ? (
                <View style={[styles.mediaRow, rowDir(rtl)]}>
                  <Text style={[styles.mediaLabel, textDir(rtl)]}>{mediaLabel}</Text>
                  <Switch
                    testID="whatsapp-bill-media"
                    value={includeMedia}
                    accessibilityLabel={mediaLabel}
                    accessibilityState={{ checked: includeMedia }}
                    onValueChange={setIncludeMedia}
                  />
                </View>
              ) : null}
              <Text style={[styles.hint, textDir(rtl)]} accessibilityLiveRegion="polite">
                {t(
                  !props.includeBillLink
                    ? "share.edit.withoutBill"
                    : media && includeMedia
                      ? mediaHints[media.state]
                      : "share.edit.withBill",
                )}
              </Text>
              {blocked && (media?.state === "pending" || media?.state === "failed") ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    retryPending.current = media.state === "pending";
                    setMedia({ state: "loading" });
                    setAttempt((n) => n + 1);
                  }}
                  style={styles.retry}
                >
                  <Text style={[styles.resetLabel, textDir(rtl)]}>{t("common.retry")}</Text>
                </Pressable>
              ) : null}
              <View style={[styles.actions, rowDir(rtl)]}>
                <View style={styles.cancel}>
                  <Button label={t("common.cancel")} variant="secondary" onPress={cancel} />
                </View>
                <View style={styles.confirm}>
                  <Button
                    icon="logo-whatsapp"
                    label={t("share.edit.open")}
                    disabled={!draft.trim() || blocked}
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
  mediaRow: { alignItems: "center", gap: space.md, minHeight: TOUCH_MIN, marginBottom: space.sm },
  mediaLabel: { flex: 1, ...typography.label, color: colors.textDefault },
  retry: { justifyContent: "center", minHeight: TOUCH_MIN, marginBottom: space.sm },
  actions: { flexWrap: "wrap", gap: space.sm },
  cancel: { flexBasis: 82, flexGrow: 1 },
  confirm: { flexBasis: 176, flexGrow: 2 },
});
