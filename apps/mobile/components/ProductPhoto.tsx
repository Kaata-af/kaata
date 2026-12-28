import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { Image, Keyboard, Pressable, StyleSheet, Text, View } from "react-native";
import { captureCurrentSession } from "../lib/auth";
import { colors } from "../lib/colors";
import { getSessionAccountIdSync } from "../lib/db-tx";
import { rowDir, textDir, useIsRTL } from "../lib/direction";
import { editText } from "../lib/edit-text";
import { getLocale, t } from "../lib/i18n";
import { inventoryCopy } from "../lib/inventory-copy";
import { productPhoto, productPhotoDenied, productPreview } from "../lib/product-photos";
import {
  discardPreview,
  onMediaChanged,
  removeTallyMedia,
  retryTallyMedia,
  type MediaDraft,
  type MediaItem,
} from "../lib/tally-media";
import { discardDraft } from "../lib/tally-media-capture";
import { stockCopy } from "../lib/stock-copy";
import { radius, space, TOUCH_MIN, typography } from "../lib/tokens";
import { BottomSheet } from "./BottomSheet";
import { ConfirmDialog } from "./ConfirmDialog";
import type { Inventory } from "./InventoryControls";
import { mediaFailure, PhotoPreview, useMediaFilePicker } from "./TallyMediaPicker";

type Snapshot = { key: string; item?: MediaItem; uri?: string; failed?: boolean };

export function useProductImage(inventory: Inventory, id?: string) {
  const vault = inventory.vaultId;
  const key = getSessionAccountIdSync() + ":" + vault + ":" + id;
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const displayed = useRef<Snapshot | undefined>(undefined);
  const refresh = useRef<((force: boolean) => void) | undefined>(undefined);
  const latest = useRef(inventory);
  latest.current = inventory;
  const refreshing = inventory.refreshing;
  const wasRefreshing = useRef(refreshing);
  const ready = inventory.ready;
  useEffect(
    () => () => {
      const previous = displayed.current;
      if (previous?.key !== key) return;
      if (previous.item?.local && previous.uri) discardPreview(previous.uri);
      displayed.current = undefined;
    },
    [key],
  );
  useFocusEffect(
    useCallback(() => {
      if (!vault || !id || !ready) return;
      let active = true;
      let generation = 0;
      const publish = (next: Snapshot) => {
        const previous = displayed.current;
        if (previous?.item?.local && previous.uri && previous.uri !== next.uri)
          discardPreview(previous.uri);
        displayed.current = next;
        setSnapshot(next);
      };
      const load = async (force: boolean) => {
        const request = ++generation;
        const current = () =>
          active &&
          request === generation &&
          vault === latest.current.vaultId &&
          latest.current.isCurrent();
        try {
          const { item, session, uri } = await productPhoto(vault, id, current, {
            force,
            onCached: (cached) => {
              if (current() && displayed.current?.uri !== cached.uri) publish({ key, ...cached });
            },
          });
          if (!current()) return;
          let source = uri;
          if (item && !source) {
            const previous = displayed.current;
            if (
              item.local &&
              previous?.key === key &&
              previous.item?.local &&
              previous.item.id === item.id
            )
              source = previous.uri;
            if (!source) {
              const preview = await productPreview(vault, session, item, current);
              if (!current()) {
                if (item.local) discardPreview(preview.uri);
                return;
              }
              source = preview.uri;
            }
          }
          publish({ key, item, uri: source });
        } catch (error) {
          if (current()) {
            const previous = displayed.current;
            publish(
              previous?.key === key && !productPhotoDenied(error)
                ? { ...previous, failed: true }
                : { key, failed: true },
            );
          }
        }
      };
      refresh.current = load;
      void load(false);
      const unsubscribe = onMediaChanged((changed) => {
        if (changed === vault) void load(true);
      });
      return () => {
        active = false;
        refresh.current = undefined;
        unsubscribe();
      };
    }, [vault, id, key, ready]),
  );
  useEffect(() => {
    if (wasRefreshing.current && !refreshing) refresh.current?.(true);
    wasRefreshing.current = refreshing;
  }, [refreshing]);
  return {
    ...((ready && snapshot?.key === key && inventory.isCurrent() && snapshot) || {}),
    retry: () => refresh.current?.(true),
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
  const [choosing, setChoosing] = useState(false);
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
  const removeLabel = draft || item?.local ? copy.cancelPhoto : editText("delete");
  const remove = () => {
    if (draft) stage(undefined);
    else if (item) setConfirm(item);
  };
  const notice = picker.error ? (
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
  ) : null;
  const question = (
    <ConfirmDialog
      visible={!!confirm}
      title={confirm?.local ? copy.cancelPhoto : editText("askDeletePhoto")}
      description={confirm?.local ? undefined : copy.photoConfirm}
      destructive
      confirmLabel={confirm?.local ? copy.cancelPhoto : editText("delete")}
      cancelLabel={editText("keep")}
      onCancel={() => setConfirm(undefined)}
      onConfirm={() => {
        setConfirm(undefined);
        if (confirm && confirm.id === item?.id) void changeSaved(confirm, true);
      }}
    />
  );
  // One square beside the name. What can be done with the photo waits behind it.
  const tile = (
    <>
      <Pressable
        testID="product-photo"
        accessibilityRole="button"
        accessibilityLabel={copy.photo}
        accessibilityState={{ disabled: locked, busy }}
        disabled={locked}
        onPress={() => {
          Keyboard.dismiss();
          setChoosing(true);
        }}
        style={({ pressed }) => [s.tile, pressed && s.pressed]}
      >
        {uri ? (
          <Image accessible={false} source={{ uri }} style={s.tileImage} />
        ) : (
          <>
            <Ionicons name="camera-outline" size={22} color={colors.textDefault} />
            <Text maxFontSizeMultiplier={1.3} style={s.hint}>
              {stockCopy[getLocale()].photo}
            </Text>
          </>
        )}
      </Pressable>
      <BottomSheet
        visible={choosing && !locked}
        title={copy.photo}
        actions={[
          { label: copy.camera, icon: "camera-outline", onPress: () => pick(true) },
          { label: copy.gallery, icon: "images-outline", onPress: () => pick(false) },
          ...(draft || item?.can_delete
            ? [
                {
                  label: removeLabel,
                  icon: draft || item?.local ? ("close" as const) : ("trash-outline" as const),
                  destructive: !draft && !item?.local,
                  onPress: remove,
                },
              ]
            : []),
        ]}
        onDismiss={() => setChoosing(false)}
      />
      {question}
    </>
  );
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
            accessibilityLabel={removeLabel}
            style={s.remove}
            disabled={locked}
            onPress={remove}
          >
            <Ionicons
              name={draft || item?.local ? "close" : "trash-outline"}
              size={20}
              color={colors.textSubtle}
            />
          </Pressable>
        )}
      </View>
      {notice}
      {question}
    </View>
  );
  return { draft, busy, tile, notice, controls };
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
  tile: {
    width: 76,
    minHeight: 72,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.borderDefault,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  tileImage: { width: 76, height: 72, backgroundColor: colors.bgSubtle },
  pressed: { backgroundColor: colors.bgMuted },
  status: {
    position: "absolute",
    right: -3,
    bottom: -3,
    backgroundColor: colors.bgDefault,
    padding: 2,
    borderRadius: 10,
  },
});
