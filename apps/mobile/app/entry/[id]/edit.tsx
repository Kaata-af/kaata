// Change a saved tally, record it again, record a correction or ask the other side
// to correct it: /entry/[id]/edit?mode=edit|again|correction|request. All four are
// the same form. Which of them is possible was decided by the page that opened it.
//
// The first frame is drawn from the row that was tapped (lib/first-frame.ts). The
// phone's own database is read behind it, once for this kaata and account: coming
// back to the page must never take away what was typed.
import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { LoadingSkeleton } from "../../../components/LoadingSkeleton";
import { TallyForm } from "../../../components/TallyForm";
import { FormHeader } from "../../../components/TallyFormParts";
import type { FormDraft } from "../../../components/useTallyForm";
import { billBookCopy } from "../../../lib/bill-book-copy";
import { colors } from "../../../lib/colors";
import { readDraft } from "../../../lib/correction-draft";
import { getAccountIdSync, getActiveVaultIdSyncMaybe, getInstallIdSync } from "../../../lib/db-tx";
import { textDir, useIsRTL } from "../../../lib/direction";
import { editText } from "../../../lib/edit-text";
import { firstTally } from "../../../lib/first-frame";
import { getLocale, t } from "../../../lib/i18n";
import { firstAccount, readTallyAccount, type TallyAccount } from "../../../lib/tally-account";
import { formMode, keptFields, type FormMode } from "../../../lib/tally-form";
import { space, typography } from "../../../lib/tokens";
import { transferCopy } from "../../../lib/transfer-copy";
import { useSlow } from "../../../lib/use-slow";

const titles = {
  edit: "editTitle",
  again: "recordAgain",
  correction: "recordCorrection",
  request: "askCorrect",
} as const;

export default function EditEntryScreen() {
  const params = useLocalSearchParams<{ id?: string; mode?: string }>();
  const id = params.id ?? "";
  const vaultId = getActiveVaultIdSyncMaybe();
  const mode = formMode(params.mode);
  // Another tally, kaata or account is another form, and nothing of the old one stays.
  return (
    <SavedTally key={JSON.stringify([id, mode, place()])} id={id} mode={mode} vaultId={vaultId} />
  );
}

const place = () =>
  JSON.stringify([getActiveVaultIdSyncMaybe(), getAccountIdSync(), getInstallIdSync()]);

function draftOf(vaultId: string, id: string): FormDraft | null {
  const value = readDraft<Partial<FormDraft>>(vaultId, id, "tally")?.value;
  const now = keptFields(value?.now);
  return now && { now, stock: Array.isArray(value?.stock) ? value.stock : undefined };
}

/** Tallies that are part of something else are changed there. */
function belongsTo({ entry }: TallyAccount, mode: FormMode): string | null {
  if (mode !== "edit" && mode !== "again") return null;
  if (entry.hawala_id) return t("entry.hawalaLocked");
  if (entry.bill_balance) return billBookCopy[getLocale()].editBalance;
  return mode === "edit" && entry.transfer_id ? transferCopy[getLocale()].reverseHint : null;
}

function SavedTally({ id, mode, vaultId }: { id: string; mode: FormMode; vaultId: string | null }) {
  const router = useRouter();
  const close = () => router.back();
  const [handed] = useState(() => (id ? firstTally(id) : null));
  const [draft] = useState(() => (vaultId && mode === "again" ? draftOf(vaultId, id) : null));
  const [first, setFirst] = useState<TallyAccount | null>(() =>
    handed ? firstAccount(vaultId, handed) : null,
  );
  const [missing, setMissing] = useState<string | null>(() =>
    id && vaultId ? null : t("entry.notFound"),
  );
  useEffect(() => {
    if (first || missing || !vaultId) return;
    let live = true;
    const here = place();
    readTallyAccount(vaultId, id, null).then(
      (account) => {
        // Late, for a kaata or an account that isn't open any more.
        if (!live || place() !== here) return;
        if (account) setFirst(account);
        else setMissing(t("entry.notFound"));
      },
      (error) => {
        console.warn("[entry/edit] load failed", error);
        if (live && place() === here) setMissing(editText("failed"));
      },
    );
    return () => {
      live = false;
    };
  }, [first, missing, vaultId, id]);

  const elsewhere = missing ?? (first && belongsTo(first, mode));
  if (!first || !vaultId || elsewhere)
    return <NoForm title={editText(titles[mode])} text={elsewhere} onClose={close} />;
  return (
    <TallyForm
      first={first}
      mode={mode}
      vaultId={vaultId}
      draft={draft}
      read={(fresh) => readTallyAccount(vaultId, id, handed, fresh)}
      onClose={close}
    />
  );
}

/** The same header as the form has, so nothing jumps when the form comes. */
function NoForm({
  title,
  text,
  onClose,
}: {
  title: string;
  text: string | null;
  onClose: () => void;
}) {
  const isRTL = useIsRTL();
  const slow = useSlow(!text);
  return (
    <SafeAreaView style={styles.page} edges={["top", "bottom", "left", "right"]}>
      <FormHeader title={title} way="close" onPress={onClose} />
      {text ? (
        <View style={styles.body}>
          <Text style={[styles.text, textDir(isRTL)]}>{text}</Text>
        </View>
      ) : slow ? (
        <LoadingSkeleton />
      ) : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bgDefault },
  body: { padding: space.xl },
  text: { ...typography.body, color: colors.textDefault },
});
