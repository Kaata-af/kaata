import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { Image, Keyboard, Pressable, StyleSheet, Text, View } from "react-native";
import { captureCurrentSession } from "../lib/auth";
import { colors } from "../lib/colors";
import { getSessionAccountIdSync } from "../lib/db-tx";
import { rowDir, textDir, useIsRTL } from "../lib/direction";
import { getLocale, t } from "../lib/i18n";
import { inventoryCopy } from "../lib/inventory-copy";
import { productPhoto, productPreview } from "../lib/product-photos";
import {
  discardPreview,
  onMediaChanged,
  removeTallyMedia,
  retryTallyMedia,
  type MediaDraft,
  type MediaItem,
} from "../lib/tally-media";
import { discardDraft } from "../lib/tally-media-capture";
import { radius, space, TOUCH_MIN, typography } from "../lib/tokens";
import { ConfirmDialog } from "./ConfirmDialog";
import type { Inventory } from "./InventoryControls";
import { mediaFailure, PhotoPreview, useMediaFilePicker } from "./TallyMediaPicker";

type Snapshot = { key: string; item?: MediaItem; uri?: string; failed?: boolean };

function useProductImage(inventory: Inventory, id?: string) {
  const vault = inventory.vaultId;
  const key = getSessionAccountIdSync() + ":" + vault + ":" + id;
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [revision, reload] = useState(0);
  const latest = useRef(inventory);
  latest.current = inventory;
  const refreshing = inventory.refreshing;
  const ready = inventory.ready;
  useFocusEffect(
    useCallback(() => {
      if (!vault || !id || !ready) return;
      let active = true;
      let generation = 0;
      let preview: MediaDraft | undefined;
      const load = async () => {
        const request = ++generation;
        const current = () =>
          active &&
          request === generation &&
          vault === latest.current.vaultId &&
          latest.current.isCurrent();
        try {
          const { item, session } = await productPhoto(vault, id, current);
          if (!current()) return;
          if (item?.id !== preview?.id) {
            const replacement = item
              ? await productPreview(vault, session, item, current)
              : undefined;
            if (!current()) {
              if (replacement) discardPreview(replacement.uri);
              return;
            }
            if (preview) discardPreview(preview.uri);
            preview = replacement;
          }
          setSnapshot({ key, item, uri: preview?.uri });
        } catch {
          if (current()) setSnapshot({ key, failed: true });
        }
      };
      if (!refreshing) void load();
      const unsubscribe = onMediaChanged((changed) => {
        if (changed === vault) void load();
      });
      return () => {
        active = false;
        unsubscribe();
        if (preview) discardPreview(preview.uri);
        setSnapshot(undefined);
      };
    }, [vault, id, key, ready, refreshing, revision]),
  );
  return {
    ...((ready && snapshot?.key === key && snapshot) || {}),
    retry: () => reload((v) => v + 1),
  };
}

export function ProductThumbnail({
  inventory,
  id,
  detail,
  onAdd,
}: {
  inventory: Inventory;
  id: string;
  detail?: boolean;
  onAdd?: () => void;
}) {
  const { uri, item, failed } = useProductImage(inventory, id);
  if (!uri) {
    if (detail && onAdd)
      return (
        <Pressable
          style={s.placeholder}
          accessibilityLabel={inventoryCopy[getLocale()].photo}
          accessibilityRole="button"
          onPress={onAdd}
        >
          <Ionicons
            name={failed ? "image-outline" : "camera-outline"}
            size={26}
            color={colors.textSubtle}
          />
        </Pressable>
      );
    return (
      <View style={[s.thumb, s.center]}>
        <Ionicons name="cube-outline" size={22} color={colors.textMuted} />
      </View>
    );
  }
  return (
    <View>
      {detail ? (
        <PhotoPreview uri={uri} />
      ) : (
        <Image accessible={false} source={{ uri }} style={s.thumb} />
      )}
      {item?.local && (
        <View pointerEvents="none" style={s.status}>
          <Ionicons
            name={item.local === "blocked" ? "alert-circle" : "time-outline"}
            size={15}
            color={colors.textEmphasis}
          />
        </View>
      )}
    </View>
  );
}

// The draft owner lives above ProtectedModal. Opening the system camera
// can temporarily unmount the contents of that modal while Kaata locks.
export function useProductPhotoEditor(
  inventory: Inventory,
  id: string | undefined,
  disabled: boolean,
) {
  const saved = useProductImage(inventory, id);
  const [staged, stage] = useState<{ key: string; file: MediaDraft }>();
  const [changing, setChanging] = useState(false);
  const [confirm, setConfirm] = useState<MediaItem>();
  const [failed, setFailed] = useState(false);
  const active = useRef(false);
  const copy = inventoryCopy[getLocale()];
  const rtl = useIsRTL();
  const row = rowDir(rtl),
    dir = textDir(rtl);
  const vault = inventory.vaultId;
  const key = getSessionAccountIdSync() + ":" + vault + ":" + id;
  const draft = staged?.key === key ? staged.file : undefined;
  useEffect(() => {
    setFailed(false);
    setConfirm(undefined);
    setChanging(false);
    stage(undefined);
  }, [key]);
  const picker = useMediaFilePicker(
    {
      drafts: [],
      onBusyChange: setChanging,
      onChange: ([next]) => {
        if (next && inventory.canManage && inventory.isCurrent()) {
          setFailed(false);
          stage({ key, file: next });
        } else if (next) discardDraft(next.uri);
      },
    },
    key,
    768,
  );
  useEffect(
    () => () => {
      if (draft) discardDraft(draft.uri);
    },
    [draft],
  );
  const busy = changing || !!confirm;
  const locked = busy || disabled || !inventory.canManage;
  const changeSaved = async (item: MediaItem, remove: boolean) => {
    if (active.current || !vault || !inventory.canManage || !inventory.isCurrent()) return;
    active.current = true;
    setChanging(true);
    setFailed(false);
    try {
      const session = await captureCurrentSession();
      if (!inventory.isCurrent()) return;
      if (remove) await removeTallyMedia(session, vault, item);
      else await retryTallyMedia(session, vault, item);
      saved.retry();
    } catch {
      setFailed(true);
    } finally {
      active.current = false;
      setChanging(false);
    }
  };
  const pick = (camera: boolean) => {
    if (locked || !inventory.isCurrent()) return;
    Keyboard.dismiss();
    setFailed(false);
    void picker.select(camera ? "camera" : "library", 1);
  };
  const uri = draft?.uri ?? saved.uri;
  const item = saved.item;
  const problem = !draft && (failed || saved.failed || item?.local === "blocked");
  const controls = (
    <View style={s.editor}>
      <View style={[s.line, row]}>
        {uri ? (
          <PhotoPreview uri={uri} />
        ) : (
          <Pressable
            style={s.placeholder}
            onPress={() => pick(false)}
            disabled={locked}
            accessibilityRole="button"
            accessibilityLabel={copy.photo}
          >
            <Ionicons name="image-outline" size={27} color={colors.textSubtle} />
          </Pressable>
        )}
        <View style={s.grow}>
          <Text style={[s.label, dir]}>{copy.photo}</Text>
          <View style={[s.actions, row]}>
            {(
              [
                ["camera", "camera-outline"],
                ["gallery", "images-outline"],
              ] as const
            ).map(([key, icon]) => (
              <Pressable
                key={key}
                testID={"product-photo-" + key}
                accessibilityRole="button"
                disabled={locked}
                style={[s.action, row]}
                onPress={() => pick(key === "camera")}
              >
                <Ionicons name={icon} size={18} color={colors.textEmphasis} />
                <Text style={s.link}>{copy[key]}</Text>
              </Pressable>
            ))}
          </View>
        </View>
        {(draft || item?.can_delete) && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={draft || item?.local ? copy.cancelPhoto : copy.removePhoto}
            style={s.remove}
            disabled={locked}
            onPress={() => {
              if (draft) stage(undefined);
              else if (item) setConfirm(item);
            }}
          >
            <Ionicons
              name={draft || item?.local ? "close" : "trash-outline"}
              size={20}
              color={colors.textSubtle}
            />
          </Pressable>
        )}
      </View>
      {picker.error ? (
        <Text accessibilityLiveRegion="polite" style={[s.hint, dir]}>
          {mediaFailure(picker.error)}
        </Text>
      ) : problem || (!draft && item?.local) ? (
        <Pressable
          style={[s.line, row]}
          accessibilityRole="button"
          disabled={locked}
          onPress={() => {
            setFailed(false);
            if (item?.local) void changeSaved(item, false);
            else saved.retry();
          }}
        >
          <Text style={[s.hint, dir]}>{problem ? copy.photoFailed : copy.photoPending}</Text>
          <Text style={s.link}>{t("common.retry")}</Text>
        </Pressable>
      ) : null}
      <ConfirmDialog
        visible={!!confirm}
        title={confirm?.local ? copy.cancelPhoto : copy.removePhoto}
        description={confirm?.local ? undefined : copy.photoConfirm}
        destructive
        confirmLabel={confirm?.local ? copy.cancelPhoto : copy.removePhoto}
        onCancel={() => setConfirm(undefined)}
        onConfirm={() => {
          setConfirm(undefined);
          if (confirm && confirm.id === item?.id) void changeSaved(confirm, true);
        }}
      />
    </View>
  );
  return { draft, busy, controls };
}

const s = StyleSheet.create({
  editor: { marginBottom: space.lg },
  line: { alignItems: "center", gap: space.md },
  grow: { flex: 1, minWidth: 0 },
  actions: { gap: space.md, flexWrap: "wrap" },
  action: { minHeight: TOUCH_MIN, gap: 5, alignItems: "center" },
  remove: { height: TOUCH_MIN, width: TOUCH_MIN, alignItems: "center", justifyContent: "center" },
  label: { ...typography.labelBold, color: colors.textEmphasis },
  link: { ...typography.label, color: colors.textEmphasis },
  hint: { ...typography.bodySm, flexShrink: 1, color: colors.textSubtle },
  thumb: { width: 46, height: 46, borderRadius: radius.md, backgroundColor: colors.bgSubtle },
  center: { alignItems: "center", justifyContent: "center" },
  placeholder: {
    width: 64,
    height: 64,
    borderRadius: radius.md,
    backgroundColor: colors.bgSubtle,
    borderWidth: 1,
    borderStyle: "dashed",
    borderColor: colors.borderDefault,
    alignItems: "center",
    justifyContent: "center",
  },
  status: {
    position: "absolute",
    right: -3,
    bottom: -3,
    backgroundColor: colors.bgDefault,
    padding: 2,
    borderRadius: 10,
  },
});
