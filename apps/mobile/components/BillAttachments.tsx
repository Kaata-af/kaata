import { Ionicons } from "@expo/vector-icons";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { colors } from "../lib/colors";
import { getSessionAccountIdSync, onAccountIdentityChanged } from "../lib/db-tx";
import { rowDir, textDir, useIsRTL } from "../lib/direction";
import { t } from "../lib/i18n";
import {
  mediaTargetKey,
  removeTallyMedia,
  retryTallyMedia,
  type MediaDraft,
  type MediaItem,
} from "../lib/tally-media";
import { discardDraft } from "../lib/tally-media-capture";
import { space, TOUCH_MIN, typography } from "../lib/tokens";
import { mediaText as copy, useMediaCatalog } from "../lib/use-tally-attachments";
import { Button } from "./Button";
import { ConfirmDialog } from "./ConfirmDialog";
import { TallyAttachment } from "./TallyAttachment";
import { TallyMediaPicker, useMediaFilePicker } from "./TallyMediaPicker";
import { LoadingIndicator } from "./LoadingIndicator";

// Keep picker files out of the bill payload, even when the extra controls are
// collapsed. A successful sale already has its own copy inside the DB.
export function useBillAttachments(vault: string, id?: string) {
  const account = useSyncExternalStore(
    onAccountIdentityChanged,
    getSessionAccountIdSync,
    getSessionAccountIdSync,
  );
  const key = JSON.stringify([vault, account, id]);
  const [value, setValue] = useState({ key, drafts: [] as MediaDraft[] });
  const files = useRef(value);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (files.current.key !== key) {
      files.current = { key, drafts: [] };
      setValue(files.current);
      setBusy(false);
    }
    return () => {
      for (const draft of files.current.drafts) discardDraft(draft.uri);
    };
  }, [key]);
  const drafts = value.key === key ? value.drafts : [];
  function onChange(next: MediaDraft[]) {
    files.current = { key, drafts: next };
    setValue(files.current);
  }
  const filePicker = useMediaFilePicker({ drafts, onChange, onBusyChange: setBusy }, key);
  return {
    vault,
    id,
    key,
    busy,
    setBusy,
    drafts,
    onChange,
    filePicker,
  };
}

function useSaved(vault: string, id?: string) {
  const target = id ? { scope: "bill" as const, entry_id: id } : null;
  const { catalog, reload } = useMediaCatalog(target ? vault : null, target ? [target] : []);
  const access = target ? catalog?.get(mediaTargetKey(target)) : undefined;
  return { vault, target, access, reload, loading: !!target && !catalog };
}

type Editor = ReturnType<typeof useBillAttachments>;

export function BillAttachments({ media, disabled }: { media: Editor; disabled: boolean }) {
  const saved = useSaved(media.vault, media.id);
  const items = saved.access?.items ?? [];
  const imageCount = items.filter((item) => item.kind === "image").length;
  const voiceCount = items.filter((item) => item.kind === "voice").length;
  const allowPdf = !items.some((item) => item.kind === "pdf");
  const full = !allowPdf && imageCount >= 4 && voiceCount > 0;
  return (
    <View style={s.group}>
      <Saved key={"saved:" + media.key} saved={saved} editor={media} disabled={disabled} />
      {(!full || !!media.drafts.length) && (
        <TallyMediaPicker
          key={"picker:" + media.key}
          billBook
          filePicker={media.filePicker}
          imageCount={imageCount}
          voiceCount={voiceCount}
          allowPdf={allowPdf}
          disabled={disabled || media.busy || saved.loading}
          drafts={media.drafts}
          onChange={media.onChange}
          onBusyChange={media.setBusy}
        />
      )}
    </View>
  );
}

export function BillAttachmentList({ vault, id }: { vault: string; id: string }) {
  const saved = useSaved(vault, id);
  return <Saved key={vault + id} saved={saved} />;
}

// Query only metadata when opening a receipt. A tap expands the files and
// downloads private previews. Neither the printed receipt nor its share link
// ever receives these URIs.
function Saved({
  saved,
  editor,
  disabled,
}: {
  saved: ReturnType<typeof useSaved>;
  editor?: Editor;
  disabled?: boolean;
}) {
  const { access, target, vault, reload } = saved;
  const rtl = useIsRTL();
  const [expanded, setExpanded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [working, setWorking] = useState(false);
  const [remove, setRemove] = useState<MediaItem>();
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  if (!target) return null;
  if (saved.loading) return <LoadingIndicator color={colors.textSubtle} />;
  if (!access?.items.length) return null;
  const local = access.items.some((item) => !!item.local);
  const blocked = access.items.some((item) => item.local === "blocked");
  const busy = disabled || working || editor?.busy;
  async function perform(work: () => Promise<void>) {
    if (busy) return;
    setWorking(true);
    setFailed(false);
    editor?.setBusy(true);
    try {
      await work();
    } catch {
      if (active.current) setFailed(true);
    } finally {
      if (active.current) {
        setWorking(false);
        editor?.setBusy(false);
        reload();
      }
    }
  }
  const label = copy("Attachments", "پیوست‌ها", "ضمیمې") + " · " + access.items.length;
  return (
    <View style={s.group}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ expanded }}
        onPress={() => setExpanded(!expanded)}
        style={[s.row, rowDir(rtl)]}
      >
        <Ionicons name="attach" color={colors.textDefault} size={20} />
        <Text style={[s.label, textDir(rtl)]}>{label}</Text>
        {working ? (
          <LoadingIndicator />
        ) : (
          <Ionicons
            name={expanded ? "chevron-up" : "chevron-down"}
            color={colors.textSubtle}
            size={16}
          />
        )}
      </Pressable>
      {local && (
        <Text style={[s.hint, textDir(rtl)]}>
          {blocked
            ? copy(
                "Some files couldn’t upload.",
                "برخی فایل‌ها بارگذاری نشدند.",
                "ځینې فایلونه پورته نه شول.",
              )
            : copy(
                "Files saved on this phone are waiting to upload.",
                "فایل‌های ذخیره‌شده در این تلفن منتظر بارگذاری هستند.",
                "په دې موبایل کې خوندي شوي فایلونه پورته کېدو ته منتظر دي.",
              )}
        </Text>
      )}
      {expanded &&
        access.items.map((item) => (
          <TallyAttachment
            key={item.id + ":" + item.local}
            vault={vault}
            session={access.session}
            item={item}
            disabled={!!busy}
            onRemove={editor ? () => setRemove(item) : undefined}
          />
        ))}
      {failed && (
        <Text accessibilityRole="alert" style={[s.hint, textDir(rtl)]}>
          {copy(
            "Check your connection and try again.",
            "اتصال خود را بررسی کنید و دوباره تلاش کنید.",
            "خپله اړیکه وګورئ او بیا هڅه وکړئ.",
          )}
        </Text>
      )}
      {blocked && access.session.jwt && (
        <Button
          label={t("common.retry")}
          variant="secondary"
          disabled={busy}
          onPress={() => void perform(() => retryTallyMedia(access.session, vault, target))}
        />
      )}
      {remove && (
        <ConfirmDialog
          visible
          destructive
          title={copy("Remove attachment?", "پیوست حذف شود؟", "ضمیمه لرې کړئ؟")}
          description={copy(
            "This immediately removes the file for everyone with access to the bill.",
            "این فایل فوراً برای همه از بیل حذف می‌شود.",
            "فایل سمدستي د ټولو لپاره له بل څخه لرې کېږي.",
          )}
          confirmLabel={t("common.remove")}
          onCancel={() => setRemove(undefined)}
          onConfirm={() => {
            setRemove(undefined);
            void perform(() => removeTallyMedia(access.session, vault, remove));
          }}
        />
      )}
    </View>
  );
}

const s = StyleSheet.create({
  group: { gap: space.sm },
  row: { minHeight: TOUCH_MIN, alignItems: "center", gap: space.sm },
  label: { ...typography.label, color: colors.textDefault, flex: 1 },
  hint: { ...typography.bodySm, color: colors.textSubtle },
});
