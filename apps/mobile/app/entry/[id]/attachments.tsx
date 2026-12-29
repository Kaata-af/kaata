import { Ionicons } from "@expo/vector-icons";
import { useIsFocused, useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { LoadingIndicator } from "../../../components/LoadingIndicator";
import { Button } from "../../../components/Button";
import { ConfirmDialog } from "../../../components/ConfirmDialog";
import { ScreenHeader } from "../../../components/SettingsScreen";
import { TallyMediaPicker, useMediaFilePicker } from "../../../components/TallyMediaPicker";
import { TallyAttachment } from "../../../components/TallyAttachment";
import { useAppLockPrivacy } from "../../../lib/app-lock-privacy";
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
import { editText } from "../../../lib/edit-text";
import { t } from "../../../lib/i18n";
import { usePro } from "../../../lib/pro";
import { goldCheckoutRoute } from "../../../lib/gold-checkout-intent";
import { proCopy } from "../../../lib/pro-copy";
import { discardDraft } from "../../../lib/tally-media-capture";
import {
  addTallyMedia,
  mediaTargetKey,
  MediaError,
  removeTallyMedia,
  retryTallyMedia,
  type MediaDraft,
  type MediaFailure,
  type MediaItem,
  type MediaTarget,
} from "../../../lib/tally-media";
import { typography } from "../../../lib/tokens";
import { mediaText as copy, useMediaCatalog } from "../../../lib/use-tally-attachments";

function failureText(reason?: MediaFailure | "storage") {
  switch (reason) {
    case 409:
      return copy(
        "The attachment limit has been reached.",
        "شمار پیوست‌ها به حد مجاز رسیده است.",
        "د ضمیمو شمېر ټاکلي حد ته رسېدلی دی.",
      );
    case 413:
      return copy(
        "Choose a file up to 4 MB.",
        "فایلی تا ۴ مگابایت انتخاب کنید.",
        "تر ۴ مېګابایټو پورې فایل وټاکئ.",
      );
    case 415:
      return copy(
        "This file format isn’t supported.",
        "این نوع فایل پشتیبانی نمی‌شود.",
        "د دې ډول فایل ملاتړ نه کېږي.",
      );
    case 403:
      return copy(
        "You don’t have permission to make this change.",
        "اجازهٔ این تغییر را ندارید.",
        "د دې بدلون اجازه نه لرئ.",
      );
    case 404:
      return copy(
        "This tally or file is no longer available.",
        "این ثبت یا فایل دیگر در دسترس نیست.",
        "دا ثبت یا فایل نور نشته.",
      );
    case 507:
      return copy(
        "There’s no room for more files in this kaata.",
        "در این کاتا برای فایل‌های بیشتر جا نیست.",
        "په دې کاټه کې د نورو فایلونو لپاره ځای نشته.",
      );
    case "conflict":
      return copy(
        "A different file was already saved. Reload and try again.",
        "فایل دیگری ذخیره شده است. صفحه را تازه کنید و دوباره تلاش کنید.",
        "بل فایل خوندي شوی دی. پاڼه تازه کړئ او بیا هڅه وکړئ.",
      );
    case "gold":
      return copy(
        "Kaata Gold is required to add files.",
        "برای افزودن فایل‌ها به کاتا گولد نیاز دارید.",
        "د فایلونو د زیاتولو لپاره کاټه ګولډ ته اړتیا لرئ.",
      );
    case "storage":
      return copy(
        "Free up space on this phone and try again.",
        "در این تلفون جا خالی کنید و دوباره تلاش کنید.",
        "په دې موبایل کې ځای خالي کړئ او بیا هڅه وکړئ.",
      );
    default:
      return null;
  }
}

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
      <ScreenHeader title={editText("photos")} isRTL={rtl} onBack={() => router.back()} />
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
  // Keep the draft owner mounted while a camera or permission prompt locks the app.
  const locked = useAppLockPrivacy();
  const router = useRouter();
  const rtl = useIsRTL();
  const { catalog, local: here, reload } = useMediaCatalog(vault, [target], true);
  const access = (catalog ?? here)?.get(mediaTargetKey(target));
  const [drafts, setDrafts] = useState<MediaDraft[]>([]);
  const [working, setWorking] = useState(false);
  const [recording, setRecording] = useState(false);
  const filePicker = useMediaFilePicker({
    drafts,
    onChange: setDrafts,
    onBusyChange: setRecording,
  });
  const [removing, setRemoving] = useState<MediaItem | null>(null);
  const [error, setError] = useState("");
  const active = useRef(true);
  const pending = useRef(false);
  const saving = useRef(false);
  const remaining = useRef(drafts);
  remaining.current = drafts;
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      if (!saving.current) for (const file of remaining.current) discardDraft(file.uri);
    };
  }, []);
  const busy = working || recording || locked;
  const files = access?.items ?? [];
  const existing = files.filter((item) => !drafts.some((d) => d.id === item.id));
  const local = existing.some((item) => item.local);
  const blocked = existing.find((item) => item.local === "blocked");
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
      if (active.current) {
        const reason =
          e instanceof MediaError
            ? e.failure
            : /ENOSPC|SQLITE_FULL|no space left|disk is full/i.test(String(e))
              ? "storage"
              : undefined;
        setError(
          failureText(reason) ??
            copy(
              "Couldn’t complete this change. Check your connection and access, then retry.",
              "تغییر انجام نشد. اتصال و دسترسی خود را بررسی و دوباره تلاش کنید.",
              "بدلون ترسره نه شو. اړیکه او لاسرسی وګورئ او بیا هڅه وکړئ.",
            ),
        );
      }
    } finally {
      pending.current = false;
      if (active.current) {
        setWorking(false);
        reload();
      }
    }
  }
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
      {!locked &&
        access &&
        existing.map((item) => (
          <TallyAttachment
            key={item.id + ":" + String(item.local)}
            item={item}
            vault={vault}
            session={access.session}
            disabled={busy || !access}
            onRemove={() => setRemoving(item)}
          />
        ))}
      {!!error && (
        <Text style={[styles.hint, dir]} accessibilityLiveRegion="polite">
          {error}
        </Text>
      )}
      {!catalog && !here ? (
        <LoadingIndicator style={styles.loader} />
      ) : catalog && (!access || access.offline) ? (
        <View style={styles.section}>
          <Text style={[styles.hint, dir]}>
            {access?.denied && local
              ? copy(
                  "Only files on this phone are available.",
                  "فقط فایل‌های این تلفون در دسترس هستند.",
                  "یوازې د دې موبایل فایلونه شته.",
                )
              : !access || access.denied
                ? copy(
                    "You can’t open these files.",
                    "به این فایل‌ها دسترسی ندارید.",
                    "دې فایلونو ته لاسرسی نه لرئ.",
                  )
                : access?.session.jwt
                  ? copy(
                      "Connect to check for other files.",
                      "برای دیدن فایل‌های دیگر به اینترنت وصل شوید.",
                      "د نورو فایلونو لیدلو لپاره له انټرنېټ سره وصل شئ.",
                    )
                  : copy(
                      "Sign in to check for other files.",
                      "برای دیدن فایل‌های دیگر وارد حساب شوید.",
                      "د نورو فایلونو لیدلو لپاره خپل حساب ته ننوځئ.",
                    )}
          </Text>
          <Button label={t("common.retry")} variant="secondary" onPress={reload} disabled={busy} />
        </View>
      ) : null}
      {local && access ? (
        <View style={styles.section}>
          <Text style={[styles.hint, dir]}>
            {blocked
              ? (failureText(blocked.failure) ??
                copy(
                  "Some files couldn’t upload. They are still on this phone.",
                  "برخی فایل‌ها بارگذاری نشدند و هنوز در این تلفون هستند.",
                  "ځینې فایلونه پورته نه شول. لا هم په دې موبایل کې دي.",
                ))
              : copy(
                  "Files on this phone will upload once the tally syncs.",
                  "پس از همگام‌سازی ثبت، فایل‌های این تلفون بارگذاری می‌شوند.",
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
                : router.push(goldCheckoutRoute())
            }
          />
        </View>
      ) : null}
      {access && !access.writable && !access.offline && (drafts.length > 0 || !existing.length) && (
        <Text style={[styles.hint, dir]}>
          {drafts.length
            ? failureText(403)
            : copy("No files available.", "فایلی در دسترس نیست.", "هیڅ فایل نشته.")}
        </Text>
      )}
      {access && ((access.writable && !full) || drafts.length > 0) ? (
        <View style={styles.section}>
          <TallyMediaPicker
            filePicker={filePicker}
            audienceShown
            drafts={drafts}
            onChange={setDrafts}
            disabled={working || locked}
            onBusyChange={setRecording}
            imageCount={existing.filter((item) => item.kind === "image").length}
            voiceCount={existing.filter((item) => item.kind === "voice").length}
            allowPdf={allowPdf}
            shared={target.scope === "shared"}
          />
          {drafts.length > 0 && pro.active && (
            <Button
              label={editText("saveNew")}
              loading={working}
              disabled={
                busy || !access.writable || (drafts.some((d) => d.kind === "pdf") && !allowPdf)
              }
              onPress={() =>
                void perform(async () => {
                  // Saving owns these temporary files even if Back unmounts the editor.
                  saving.current = true;
                  try {
                    for (const draft of drafts) {
                      await addTallyMedia(access.session, vault, target, draft);
                      remaining.current = remaining.current.filter((d) => d.id !== draft.id);
                      discardDraft(draft.uri);
                      if (active.current) setDrafts(remaining.current);
                    }
                  } finally {
                    saving.current = false;
                    if (!active.current)
                      for (const file of remaining.current) discardDraft(file.uri);
                  }
                })
              }
            />
          )}
        </View>
      ) : null}
      <ConfirmDialog
        visible={!!removing}
        title={
          removing?.kind === "image" || !removing
            ? editText("askDeletePhoto")
            : copy("Delete this file?", "این فایل حذف شود؟", "دا فایل ړنګ شي؟")
        }
        description={
          removing?.kind === "pdf"
            ? copy(
                "It is deleted for everyone who can see this tally.",
                "برای همه کسانی که این ثبت را می‌بینند حذف می‌شود.",
                "د ټولو هغو لپاره ړنګېږي چې دا ثبت ویني.",
              )
            : copy(
                "It is deleted for everyone who can see this tally. Bills you already sent keep it.",
                "برای همه کسانی که این ثبت را می‌بینند حذف می‌شود. در بل‌هایی که قبلاً فرستاده‌اید باقی می‌ماند.",
                "د ټولو هغو لپاره ړنګېږي چې دا ثبت ویني. په هغو بلونو کې چې مخکې مو لېږلي دي پاتې کېږي.",
              )
        }
        confirmLabel={editText("delete")}
        cancelLabel={editText("keep")}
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

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: colors.bgDefault },
  loader: { marginTop: 16 },
  body: { padding: 18, gap: 16 },
  flex: { flex: 1 },
  line: { alignItems: "center", gap: 10 },
  section: { gap: 12 },
  hint: { ...typography.bodySm, color: colors.textSubtle },
});
