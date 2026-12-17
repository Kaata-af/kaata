import { Ionicons } from "@expo/vector-icons";
import { useIsFocused, useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Button } from "../../../components/Button";
import { ConfirmDialog } from "../../../components/ConfirmDialog";
import { ScreenHeader } from "../../../components/SettingsScreen";
import { TallyMediaPicker, TallyMediaPreview } from "../../../components/TallyMediaPicker";
import type { SessionSnapshot } from "../../../lib/auth";
import { colors } from "../../../lib/colors";
import {
  getAccountIdSync,
  getActiveVaultIdSyncMaybe,
  getLimitedState,
  getSessionAccountIdSync,
  onAccountIdentityChanged,
  onLimitedAccessChanged,
} from "../../../lib/db-tx";
import { rowDir, textDir, useIsRTL } from "../../../lib/direction";
import { t } from "../../../lib/i18n";
import { usePro } from "../../../lib/pro";
import { proCopy } from "../../../lib/pro-copy";
import { discardDraft } from "../../../lib/tally-media-capture";
import {
  addTallyMedia,
  discardPreview,
  mediaTargetKey,
  MediaError,
  previewTallyMedia,
  removeTallyMedia,
  retryTallyMedia,
  type MediaDraft,
  type MediaItem,
  type MediaTarget,
} from "../../../lib/tally-media";
import { radius, typography } from "../../../lib/tokens";
import { mediaText as copy, useMediaCatalog } from "../../../lib/use-tally-attachments";

export default function AttachmentsScreen() {
  const { vaultId, id, scope } = useLocalSearchParams<{
    vaultId: string;
    id: string;
    scope: string;
  }>();
  const account = useSyncExternalStore(
    onAccountIdentityChanged,
    getSessionAccountIdSync,
    getSessionAccountIdSync,
  );
  const access = useSyncExternalStore(onLimitedAccessChanged, getLimitedState, getLimitedState);
  const focused = useIsFocused();
  const router = useRouter();
  const rtl = useIsRTL();
  const restricted = access.books.find((b) => b.id === vaultId && b.owner === account && b.active);
  const valid =
    !!id &&
    !!vaultId &&
    (scope === "private" || scope === "shared") &&
    (getActiveVaultIdSyncMaybe() === vaultId || (!!restricted && scope === "private"));
  const key = JSON.stringify([account, getAccountIdSync(), vaultId, id, scope, restricted?.policy]);
  return (
    <SafeAreaView style={styles.fill}>
      <ScreenHeader
        title={copy("Attachments", "پیوست‌ها", "ضمیمې")}
        isRTL={rtl}
        onBack={() => router.back()}
      />
      {valid && focused ? (
        <Editor
          key={key}
          vault={vaultId}
          target={{ entry_id: id, scope: scope === "shared" ? "shared" : "private" }}
        />
      ) : null}
    </SafeAreaView>
  );
}

function Editor({ vault, target }: { vault: string; target: MediaTarget }) {
  const pro = usePro();
  const router = useRouter();
  const rtl = useIsRTL();
  const { catalog, reload } = useMediaCatalog(vault, [target]);
  const access = catalog?.get(mediaTargetKey(target));
  const [drafts, setDrafts] = useState<MediaDraft[]>([]);
  const [working, setWorking] = useState(false);
  const [recording, setRecording] = useState(false);
  const [removing, setRemoving] = useState<MediaItem | null>(null);
  const [error, setError] = useState("");
  const active = useRef(true);
  const pending = useRef(false);
  const remaining = useRef(drafts);
  remaining.current = drafts;
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      for (const file of remaining.current) discardDraft(file.uri);
    };
  }, []);
  const busy = working || recording;
  const files = access?.items ?? [];
  const existing = files.filter((item) => !drafts.some((d) => d.id === item.id));
  const local = existing.some((item) => item.local);
  const blocked = existing.some((item) => item.local === "blocked");
  const allowPdf = !!access?.supportsPdf && !existing.some((item) => item.kind === "pdf");
  const full =
    !allowPdf &&
    existing.filter((item) => item.kind === "image").length >= 4 &&
    existing.some((item) => item.kind === "voice");
  const dir = textDir(rtl);
  async function perform(work: () => Promise<void>) {
    if (pending.current || recording) return;
    pending.current = true;
    setWorking(true);
    setError("");
    try {
      await work();
    } catch (e) {
      if (active.current)
        setError(
          e instanceof MediaError && [409, 413, 415, 507].includes(e.status)
            ? copy(
                "This file couldn’t be saved. Check its size, format and the attachment limit.",
                "این فایل ذخیره نشد. اندازه، نوع و شمار پیوست‌ها را بررسی کنید.",
                "دا فایل خوندي نه شو. اندازه، بڼه او د ضمیمو شمېر وګورئ.",
              )
            : copy(
                "Couldn’t complete this change. Check your connection and access, then retry.",
                "تغییر انجام نشد. اتصال و دسترسی خود را بررسی و دوباره تلاش کنید.",
                "بدلون ترسره نه شو. اړیکه او لاسرسی وګورئ او بیا هڅه وکړئ.",
              ),
        );
    } finally {
      pending.current = false;
      if (active.current) {
        setWorking(false);
        reload();
      }
    }
  }
  if (!catalog) return <ActivityIndicator style={styles.loader} />;
  return (
    <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
      <View style={[styles.line, rowDir(rtl)]}>
        <Ionicons
          name={target.scope === "shared" ? "people-outline" : "lock-closed-outline"}
          size={19}
          color={colors.textSubtle}
        />
        <Text style={[styles.hint, dir, styles.flex]}>
          {target.scope === "shared"
            ? copy(
                "Both sides of this shared tally can see these files.",
                "هر دو طرف این حساب مشترک این فایل‌ها را می‌بینند.",
                "د دې شریک حساب دواړه خواوې دا فایلونه لیدلی شي.",
              )
            : copy(
                "Members who can see this tally can open its files.",
                "اعضایی که این ثبت را می‌بینند، به فایل‌های آن دسترسی دارند.",
                "هغه غړي چې دا ثبت لیدلی شي، فایلونه یې پرانیستلی شي.",
              )}{" "}
          {t("share.media.audience")}
        </Text>
      </View>
      {access &&
        existing.map((item) => (
          <Attachment
            key={item.id + ":" + String(item.local)}
            item={item}
            vault={vault}
            session={access.session}
            disabled={busy}
            onRemove={() => setRemoving(item)}
          />
        ))}
      {!!error && (
        <Text style={[styles.hint, dir]} accessibilityLiveRegion="polite">
          {error}
        </Text>
      )}
      {!access || access.offline ? (
        <View style={styles.section}>
          <Text style={[styles.hint, dir]}>
            {copy(
              "Connect and sign in to check for files on other devices.",
              "برای دیدن فایل‌های دستگاه‌های دیگر، به اینترنت وصل شوید و وارد حساب شوید.",
              "د نورو وسیلو فایلونو لپاره انټرنېټ سره وصل شئ او خپل حساب ته ننوځئ.",
            )}
          </Text>
          <Button label={t("common.retry")} variant="secondary" onPress={reload} disabled={busy} />
        </View>
      ) : local ? (
        <View style={styles.section}>
          <Text style={[styles.hint, dir]}>
            {blocked
              ? copy(
                  "Some files couldn’t upload. They are still on this phone.",
                  "برخی فایل‌ها بارگذاری نشدند و هنوز در این تلفن هستند.",
                  "ځینې فایلونه پورته نه شول. لا هم په دې موبایل کې دي.",
                )
              : copy(
                  "Files on this phone will upload once the tally syncs.",
                  "پس از همگام‌سازی ثبت، فایل‌های این تلفن بارگذاری می‌شوند.",
                  "له همغږۍ وروسته به د دې موبایل فایلونه پورته شي.",
                )}
          </Text>
          <Button
            label={pro.active ? t("common.retry") : proCopy().title}
            variant="secondary"
            disabled={busy || !pro.ready}
            loading={working}
            onPress={() =>
              pro.active
                ? void perform(() => retryTallyMedia(access.session, vault, target))
                : router.push("/pro")
            }
          />
        </View>
      ) : null}
      {access && !access.writable && !access.offline && !existing.length && (
        <Text style={[styles.hint, dir]}>
          {copy("No files available.", "فایلی در دسترس نیست.", "هیڅ فایل نشته.")}
        </Text>
      )}
      {access && ((access.writable && !full) || drafts.length > 0) ? (
        <View style={styles.section}>
          <TallyMediaPicker
            drafts={drafts}
            onChange={setDrafts}
            disabled={working}
            onBusyChange={setRecording}
            imageCount={existing.filter((item) => item.kind === "image").length}
            voiceCount={existing.filter((item) => item.kind === "voice").length}
            allowPdf={allowPdf}
            shared={target.scope === "shared"}
          />
          {drafts.length > 0 && pro.active && (
            <Button
              label={copy("Save attachments", "ذخیرهٔ پیوست‌ها", "ضمیمې خوندي کړئ")}
              loading={working}
              disabled={
                busy || !access.writable || (drafts.some((d) => d.kind === "pdf") && !allowPdf)
              }
              onPress={() =>
                void perform(async () => {
                  for (const draft of drafts) {
                    if (!active.current) return;
                    await addTallyMedia(access.session, vault, target, draft);
                    discardDraft(draft.uri);
                    if (active.current) setDrafts((prev) => prev.filter((d) => d.id !== draft.id));
                  }
                })
              }
            />
          )}
        </View>
      ) : null}
      <ConfirmDialog
        visible={!!removing}
        title={copy("Remove attachment?", "پیوست حذف شود؟", "ضمیمه لرې کړئ؟")}
        description={
          removing?.kind === "pdf"
            ? copy(
                "This removes the PDF from the tally for everyone.",
                "فایل PDF از این ثبت برای همه حذف می‌شود.",
                "د PDF فایل د ټولو لپاره له دې ثبت څخه لرې کېږي.",
              )
            : copy(
                "This removes the file from the tally for everyone. Copies on bills already shared stay available.",
                "فایل از این ثبت برای همه حذف می‌شود. نسخه‌های آن در بیل‌های قبلاً فرستاده‌شده باقی می‌مانند.",
                "فایل د ټولو لپاره له دې ثبت څخه لرې کېږي. په پخوا لېږل شویو بلونو کې یې کاپۍ پاتې کېږي.",
              )
        }
        confirmLabel={t("common.remove")}
        destructive
        onCancel={() => setRemoving(null)}
        onConfirm={() => {
          setRemoving(null);
          if (access && removing)
            void perform(() => removeTallyMedia(access.session, vault, removing));
        }}
      />
    </ScrollView>
  );
}

function Attachment({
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
  onRemove: () => void;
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
          {item.local ? " · " + copy("On this phone", "در این تلفن", "په دې موبایل کې") : ""}
        </Text>
        {item.can_delete && (
          <Pressable
            style={styles.remove}
            accessibilityRole="button"
            accessibilityLabel={t("common.remove")}
            disabled={disabled}
            onPress={onRemove}
          >
            <Ionicons name="trash-outline" color={colors.textSubtle} size={20} />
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
        <ActivityIndicator />
      )}
    </View>
  );
}
const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: colors.bgDefault },
  loader: { marginTop: 40 },
  body: { padding: 18, gap: 16 },
  flex: { flex: 1 },
  line: { alignItems: "center", gap: 10 },
  section: { gap: 12 },
  hint: { ...typography.bodySm, color: colors.textSubtle },
  card: {
    gap: 6,
    backgroundColor: colors.bgMuted,
    borderRadius: radius.lg,
    paddingHorizontal: 16,
    paddingBottom: 16,
    paddingTop: 4,
  },
  remove: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
});
