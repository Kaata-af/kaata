import { Ionicons } from "@expo/vector-icons";
import { useEffect, useRef, useState } from "react";
import {
  Animated,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { captureCurrentSession } from "../lib/auth";
import { colors } from "../lib/colors";
import { bidiIsolate, rowDir, textDir, useIsRTL } from "../lib/direction";
import {
  HAWALA_NOTE_MAX,
  automaticHawalaNote,
  hawalaNoteText,
  openHawalaNote,
  savedHawalaNote,
  translateHawalaNote,
  typeHawalaNote,
  type HawalaLanguage,
  type HawalaNote,
  type HawalaNoteSource,
} from "../lib/hawala-notes";
import { readNoteEntry, saveHawalaNote, type HawalaNoteEntry } from "../lib/hawala-sync";
import { HawalaError } from "../lib/hawalas";
import { getLocale, t } from "../lib/i18n";
import { radius, space, TOUCH_MIN, typography } from "../lib/tokens";
import { onTransactionAccessChanged } from "../lib/transaction-access";
import { subscribeTransactions } from "../lib/transaction-sync";
import { useOverlayAnimation } from "../lib/use-overlay-animation";
import { Button } from "./Button";
import { FormField } from "./FormField";
import { ProtectedModal } from "./ProtectedModal";
import { SheetBackdrop } from "./SheetBackdrop";
import { useToast } from "./Toast";

const copy = {
  en: {
    field: (name: string) => `Note in ${name}’s account`,
    hint: (name: string) => `${name} sees this on their bill.`,
    language: "Note language",
    edit: "Edit note",
    save: "Save note",
    saved: "Note saved.",
    required: "Write a note first.",
    stale: "Someone changed this note. It now says:",
    replace: "Save again to use your text.",
    offline: "You need internet to change this note.",
    failed: "The note could not be saved. Try again.",
    access: "You can’t change this note.",
  },
  fa: {
    field: (name: string) => `یادداشت در حساب ${name}`,
    hint: (name: string) => `${name} این را در بیل خود می‌بیند.`,
    language: "زبان یادداشت",
    edit: "ویرایش یادداشت",
    save: "ثبت یادداشت",
    saved: "یادداشت ثبت شد.",
    required: "اول یادداشت را بنویسید.",
    stale: "کسی این یادداشت را تغییر داده است. حالا نوشته است:",
    replace: "برای استفاده از متن خود، دوباره ثبت کنید.",
    offline: "برای تغییر این یادداشت انترنت لازم است.",
    failed: "یادداشت ثبت نشد. دوباره تلاش کنید.",
    access: "شما نمی‌توانید این یادداشت را تغییر دهید.",
  },
  ps: {
    field: (name: string) => `د ${name} په حساب کې یادښت`,
    hint: (name: string) => `${name} دا په خپل بل کې ویني.`,
    language: "د یادښت ژبه",
    edit: "یادښت سمول",
    save: "یادښت ساتل",
    saved: "یادښت خوندي شو.",
    required: "لومړی یادښت ولیکئ.",
    stale: "چا دا یادښت بدل کړی دی. اوس داسې دی:",
    replace: "د خپل متن د کارولو لپاره یې بیا وساتئ.",
    offline: "د دې یادښت بدلولو لپاره انټرنېټ پکار دی.",
    failed: "یادښت خوندي نه شو. بیا هڅه وکړئ.",
    access: "تاسو دا یادښت نه شئ بدلولی.",
  },
};
const languages: [HawalaLanguage, string][] = [
  ["fa", "دری"],
  ["ps", "پښتو"],
  ["en", "English"],
];
const isRTLText = (text: string, language: HawalaLanguage) => {
  const letter = /[A-Za-z\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/.exec(text)?.[0];
  return letter ? !/[A-Za-z]/.test(letter) : language !== "en";
};

/** What a customer reads beside a hawala. It follows the hawala until somebody
 * writes something else, and an empty field means the usual text again. */
export function HawalaNoteField({
  name,
  note,
  source,
  disabled,
  onChange,
}: {
  name: string;
  note: HawalaNote;
  // Unknown when an older server left the number out and the note lost it.
  source: HawalaNoteSource | null;
  disabled?: boolean;
  onChange: (note: HawalaNote) => void;
}) {
  const rtl = useIsRTL();
  const c = copy[getLocale()];
  const about = source ?? { number: "" };
  const text = hawalaNoteText(note, about);
  return (
    <View style={s.field}>
      <Text style={[s.label, textDir(rtl)]}>{c.field(bidiIsolate(name))}</Text>
      {source && (
        <View
          accessibilityRole="radiogroup"
          accessibilityLabel={c.language}
          style={[s.languages, rowDir(rtl)]}
        >
          {languages.map(([language, label]) => {
            const checked = note.follows !== "nothing" && note.language === language;
            return (
              <Pressable
                key={language}
                accessibilityRole="radio"
                accessibilityState={{ checked, disabled }}
                disabled={disabled}
                style={[s.option, checked && s.selected]}
                onPress={() => onChange(translateHawalaNote(note, language, source))}
              >
                <Text style={[s.optionText, checked && s.selectedText]}>{label}</Text>
              </Pressable>
            );
          })}
        </View>
      )}
      <FormField
        accessibilityLabel={c.field(name)}
        multiline
        submitBehavior="blurAndSubmit"
        returnKeyType="done"
        maxLength={HAWALA_NOTE_MAX}
        editable={!disabled}
        value={text}
        placeholder={source ? automaticHawalaNote(note.language, source, note.action) : undefined}
        hint={c.hint(bidiIsolate(name))}
        style={[s.input, textDir(isRTLText(text, note.language))]}
        onChangeText={(value) =>
          onChange(typeHawalaNote(note, value.replace(/\s*\n\s*/g, " "), about))
        }
      />
    </View>
  );
}

/** The link under an opened hawala entry. Nothing shows for somebody who may
 * not correct entries, or while the hawala itself still waits here. A sync
 * never closes the editor while somebody writes. */
export function EditHawalaNote({ vault, entry }: { vault: string; entry: string }) {
  const rtl = useIsRTL();
  const toast = useToast();
  const [allowed, setAllowed] = useState(false);
  const [open, setOpen] = useState<HawalaNoteEntry | null>(null);
  const loading = useRef(false);
  const c = copy[getLocale()];
  useEffect(() => {
    let run = 0;
    const look = async () => {
      const mine = ++run;
      const found = await captureCurrentSession()
        .then((session) => readNoteEntry(session, vault, entry))
        .catch(() => null);
      if (mine === run) setAllowed(found !== null);
    };
    const changed = (id: string) => {
      if (id === vault) void look();
    };
    const stop = [subscribeTransactions(changed), onTransactionAccessChanged(changed)];
    void look();
    return () => {
      run = -1;
      for (const end of stop) end();
    };
  }, [vault, entry]);
  const start = async () => {
    if (loading.current) return;
    loading.current = true;
    try {
      const found = await readNoteEntry(await captureCurrentSession(), vault, entry);
      if (found) setOpen(found);
      else toast.push(c.access, "error");
    } catch {
      toast.push(c.failed, "error");
    } finally {
      loading.current = false;
    }
  };
  return (
    <>
      {allowed && (
        <Pressable accessibilityRole="button" style={[s.link, rowDir(rtl)]} onPress={start}>
          <Ionicons name="create-outline" color={colors.textDefault} size={17} />
          <Text style={s.linkText}>{c.edit}</Text>
        </Pressable>
      )}
      {open && <NoteEditor vault={vault} entry={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function NoteEditor({
  vault,
  entry,
  onClose,
}: {
  vault: string;
  entry: HawalaNoteEntry;
  onClose: () => void;
}) {
  const rtl = useIsRTL();
  const dir = textDir(rtl);
  const toast = useToast();
  const c = copy[getLocale()];
  const { opacity, position: scale } = useOverlayAnimation(true, 0.96, true);
  // What the text was when it was last read. The server compares it.
  const [read, setRead] = useState(entry);
  const [{ note, source }, setNote] = useState(() =>
    openHawalaNote({ note: entry.note, hawala_description: entry.details }, entry.language),
  );
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState("");
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const cancel = () => {
    if (saving.current) return;
    Keyboard.dismiss();
    onClose();
  };
  const save = async () => {
    if (saving.current) return;
    const text = savedHawalaNote(note, source ?? { number: "" });
    if (!text) return setError(c.required);
    if (text === read.note) return cancel();
    saving.current = true;
    setBusy(true);
    setError("");
    setConflict("");
    Keyboard.dismiss();
    try {
      const session = await captureCurrentSession();
      try {
        await saveHawalaNote(session, vault, read, text);
      } catch (cause) {
        if (!(cause instanceof HawalaError) || cause.code !== "stale") throw cause;
        const now = await readNoteEntry(session, vault, entry.id);
        if (!now) throw new HawalaError("access");
        setRead(now);
        setConflict(now.note);
        return;
      }
      toast.push(c.saved, "success");
      onClose();
    } catch (cause) {
      const code = cause instanceof HawalaError ? cause.code : "";
      setError(code === "needsInternet" ? c.offline : code === "access" ? c.access : c.failed);
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };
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
        style={s.overlay}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
        pointerEvents="box-none"
      >
        <SafeAreaView style={s.center} pointerEvents="box-none">
          <Animated.View
            accessibilityViewIsModal
            onAccessibilityEscape={cancel}
            style={[s.card, { opacity, transform: [{ scale }] }]}
          >
            <ScrollView
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              contentContainerStyle={s.content}
            >
              <Text accessibilityRole="header" style={[s.title, dir]}>
                {c.edit}
              </Text>
              <HawalaNoteField
                name={entry.name}
                note={note}
                source={source}
                disabled={busy}
                onChange={(next) => {
                  setNote({ note: next, source });
                  setError("");
                }}
              />
              {!!conflict && (
                <View accessibilityLiveRegion="polite" style={s.message}>
                  <Text style={[s.hint, dir]}>{c.stale}</Text>
                  <Text style={[s.linkText, textDir(isRTLText(conflict, "fa"))]}>{conflict}</Text>
                  <Text style={[s.hint, dir]}>{c.replace}</Text>
                </View>
              )}
              {!!error && (
                <Text accessibilityLiveRegion="polite" style={[s.error, dir]}>
                  {error}
                </Text>
              )}
              <View style={[s.actions, rowDir(rtl)]}>
                <View style={s.action}>
                  <Button
                    label={t("common.cancel")}
                    variant="secondary"
                    disabled={busy}
                    onPress={cancel}
                  />
                </View>
                <View style={s.action}>
                  <Button label={c.save} loading={busy} onPress={save} />
                </View>
              </View>
            </ScrollView>
          </Animated.View>
        </SafeAreaView>
      </KeyboardAvoidingView>
    </ProtectedModal>
  );
}

const s = StyleSheet.create({
  field: { gap: space.sm },
  label: { ...typography.labelBold, color: colors.textDefault },
  languages: { gap: space.sm, flexWrap: "wrap" },
  option: {
    minHeight: TOUCH_MIN,
    minWidth: 64,
    paddingHorizontal: space.md,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.borderDefault,
    alignItems: "center",
    justifyContent: "center",
  },
  selected: { backgroundColor: colors.bgMuted, borderColor: colors.textDefault },
  optionText: { ...typography.label, color: colors.textSubtle },
  selectedText: { color: colors.textDefault },
  input: { ...typography.body, minHeight: 88, paddingVertical: space.md, textAlignVertical: "top" },
  link: { alignItems: "center", gap: space.sm, minHeight: TOUCH_MIN, alignSelf: "stretch" },
  linkText: { ...typography.body, color: colors.textDefault },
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
  content: { padding: space.lg, gap: space.lg },
  title: { ...typography.title, color: colors.textEmphasis },
  message: {
    gap: space.sm,
    borderRadius: radius.md,
    padding: space.lg,
    backgroundColor: colors.bgMuted,
  },
  hint: { ...typography.body, color: colors.textSubtle },
  error: { ...typography.body, color: colors.payText },
  actions: { gap: space.sm },
  action: { flex: 1 },
});
