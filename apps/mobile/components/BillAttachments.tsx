import { Ionicons } from "@expo/vector-icons";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { colors } from "../lib/colors";
import { getSessionAccountIdSync, onAccountIdentityChanged } from "../lib/db-tx";
import { rowDir, textDir, useIsRTL } from "../lib/direction";
import { editText } from "../lib/edit-text";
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
  const saved = useBillFiles(vault, id);
  return {
    key,
    busy,
    setBusy,
    drafts,
    onChange,
    filePicker,
    saved,
    /** Photos, voice notes and files of the saved bill, as far as they are known. */
    savedCount: saved.count,
  };
}

/** The files of a saved bill. */
export function useBillFiles(vault: string, id?: string) {
  const target = id ? { scope: "bill" as const, entry_id: id } : null;
  const { catalog, reload } = useMediaCatalog(target ? vault : null, target ? [target] : []);
  const access = target ? catalog?.get(mediaTargetKey(target)) : undefined;
  const count = access?.items.length ?? 0;
  return { vault, target, access, reload, count, loading: !!target && !catalog };
}

type Files = ReturnType<typeof useBillFiles>;
type Editor = ReturnType<typeof useBillAttachments>;

export function BillAttachments({ media, disabled }: { media: Editor; disabled: boolean }) {
  const { saved } = media;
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

/** The last thing on a receipt, with its line kept free: what arrives late moves
 *  nothing. */
export function BillAttachmentList({ files }: { files: Files }) {
  return (
    <View style={s.late}>
      <Saved key={files.target?.entry_id} saved={files} />
    </View>
  );
}

// Query only metadata when opening a receipt. A tap expands the files and
// downloads private previews. Neither the printed receipt nor its share link
// ever receives these URIs.
function Saved({
  saved,
  editor,
  disabled,
}: {
  saved: Files;
  editor?: Editor;
  disabled?: boolean;
}) {
  const { access, target, vault, reload } = saved;
  const rtl = useIsRTL();
  const [expanded, setExpanded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [working, setWorking] = useState(false);
  const [remove, setRemove] = useState<MediaItem>();
  const word = copy("Attachments", "پیوست‌ها", "ضمیمې");
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  if (!target) return null;
  if (!access?.items.length)
    // The form keeps the line, so the fields under it stay where they are.
    return editor ? (
      <View style={[s.row, rowDir(rtl)]}>
        <Ionicons name="attach" color={colors.textSubtle} size={20} />
        <Text style={[s.label, s.none, textDir(rtl)]}>{word}</Text>
      </View>
    ) : null;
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
  const label = word + " · " + access.items.length;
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
                "Some files were not sent.",
                "بعضی فایل‌ها فرستاده نشد.",
                "ځینې فایلونه ونه لېږل شول.",
              )
            : copy(
                "The files are saved on this phone and not sent yet.",
                "فایل‌ها در این تلفون ذخیره است و هنوز فرستاده نشده است.",
                "فایلونه په دې ټیلیفون کې خوندي دي او لا نه دي لېږل شوي.",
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
            "انترنت خود را ببینید و دوباره امتحان کنید.",
            "خپل انټرنېټ وګورئ او بیا هڅه وکړئ.",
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
          title={
            remove.kind === "image"
              ? editText("askDeletePhoto")
              : copy("Delete this file?", "این فایل حذف شود؟", "دا فایل ړنګ شي؟")
          }
          description={copy(
            "It is gone at once for everyone who can open this bill.",
            "فوراً برای همه از این بل حذف می‌شود.",
            "سمدستي د ټولو لپاره له دې بېل څخه ړنګېږي.",
          )}
          confirmLabel={editText("delete")}
          cancelLabel={editText("keep")}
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
  none: { color: colors.textSubtle },
  late: { minHeight: TOUCH_MIN },
  hint: { ...typography.bodySm, color: colors.textSubtle },
});
