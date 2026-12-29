import { Ionicons } from "@expo/vector-icons";
import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { SessionSnapshot } from "../lib/auth";
import { colors } from "../lib/colors";
import { rowDir, textDir, useIsRTL } from "../lib/direction";
import { editText } from "../lib/edit-text";
import { t } from "../lib/i18n";
import {
  discardPreview,
  previewTallyMedia,
  type MediaDraft,
  type MediaItem,
} from "../lib/tally-media";
import { radius, typography } from "../lib/tokens";
import { mediaText as copy } from "../lib/use-tally-attachments";
import { Button } from "./Button";
import { TallyMediaPreview } from "./TallyMediaPicker";
import { LoadingIndicator } from "./LoadingIndicator";

export function TallyAttachment({
  item,
  vault,
  session,
  disabled,
  onRemove,
}: {
  item: MediaItem;
  vault: string;
  session: SessionSnapshot;
  disabled: boolean;
  onRemove?: () => void;
}) {
  const rtl = useIsRTL();
  const [preview, setPreview] = useState<MediaDraft | null>(null);
  const [retry, setRetry] = useState(0);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let mounted = true;
    let uri: string | undefined;
    setFailed(false);
    setPreview(null);
    void previewTallyMedia(session, vault, item)
      .then((draft) => {
        if (!mounted) {
          discardPreview(draft.uri);
          return;
        }
        uri = draft.uri;
        setPreview(draft);
      })
      .catch(() => {
        if (mounted) setFailed(true);
      });
    return () => {
      mounted = false;
      if (uri) discardPreview(uri);
    };
  }, [vault, session.bindingVersion, item.id, item.local, retry]);
  return (
    <View style={styles.card}>
      <View style={[styles.line, rowDir(rtl)]}>
        <Text style={[styles.hint, styles.flex, textDir(rtl)]}>
          {item.kind === "pdf"
            ? "PDF"
            : item.kind === "image"
              ? copy("Photo", "عکس", "انځور")
              : copy("Voice note", "پیام صوتی", "غږیز پیغام")}
          {item.local ? " · " + copy("On this phone", "در این تلفون", "په دې موبایل کې") : ""}
        </Text>
        {item.can_delete && onRemove && (
          <Pressable
            style={({ pressed }) => [
              styles.remove,
              rowDir(rtl),
              (pressed || disabled) && styles.dim,
            ]}
            accessibilityRole="button"
            accessibilityState={{ disabled }}
            disabled={disabled}
            onPress={onRemove}
          >
            <Ionicons name="trash-outline" color={colors.danger} size={16} />
            <Text style={styles.removeText}>{editText("delete")}</Text>
          </Pressable>
        )}
      </View>
      {preview ? (
        <TallyMediaPreview media={preview} />
      ) : failed ? (
        <Button
          variant="secondary"
          label={t("common.retry")}
          onPress={() => setRetry((n) => n + 1)}
        />
      ) : (
        <LoadingIndicator />
      )}
    </View>
  );
}
const styles = StyleSheet.create({
  flex: { flex: 1 },
  line: { alignItems: "center", gap: 10 },

  hint: { ...typography.bodySm, color: colors.textSubtle },
  card: {
    gap: 6,
    backgroundColor: colors.bgMuted,
    borderRadius: radius.lg,
    paddingHorizontal: 16,
    paddingBottom: 16,
    paddingTop: 4,
  },
  remove: { minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center", gap: 6 },
  removeText: { ...typography.labelBold, color: colors.danger },
  dim: { opacity: 0.5 },
});
