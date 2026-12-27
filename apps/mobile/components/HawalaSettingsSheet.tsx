import { useEffect, useRef, useState } from "react";
import { Image, Keyboard, Platform, StyleSheet, Switch, Text, View } from "react-native";
import { captureCurrentSession } from "../lib/auth";
import { colors } from "../lib/colors";
import { toAsciiDigits } from "../lib/digits";
import { rowDir, textDir, useIsRTL } from "../lib/direction";
import { hawalaCopy } from "../lib/hawala-copy";
import {
  hawalaMessage,
  hawalaSample,
  hawalaSettings,
  type HawalaSettings,
} from "../lib/hawala-model";
import { HawalaError, readHawalaSettings, saveHawalaSettings } from "../lib/hawalas";
import { getLocale } from "../lib/i18n";
import { radius, space, typography } from "../lib/tokens";
import { Button } from "./Button";
import { FormField, LTR_INPUT } from "./FormField";
import { HawalaPngPreview, HawalaSlipOptions } from "./HawalaSlipOptions";
import { SheetKeyboardAvoidingView, SheetScrollView } from "./PageSheet";
import { ProtectedModal } from "./ProtectedModal";
import { ScreenHeader } from "./SettingsScreen";
import { useSheetMotionPreference } from "./SheetBackdrop";
import { SheetSurface } from "./SheetSurface";

const invalidFields = {
  en: "Keep each field on one line. Remove any hidden characters from pasted text.",
  fa: "هر بخش را در یک سطر بنویسید و نشانه‌های پنهان متن کاپی‌شده را پاک کنید.",
  ps: "هره برخه په یوه کرښه ولیکئ او د کاپي شوي متن پټې نښې لرې کړئ.",
};

// Limit the decoded pixels and re-encode only the selected image. Preserve
// transparent logos when they fit. Never upload a picker URI or original EXIF.
async function chooseLogo(live: () => boolean) {
  const picker = await import("expo-image-picker");
  if (!live()) return;
  const selected = await picker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 1 });
  if (selected.canceled || !live()) return;
  const [{ ImageManipulator, SaveFormat }, { File }] = await Promise.all([
    import("expo-image-manipulator"),
    import("expo-file-system"),
  ]);
  const source = selected.assets[0].uri;
  const context = ImageManipulator.manipulate(source, { maxWidth: 400, maxHeight: 400 });
  try {
    const image = await context.renderAsync();
    try {
      for (const format of [SaveFormat.PNG, SaveFormat.JPEG]) {
        if (!live()) return;
        const { base64, uri } = await image.saveAsync({ base64: true, format, compress: 0.78 });
        if (uri !== source) {
          try {
            new File(uri).delete();
          } catch {
            /* cache eviction will remove it */
          }
        }
        const url = "data:image/" + format + ";base64," + base64;
        if (base64 && url.length <= 180000) return url;
      }
      throw new Error("Logo too large");
    } finally {
      image.release();
    }
  } finally {
    context.release();
  }
}

type Props = {
  vault: string;
  initial: HawalaSettings;
  current: () => boolean;
  onClose: () => void;
  onSaved: (settings: HawalaSettings) => void;
  onConflict: (settings: HawalaSettings) => void;
};

export function HawalaSettingsSheet({
  vault,
  initial,
  current,
  onClose,
  onSaved,
  onConflict,
}: Props) {
  const c = hawalaCopy[getLocale()];
  const rtl = useIsRTL();
  const dir = textDir(rtl);
  const reduced = useSheetMotionPreference();
  const [draft, setDraft] = useState(initial);
  const [busy, setBusy] = useState<"logo" | "save" | null>(null);
  const [error, setError] = useState("");
  const mounted = useRef(false);
  const working = useRef(false);
  const live = () => mounted.current && current();
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  function update(patch: Partial<HawalaSettings>) {
    setDraft((previous) => ({ ...previous, ...patch }));
    setError("");
  }
  async function run(task: "logo" | "save") {
    if (!live() || working.current) return;
    working.current = true;
    Keyboard.dismiss();
    setBusy(task);
    setError("");
    try {
      if (task === "logo") {
        const logo = await chooseLogo(live);
        if (logo && live()) update({ logo });
        return;
      }
      const session = await captureCurrentSession();
      if (!live()) return;
      try {
        const result = await saveHawalaSettings(session, vault, draft);
        if (live()) onSaved(result);
      } catch (e) {
        if (!(e instanceof HawalaError && e.code === "stale") || !live()) throw e;
        const fresh = await readHawalaSettings(session, vault, initial.calendar);
        if (!live()) return;
        setDraft(fresh);
        onConflict(fresh);
        setError(c.settingsStale);
      }
    } catch {
      if (live()) setError(task === "logo" ? c.invalidLogo : c.settingsFailed);
    } finally {
      working.current = false;
      if (mounted.current) setBusy(null);
    }
  }
  const close = () => {
    if (!working.current) onClose();
  };
  const sample = { ...hawalaSample, calendar: draft.calendar };
  let preview: HawalaSettings | null = null;
  try {
    preview = hawalaSettings(draft, draft.calendar);
  } catch {
    // Pasted text can include invisible line breaks or other invalid characters.
    // Keep it editable, but never feed it to either slip renderer.
  }
  return (
    <ProtectedModal
      visible
      sheet={busy ? "locked" : "guarded"}
      animationType={reduced ? "none" : "slide"}
      onRequestClose={close}
    >
      <SheetSurface fullScreen style={s.page}>
        <ScreenHeader title={c.settings} isRTL={rtl} onBack={close} backDisabled={!!busy} />
        <SheetKeyboardAvoidingView
          style={s.grow}
          behavior={Platform.OS === "ios" ? "padding" : "height"}
        >
          <SheetScrollView
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            contentContainerStyle={s.form}
            pointerEvents={busy ? "none" : "auto"}
          >
            <Text style={[s.label, dir]}>{c.amountMode}</Text>
            <HawalaSlipOptions
              kind="amountMode"
              value={draft.amount_mode ?? "commission"}
              onChange={(amount_mode) => update({ amount_mode })}
            />
            <Text style={[s.label, dir]}>{c.format}</Text>
            <HawalaSlipOptions
              kind="format"
              value={draft.format}
              onChange={(format) => update({ format })}
            />
            <Text style={[s.label, dir]}>{c.calendar}</Text>
            <HawalaSlipOptions
              kind="calendar"
              value={draft.calendar}
              onChange={(calendar) => update({ calendar })}
            />
            <View style={[s.row, rowDir(rtl)]}>
              <Text style={[s.label, dir, s.grow]}>{c.includeContacts}</Text>
              <Switch
                accessibilityLabel={c.includeContacts}
                value={draft.include_contacts}
                onValueChange={(include_contacts) => update({ include_contacts })}
              />
            </View>
            <Text style={[s.hint, dir]}>{c.contactsHint}</Text>
            <FormField
              label={c.company}
              value={draft.company}
              maxLength={100}
              placeholder={c.optional}
              onChangeText={(company) => update({ company })}
            />
            <FormField
              label={c.phones}
              style={LTR_INPUT}
              value={draft.phones}
              maxLength={100}
              placeholder={c.optional}
              onChangeText={(phones) => update({ phones: toAsciiDigits(phones) })}
            />
            <FormField
              label={c.office}
              value={draft.office}
              maxLength={180}
              placeholder={c.optional}
              onChangeText={(office) => update({ office })}
            />
            <FormField
              label={c.note}
              value={draft.note}
              maxLength={140}
              placeholder={c.optional}
              onChangeText={(note) => update({ note })}
            />
            <View style={[s.row, rowDir(rtl)]}>
              {!!draft.logo && (
                <Image
                  source={{ uri: draft.logo }}
                  accessibilityLabel={c.logo}
                  resizeMode="contain"
                  style={s.logo}
                />
              )}
              <View style={s.grow}>
                <Button
                  label={c.chooseLogo}
                  variant="secondary"
                  icon="image-outline"
                  onPress={() => run("logo")}
                  loading={busy === "logo"}
                />
              </View>
              {!!draft.logo && (
                <View style={s.grow}>
                  <Button
                    label={c.removeLogo}
                    variant="muted"
                    onPress={() => update({ logo: "" })}
                  />
                </View>
              )}
            </View>
            <Text style={[s.label, dir]}>{c.preview}</Text>
            {!preview ? (
              <Text accessibilityRole="alert" style={[s.error, dir]}>
                {invalidFields[getLocale()]}
              </Text>
            ) : preview.format === "image" ? (
              <HawalaPngPreview row={sample} settings={preview} />
            ) : (
              <Text style={[s.sample, textDir(true)]}>{hawalaMessage(sample, preview)}</Text>
            )}
          </SheetScrollView>
          <View style={s.footer}>
            {!!error && (
              <Text accessibilityRole="alert" style={[s.error, dir]}>
                {error}
              </Text>
            )}
            <Button
              label={c.save}
              fullWidth
              loading={busy === "save"}
              disabled={!!busy || !preview}
              onPress={() => run("save")}
            />
          </View>
        </SheetKeyboardAvoidingView>
      </SheetSurface>
    </ProtectedModal>
  );
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bgDefault },
  grow: { flex: 1, minWidth: 0 },
  row: { alignItems: "center", gap: space.sm },
  form: { padding: space.lg, gap: space.md },
  label: { ...typography.labelBold, color: colors.textDefault },
  hint: { ...typography.bodySm, color: colors.textSubtle },
  error: { ...typography.bodySm, color: colors.payText },
  logo: { width: 54, height: 54, borderRadius: radius.sm },
  sample: {
    ...typography.body,
    backgroundColor: colors.bgMuted,
    color: colors.textDefault,
    padding: space.md,
    borderRadius: radius.md,
  },
  footer: {
    padding: space.lg,
    gap: space.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.borderDefault,
  },
});
