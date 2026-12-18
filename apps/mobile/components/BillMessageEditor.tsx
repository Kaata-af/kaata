import { useEffect, useRef, useState } from "react";
import { Keyboard, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { BILL_MESSAGE_MAX, defaultBillTemplate, renderBillTemplate } from "../lib/bill-template";
import { colors } from "../lib/colors";
import { usePrimary } from "../lib/primary-theme";
import { rowDir, textDir, useIsRTL } from "../lib/direction";
import { t, tIn, type LocaleCode } from "../lib/i18n";
import { radius, space, TOUCH_MIN, typography } from "../lib/tokens";
import { Button } from "./Button";
import { FormField } from "./FormField";
import { SheetKeyboardAvoidingView, SheetScrollView } from "./PageSheet";
import { useDraftDismissal } from "./useDraftDismissal";
import { ProtectedModal } from "./ProtectedModal";
import { ScreenHeader } from "./SettingsScreen";

const languages = ["fa", "ps", "en"] as const;
const fields = ["name", "kaata", "balances"] as const;
type Selection = { start: number; end: number };

/** One editor per opening. Changing tabs keeps the other languages' drafts. */
export function BillMessageEditor(props: {
  kaata: string;
  initialLanguage: LocaleCode;
  messages: Partial<Record<LocaleCode, string>>;
  onSave: (lang: LocaleCode, value: string, previous: string) => Promise<void>;
  onSaved: () => void;
  onDismiss: () => void;
}) {
  const primary = usePrimary();
  const rtl = useIsRTL();
  const [lang, setLang] = useState(props.initialLanguage);
  const [drafts, setDrafts] = useState(() => ({ ...props.messages }));
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<"failed" | "changed" | null>(null);
  const [selection, setSelection] = useState<Selection>();
  const cursor = useRef<Selection | null>(null);
  const pending = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const text = (code: LocaleCode) => drafts[code] ?? defaultBillTemplate(code);
  const draft = text(lang);
  const changed = languages.filter(
    (code) => text(code).trim() !== (props.messages[code] || defaultBillTemplate(code)),
  );
  const invalid = !draft.trim() || Array.from(draft.trim()).length > BILL_MESSAGE_MAX;
  const example = renderBillTemplate(draft, {
    name: lang === "en" ? "Ahmad" : "احمد",
    kaata: props.kaata,
    balances: [
      tIn(lang, "share.theyOwe.header", { accountWith: props.kaata }),
      tIn(lang, "share.theyOwe.amount", { amount: "250", currency: "AFN" }),
    ].join("\n"),
  });

  function show(code: LocaleCode) {
    cursor.current = null;
    setSelection(undefined);
    setLang(code);
  }

  function update(value: string, caret?: number) {
    if (pending.current) return;
    setDrafts((current) => ({ ...current, [lang]: value }));
    const next = caret == null ? undefined : { start: caret, end: caret };
    if (next) cursor.current = next;
    setSelection(next);
    if (problem === "failed") setProblem(null);
  }

  function insert(key: string) {
    const { start, end } = cursor.current ?? { start: draft.length, end: draft.length };
    const token = "{" + key + "}";
    update(draft.slice(0, start) + token + draft.slice(end), start + token.length);
  }

  async function save() {
    if (pending.current || !changed.length || problem === "changed") return;
    if (invalid) return;
    Keyboard.dismiss();
    pending.current = true;
    setSaving(true);
    setProblem(null);
    for (const code of changed) {
      const value = text(code).trim();
      try {
        await props.onSave(
          code,
          value === defaultBillTemplate(code) ? "" : value,
          props.messages[code] ?? "",
        );
      } catch (error) {
        if (!mounted.current) return;
        pending.current = false;
        setSaving(false);
        show(code);
        setProblem(
          error instanceof Error && error.message === "bill_message_changed" ? "changed" : "failed",
        );
        return;
      }
      if (!mounted.current) return;
    }
    props.onSaved();
  }

  const {
    sheet,
    dismiss: requestDismiss,
    dialog,
  } = useDraftDismissal(changed.length > 0, saving, props.onDismiss);
  const dismiss = () => {
    if (!pending.current) requestDismiss();
  };
  const defaultText = defaultBillTemplate(lang);
  return (
    <ProtectedModal sheet={sheet} visible animationType="slide" onRequestClose={dismiss}>
      <SafeAreaView style={styles.page}>
        <ScreenHeader
          title={t("vaultSettings.billMessage.label")}
          onBack={dismiss}
          backLabel={t("common.cancel")}
          backDisabled={saving}
          isRTL={rtl}
        />
        <SheetKeyboardAvoidingView
          style={styles.page}
          behavior={Platform.OS === "ios" ? "padding" : "height"}
        >
          <SheetScrollView
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            contentContainerStyle={styles.content}
          >
            <View style={[styles.tabs, rowDir(rtl)]}>
              {languages.map((code) => (
                <Pressable
                  key={code}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: code === lang }}
                  disabled={saving || invalid}
                  style={[styles.tab, code === lang && primary.fill]}
                  onPress={() => show(code)}
                >
                  <Text style={[styles.label, code === lang && styles.activeLabel]}>
                    {t(`settings.language.option.${code}`)}
                  </Text>
                </Pressable>
              ))}
            </View>
            <Text style={[styles.hint, textDir(rtl)]}>{t("vaultSettings.billMessage.help")}</Text>
            <FormField
              key={lang}
              accessibilityLabel={t("share.edit.message")}
              multiline
              scrollEnabled
              editable={!saving}
              value={draft}
              onChangeText={(value) => update(value)}
              selection={selection}
              onSelectionChange={({ nativeEvent }) => {
                cursor.current = nativeEvent.selection;
                if (selection) setSelection(undefined);
              }}
              style={[styles.input, textDir(lang !== "en")]}
              error={
                invalid
                  ? t("vaultSettings.billMessage.invalid", { max: BILL_MESSAGE_MAX })
                  : undefined
              }
            />
            <View style={[styles.fields, rowDir(rtl)]}>
              {fields.map((key) => (
                <Pressable
                  key={key}
                  accessibilityRole="button"
                  disabled={saving}
                  onPress={() => insert(key)}
                  style={styles.field}
                >
                  <Text style={[styles.label, textDir(rtl)]}>
                    + {t(`vaultSettings.billMessage.${key}`)}
                  </Text>
                </Pressable>
              ))}
            </View>
            <View style={[styles.previewTitle, rowDir(rtl)]}>
              <Text style={[styles.label, textDir(rtl)]}>
                {t("vaultSettings.billMessage.preview")}
              </Text>
              <Pressable
                accessibilityRole="button"
                disabled={saving || draft === defaultText}
                onPress={() => update(defaultText, defaultText.length)}
                style={styles.reset}
              >
                <Text
                  style={[styles.hint, textDir(rtl), draft !== defaultText && styles.resetText]}
                >
                  {t("share.edit.reset")}
                </Text>
              </Pressable>
            </View>
            <Text style={[styles.example, textDir(lang !== "en")]}>{example}</Text>
          </SheetScrollView>
          <View style={styles.footer}>
            {problem && (
              <Text accessibilityRole="alert" style={[styles.error, textDir(rtl)]}>
                {t(
                  problem === "changed"
                    ? "vaultSettings.billMessage.changed"
                    : "vaultSettings.billLinks.saveFailed",
                )}
              </Text>
            )}
            <Button
              label={t("entry.saveChanges")}
              size="hero"
              fullWidth
              disabled={!changed.length || invalid || problem === "changed" || saving}
              loading={saving}
              onPress={() => void save()}
            />
          </View>
        </SheetKeyboardAvoidingView>
        {dialog}
      </SafeAreaView>
    </ProtectedModal>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bgDefault },
  content: { padding: space.lg, gap: space.md },
  tabs: { borderRadius: radius.md, padding: space.xs, backgroundColor: colors.bgMuted },
  tab: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    minHeight: TOUCH_MIN,
    borderRadius: radius.sm,
  },
  activeLabel: { color: colors.textInverted },
  hint: { ...typography.bodySm, color: colors.textSubtle },
  label: { ...typography.label, color: colors.textDefault },
  input: {
    ...typography.body,
    minHeight: 152,
    maxHeight: 240,
    textAlignVertical: "top",
    paddingVertical: space.md,
  },
  fields: { flexWrap: "wrap", gap: space.sm },
  field: {
    backgroundColor: colors.bgMuted,
    borderRadius: radius.pill,
    paddingHorizontal: space.md,
    minHeight: TOUCH_MIN,
    justifyContent: "center",
  },
  previewTitle: { justifyContent: "space-between", alignItems: "center", flexWrap: "wrap" },
  reset: { minHeight: TOUCH_MIN, justifyContent: "center" },
  resetText: { color: colors.textDefault, textDecorationLine: "underline" },
  example: {
    ...typography.body,
    color: colors.textDefault,
    backgroundColor: colors.bgBalanceGlass,
    borderRadius: radius.md,
    padding: space.lg,
  },
  footer: { padding: space.lg, gap: space.sm },
  error: { ...typography.bodySm, color: colors.payStrong },
});
