// Notes between the tallies of a customer. A note opens in its place like a tally,
// with Edit and Delete as its last line, and a deleted one keeps its place until the
// page is opened the next time.
import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect, useIsFocused } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type TextInputInstance,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { colors } from "../lib/colors";
import { bidiIsolate, ltrIsolate, rowDir, textDir, useIsRTL } from "../lib/direction";
import { editText } from "../lib/edit-text";
import { fonts, sansLineHeight } from "../lib/fonts";
import { formatTimestamp } from "../lib/format";
import { t } from "../lib/i18n";
import { useLedgerRefresh } from "../lib/ledger-events";
import {
  addTallyNote,
  editTallyNote,
  listTallyNotes,
  normalizeTallyNote,
  normalizeTallyNoteNumber,
  removeTallyNote,
  TALLY_NOTE_MAX_LENGTH,
  type TallyNote,
} from "../lib/tally-notes";
import { radius } from "../lib/tokens";
import { Button } from "./Button";
import { ConfirmDialog } from "./ConfirmDialog";
import { FormField } from "./FormField";
import { EntrySaveBar } from "./EntrySaveBar";
import { ProtectedModal } from "./ProtectedModal";
import { RecordActions, recordBarButton } from "./RecordActions";
import { SheetBackdrop } from "./SheetBackdrop";
import { useToast } from "./Toast";

const EMPTY_NOTES: TallyNote[] = [];
const NOTHING: ReadonlyMap<string, TallyNote> = new Map();
/** A new note, or the one that is being changed. */
type Composer = { note: TallyNote | null };
export type NoteAction = "edit" | "delete";

/** Keep the contact's timeline and note dialogs in the same focus scope. */
export function useTallyNotes({
  vaultId,
  personId,
  scopeKey,
  initial,
  canAdd,
  canRemove,
  isCurrent,
}: {
  vaultId: string | null;
  personId: string | null;
  scopeKey?: string;
  /** What the page showed the last time, for its first frame. */
  initial?: TallyNote[] | null;
  canAdd: boolean;
  canRemove: boolean;
  isCurrent: () => boolean;
}) {
  const isRTL = useIsRTL();
  const focused = useIsFocused();
  const toast = useToast();
  const input = useRef<TextInputInstance>(null);
  const scope = useMemo(() => ({ vaultId, personId, scopeKey }), [vaultId, personId, scopeKey]);
  const focus = useRef<{ scope: typeof scope } | null>(null);
  const reads = useRef(0);
  const writing = useRef(false);
  const [busy, setBusy] = useState(false);
  const [snapshot, setSnapshot] = useState<{
    scope: typeof scope;
    notes: TallyNote[];
    failed: boolean;
  } | null>(() => (initial ? { scope, notes: initial, failed: false } : null));
  const [composer, setComposer] = useState<Composer | null>(null);
  const [draft, setDraft] = useState("");
  const [draftNumber, setDraftNumber] = useState("");
  const [saveFailed, setSaveFailed] = useState(false);
  const [deleting, setDeleting] = useState<{ id: string } | null>(null);
  const [working, setWorking] = useState<string | null>(null);
  const [kept, setKept] = useState<{ scope: typeof scope; notes: ReadonlyMap<string, TallyNote> }>({
    scope,
    notes: NOTHING,
  });
  // A changed note is a new record. Its row stays the same one, and open.
  const rows = useRef(new Map<string, string>());
  const live = snapshot?.scope === scope ? snapshot.notes : EMPTY_NOTES;
  const failed = snapshot?.scope === scope && snapshot.failed;
  const { notes, deleted } = useMemo(() => {
    const gone = new Map(kept.scope === scope ? kept.notes : NOTHING);
    for (const { id } of live) gone.delete(id);
    return { notes: gone.size ? [...live, ...gone.values()] : live, deleted: gone };
  }, [kept, live, scope]);
  const context = useRef({ scope, canAdd, canRemove, isCurrent, notes: live, composer, deleting });
  context.current = { scope, canAdd, canRemove, isCurrent, notes: live, composer, deleting };

  const reload = useCallback(async () => {
    const owner = focus.current;
    if (!vaultId || !personId || owner?.scope !== scope || !context.current.isCurrent()) return;
    const generation = ++reads.current;
    const stillCurrent = () =>
      focus.current === owner &&
      context.current.scope === scope &&
      reads.current === generation &&
      context.current.isCurrent();
    try {
      const next = await listTallyNotes(vaultId, personId);
      if (stillCurrent()) {
        setSnapshot({ scope, notes: next, failed: false });
      }
    } catch {
      if (stillCurrent()) {
        setSnapshot((previous) => ({
          scope,
          notes: previous?.scope === scope ? previous.notes : EMPTY_NOTES,
          failed: true,
        }));
      }
    }
  }, [personId, scope, vaultId]);
  useFocusEffect(
    useCallback(() => {
      focus.current = { scope };
      setBusy(writing.current);
      setComposer(null);
      setDraft("");
      setDraftNumber("");
      setSaveFailed(false);
      setDeleting(null);
      setKept({ scope, notes: NOTHING });
      // Let the surrounding route's focus effect mark its scope current.
      void Promise.resolve().then(reload);
      return () => {
        focus.current = null;
      };
    }, [reload, scope]),
  );
  useLedgerRefresh(vaultId, () => void reload());
  useEffect(() => {
    if (canAdd || !composer) return;
    Keyboard.dismiss();
    setComposer(null);
    setDraft("");
    setDraftNumber("");
    setSaveFailed(false);
  }, [canAdd, composer]);
  useEffect(() => {
    if (deleting && (!canRemove || !live.some((note) => note.id === deleting.id))) {
      setDeleting((current) => (current === deleting ? null : current));
    }
  }, [canRemove, deleting, live]);

  function scopeIsCurrent() {
    return (
      vaultId &&
      personId &&
      focus.current?.scope === scope &&
      context.current.scope === scope &&
      context.current.isCurrent()
    );
  }

  function actionIsCurrent(operation: "add" | "edit" | "remove") {
    const { canAdd, canRemove } = context.current;
    return (
      scopeIsCurrent() &&
      !writing.current &&
      (operation === "add" ? canAdd : operation === "remove" ? canRemove : canAdd && canRemove)
    );
  }

  function openComposer() {
    const { composer, deleting } = context.current;
    if (!actionIsCurrent("add") || composer || deleting) return;
    Keyboard.dismiss();
    setComposer({ note: null });
  }

  function openEditor(id: string) {
    const { composer, deleting, notes } = context.current;
    const note = notes.find((note) => note.id === id);
    if (!note || !actionIsCurrent("edit") || composer || deleting) return;
    Keyboard.dismiss();
    setDraft(note.note);
    setDraftNumber(note.number ?? "");
    setSaveFailed(false);
    setComposer({ note });
  }

  function openDelete(id: string) {
    const { composer, notes } = context.current;
    if (actionIsCurrent("remove") && !composer && notes.some((note) => note.id === id))
      setDeleting({ id });
  }

  /** Read together with the tallies, so that both are on the screen at once. */
  const show = useCallback((key: string, next: TallyNote[]) => {
    const { scope } = context.current;
    if (scope.scopeKey !== key) return;
    reads.current++;
    setSnapshot({ scope, notes: next, failed: false });
  }, []);

  function closeComposer() {
    if (focus.current?.scope !== scope || context.current.composer !== composer || writing.current)
      return;
    Keyboard.dismiss();
    setComposer(null);
    setDraft("");
    setDraftNumber("");
    setSaveFailed(false);
  }

  async function changeNote(
    operation: "add" | "edit" | "remove",
    write: () => Promise<unknown>,
    note?: TallyNote,
  ): Promise<void> {
    const owner = focus.current;
    if (!actionIsCurrent(operation)) return;
    const stillCurrent = () =>
      focus.current === owner && context.current.scope === scope && context.current.isCurrent();
    writing.current = true;
    setBusy(true);
    setSaveFailed(false);
    setDeleting(null);
    if (operation === "remove") setWorking(note?.id ?? null);
    try {
      await write();
      if (stillCurrent()) {
        if (operation === "remove") {
          // The row says "Deleted" in its place, so no message is needed.
          if (note)
            setKept((before) => ({
              scope,
              notes: new Map(before.scope === scope ? before.notes : NOTHING).set(note.id, note),
            }));
        } else {
          Keyboard.dismiss();
          setComposer(null);
          setDraft("");
          setDraftNumber("");
          toast.push(t("customerNote.saved"), "success");
        }
      }
      await reload();
    } catch {
      if (stillCurrent()) {
        if (operation === "remove") toast.push(t("entry.deleteFailed"), "error");
        else setSaveFailed(true);
      }
    } finally {
      writing.current = false;
      setWorking(null);
      if (focus.current) setBusy(false);
    }
  }

  const normalized = normalizeTallyNote(draft);
  const number = normalizeTallyNoteNumber(draftNumber);
  const owner = focus.current;
  const active = focused && owner?.scope === scope;
  const pendingDeletion =
    active && canRemove && deleting && live.some((note) => note.id === deleting.id);
  const editing = composer?.note ?? null;
  const dialogs = (
    <>
      <ProtectedModal
        visible={active && canAdd && composer !== null && (!editing || canRemove)}
        transparent
        animationType="fade"
        statusBarTranslucent
        onShow={() => input.current?.focus()}
        onRequestClose={closeComposer}
      >
        <View style={styles.overlay}>
          <SheetBackdrop onDismiss={closeComposer} />
          <KeyboardAvoidingView
            style={styles.overlay}
            behavior={Platform.OS === "ios" ? "padding" : "height"}
            pointerEvents="box-none"
          >
            <SafeAreaView style={styles.center} pointerEvents="box-none">
              <View style={styles.composer} accessibilityViewIsModal>
                <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.form}>
                  <Text accessibilityRole="header" style={[styles.formTitle, textDir(isRTL)]}>
                    {editing ? editText("editNote") : t("tallyNotes.add")}
                  </Text>
                  <Text style={[styles.formHint, textDir(isRTL)]}>{t("tallyNotes.hint")}</Text>
                  <FormField
                    ref={input}
                    accessibilityLabel={t("entry.note.label")}
                    placeholder={t("tallyNotes.placeholder")}
                    multiline
                    editable={!busy}
                    maxLength={2 * TALLY_NOTE_MAX_LENGTH}
                    value={draft}
                    onChangeText={(value) => {
                      setDraft(value);
                      setSaveFailed(false);
                    }}
                    error={
                      draft.trim() && !normalized
                        ? t("tallyNotes.invalidText", { count: TALLY_NOTE_MAX_LENGTH })
                        : saveFailed
                          ? t("entry.saveFailed")
                          : null
                    }
                    style={styles.input}
                  />
                  <FormField
                    label={t("tallyNotes.numberLabel")}
                    keyboardType="decimal-pad"
                    calculatorPrecision={6}
                    editable={!busy}
                    maxLength={64}
                    value={draftNumber}
                    onChangeText={(value) => {
                      setDraftNumber(value);
                      setSaveFailed(false);
                    }}
                    error={number === null ? t("tallyNotes.invalidNumber") : null}
                  />
                </ScrollView>
                <EntrySaveBar>
                  <Button
                    label={t("tallyNotes.save")}
                    fullWidth
                    disabled={!normalized || number === null || !canAdd || busy}
                    loading={busy}
                    onPress={() => {
                      if (
                        !vaultId ||
                        !personId ||
                        !normalized ||
                        number === null ||
                        focus.current !== owner ||
                        !composer ||
                        context.current.composer !== composer
                      )
                        return;
                      if (!editing) {
                        void changeNote("add", () =>
                          addTallyNote(vaultId, personId, normalized, number),
                        );
                        return;
                      }
                      void changeNote("edit", async () => {
                        const result = await editTallyNote(
                          vaultId,
                          personId,
                          editing.id,
                          normalized,
                          number ?? "",
                        );
                        if (!result.ok) throw new Error(result.reason);
                        rows.current.set(result.id, rows.current.get(editing.id) ?? editing.id);
                      });
                    }}
                  />
                  <Button
                    label={t("common.cancel")}
                    variant="secondary"
                    onPress={closeComposer}
                    disabled={busy}
                    fullWidth
                  />
                </EntrySaveBar>
              </View>
            </SafeAreaView>
          </KeyboardAvoidingView>
        </View>
      </ProtectedModal>
      <ConfirmDialog
        visible={Boolean(pendingDeletion)}
        title={editText("askDeleteNote")}
        confirmLabel={editText("delete")}
        cancelLabel={editText("keep")}
        destructive
        onCancel={() => {
          if (context.current.deleting === deleting) setDeleting(null);
        }}
        onConfirm={() => {
          const note = context.current.notes.find((note) => note.id === deleting?.id);
          if (
            vaultId &&
            personId &&
            note &&
            pendingDeletion &&
            focus.current === owner &&
            context.current.deleting === deleting
          )
            void changeNote("remove", () => removeTallyNote(vaultId, personId, note.id), note);
        }}
      />
    </>
  );
  /** The key of a note's row. It outlives a change of the note. */
  const rowKey = useCallback((id: string) => rows.current.get(id) ?? id, []);
  return {
    /** With the ones that were just deleted. */
    notes,
    deleted,
    failed,
    reload,
    show,
    busy,
    /** The note that is being deleted at this moment. */
    working,
    rowKey,
    openComposer,
    openEditor,
    openDelete,
    dialogs,
  };
}

export function TallyNoteRow({
  note,
  canEdit,
  canRemove,
  busy,
  working,
  deleted,
  selecting,
  onAction,
  onOpened,
  isScrolling,
}: {
  note: TallyNote;
  canEdit: boolean;
  canRemove: boolean;
  /** Something is being written, here or on another note. */
  busy: boolean;
  /** This one is being deleted. */
  working?: boolean;
  deleted?: boolean;
  selecting?: boolean;
  onAction: (note: TallyNote, action: NoteAction) => void;
  onOpened?: (note: TallyNote) => void;
  isScrolling?: () => boolean;
}) {
  const isRTL = useIsRTL();
  const [open, setOpen] = useState(false);
  const mayOpen = !selecting && (canEdit || canRemove || !!deleted);
  const opened = open && mayOpen;
  // Without a button to show there is nothing to open, and the text can be copied as it is.
  const selectable = opened || (!mayOpen && !selecting);
  const toggle = () => {
    if (!opened) onOpened?.(note);
    setOpen(!opened);
  };
  const about = note.note.trim().split(/\r?\n/, 1)[0].slice(0, 80);
  const draw = (action: NoteAction, allowed: boolean) =>
    allowed
      ? recordBarButton({ action }, () => onAction(note, action), {
          about,
          busy: action === "delete" && working,
          disabled: busy,
        })
      : null;
  const content = (
    <>
      <View style={[styles.noteHeading, rowDir(isRTL)]}>
        <Ionicons name="document-text-outline" size={17} color={colors.notePaperInk} />
        <Text style={[styles.title, textDir(isRTL)]}>{t("tallyNotes.title")}</Text>
        {note.number !== null ? (
          <Text
            selectable={selectable}
            style={[styles.number, deleted && styles.gone, textDir(isRTL)]}
          >
            {ltrIsolate(note.number)}
          </Text>
        ) : null}
      </View>
      <Text selectable={selectable} style={[styles.noteText, deleted && styles.gone, textDir(isRTL)]}>
        {note.note}
      </Text>
      <Text style={[styles.meta, textDir(isRTL)]}>
        {note.authorName
          ? t("customerNote.by", { name: bidiIsolate(note.authorName) })
          : t("customerNote.authorUnavailable")}
        {"\n"}
        {formatTimestamp(note.createdAt)}
        {mayOpen ? (
          <>
            {"\u00a0\u00a0"}
            <Ionicons
              name={opened ? "chevron-up" : "chevron-down"}
              size={18}
              color={colors.notePaperInk}
            />
          </>
        ) : null}
      </Text>
    </>
  );
  return (
    <View style={styles.note} testID={`tally-note-${note.id}`}>
      {mayOpen ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: opened }}
          accessibilityHint={t(opened ? "entry.hideDetails" : "entry.showDetails")}
          accessibilityValue={deleted ? { text: editText("deletedHere") } : undefined}
          testID={`tally-note-open-${note.id}`}
          onPress={toggle}
          // Opened, a hold selects the text so that it can be copied.
          onLongPress={opened ? undefined : toggle}
          style={({ pressed }) => [styles.noteBody, pressed && styles.dim]}
        >
          {content}
        </Pressable>
      ) : (
        <View style={styles.noteBody}>{content}</View>
      )}
      {opened ? (
        <RecordActions
          testID={`tally-note-bar-${note.id}`}
          start={deleted ? null : draw("edit", canEdit)}
          end={deleted ? { word: editText("deletedHere") } : draw("delete", canRemove)}
          isScrolling={isScrolling}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  noteHeading: { alignItems: "center", flexWrap: "wrap", gap: 6 },
  title: { color: colors.notePaperInk, fontFamily: fonts.sansSemi, fontSize: 14, flexShrink: 1 },
  number: { color: colors.notePaperInk, fontFamily: fonts.sansSemi, fontSize: 16, flexShrink: 1 },
  note: {
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.notePaperBorder,
    backgroundColor: colors.notePaper,
  },
  noteBody: { gap: 6, padding: 12 },
  // Android can crash on a struck-through text of several lines, so it is only quiet.
  gone: {
    opacity: 0.55,
    textDecorationLine: Platform.OS === "android" ? "none" : "line-through",
  },
  noteText: {
    color: colors.notePaperInk,
    fontFamily: fonts.sansRegular,
    fontSize: 16,
    lineHeight: sansLineHeight(16, 23),
  },
  meta: {
    color: colors.notePaperInk,
    fontFamily: fonts.sansRegular,
    fontSize: 12,
    lineHeight: sansLineHeight(12, 20),
  },
  dim: { opacity: 0.5 },
  overlay: { flex: 1 },
  center: { flex: 1, justifyContent: "center", alignItems: "center", padding: 20 },
  composer: {
    width: "100%",
    maxWidth: 440,
    flexShrink: 1,
    borderRadius: radius.md,
    backgroundColor: colors.bgDefault,
  },
  form: { padding: 18 },
  formTitle: { color: colors.textEmphasis, fontFamily: fonts.sansSemi, fontSize: 18 },
  formHint: {
    color: colors.textSubtle,
    fontFamily: fonts.sansRegular,
    fontSize: 13,
    lineHeight: sansLineHeight(13, 18),
    marginTop: 6,
    marginBottom: 14,
  },
  input: {
    minHeight: 96,
    paddingVertical: 10,
    textAlignVertical: "top",
    fontSize: 16,
    lineHeight: sansLineHeight(16, 23),
  },
});
