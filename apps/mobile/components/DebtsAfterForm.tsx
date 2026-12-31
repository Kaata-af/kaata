import { Ionicons } from "@expo/vector-icons";
import { type ComponentProps, useDeferredValue, useMemo, useRef, useState } from "react";
import {
  Keyboard,
  Pressable,
  StyleSheet,
  Text,
  type TextInputInstance,
  useWindowDimensions,
  View,
} from "react-native";
import { colors } from "../lib/colors";
import { splitSearchQuery } from "../lib/contacts-merge";
import type { DeviceContact } from "../lib/contacts-sync";
import { debtsAfterCopy } from "../lib/debts-after-copy";
import { DEBTS_AFTER_NAME_MAX, isDebtsAfterName, isDebtsAfterPhone } from "../lib/debts-after-model";
import { toAsciiDigits } from "../lib/digits";
import { ltrIsolate, textDir, useIsRTL } from "../lib/direction";
import { fonts } from "../lib/fonts";
import { getLocale, t } from "../lib/i18n";
import {
  getCountry,
  getCurrentDefaultCountryCode,
  inferCountryFromE164,
  normalizePhone,
} from "../lib/phone";
import { searchContacts } from "../lib/search";
import { icon, radius, space, TOUCH_MIN, typography } from "../lib/tokens";
import { useDeviceContacts } from "../lib/use-device-contacts";
import { Button } from "./Button";
import { CountryPickerSheet } from "./CountryPickerSheet";
import { FormField, LTR_INPUT } from "./FormField";
import { NavRow } from "./SettingsScreen";

const CONTACTS = 6;

type Action = Pick<ComponentProps<typeof Button>, "label" | "onPress" | "loading" | "disabled">;

/** Two buttons: the black one on the right in every language, the other to its left.
 * Large letters get a line of their own, black first. */
export function ActionPair({ main, other }: { main: Action; other: Action }) {
  const { fontScale = 1 } = useWindowDimensions();
  const black = <Button {...main} size="hero" fullWidth fullHeight />;
  const white = <Button {...other} size="hero" variant="secondary" fullWidth fullHeight />;
  return fontScale > 1.3 ? (
    <View style={styles.stack}>
      {black}
      {white}
    </View>
  ) : (
    <View style={styles.pair}>
      <View style={styles.half}>{white}</View>
      <View style={styles.half}>{black}</View>
    </View>
  );
}

/** Who pays my debts: a name and, if there is one, a number. The same form in the
 * setup and on the page itself. It keeps nothing until the owner saves. */
export function DebtsAfterForm({
  initial,
  onSave,
  otherLabel,
  onOther,
  focusInput,
  blurInput,
}: {
  initial: { name: string; phone: string };
  /** Resolves when it is kept on the phone. */
  onSave: (name: string, phone: string) => Promise<void>;
  /** The white button: "Later" in the setup, "Cancel" on the page. */
  otherLabel: string;
  onOther: () => void;
  focusInput: (input: TextInputInstance | null) => void;
  blurInput: (input: TextInputInstance | null) => void;
}) {
  const rtl = useIsRTL();
  const dir = textDir(rtl);
  const { fontScale = 1 } = useWindowDimensions();
  const c = debtsAfterCopy[getLocale()];
  const [name, setName] = useState(initial.name);
  const [country, setCountry] = useState(() =>
    initial.phone ? inferCountryFromE164(initial.phone) : getCurrentDefaultCountryCode(),
  );
  const [phone, setPhone] = useState(() => {
    const { dialCode } = getCountry(inferCountryFromE164(initial.phone));
    return initial.phone.startsWith(dialCode)
      ? initial.phone.slice(dialCode.length)
      : initial.phone;
  });
  const [nameError, setNameError] = useState<string | null>(null);
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const [countries, setCountries] = useState(false);
  const [picking, setPicking] = useState(false);
  const nameRef = useRef<TextInputInstance>(null);
  const phoneRef = useRef<TextInputInstance>(null);

  const device = useDeviceContacts();
  const { access } = device;
  const query = useDeferredValue(name.trim());
  // The name that is being typed is also the search. It never leaves the phone.
  const found = useMemo(() => {
    if (!picking || !access?.granted) return [];
    const { first, last, phoneDigits } = splitSearchQuery(query);
    return searchContacts(first, last, phoneDigits, access.contacts).slice(0, CONTACTS);
  }, [picking, access, query]);

  function pickFromContacts() {
    setPicking(true);
    if (!access?.granted) void device.requestAccess();
  }
  function choose(contact: DeviceContact) {
    // A number without a country gets the one that stands in the form, as if it was typed.
    const saved = normalizePhone(contact.phone, contact.countryCode ?? country);
    const typed = saved?.startsWith(getCountry(country).dialCode) && !contact.countryCode;
    const code = saved && !typed ? inferCountryFromE164(saved) : country;
    const { dialCode } = getCountry(code);
    setName(Array.from(contact.name).slice(0, DEBTS_AFTER_NAME_MAX).join(""));
    setCountry(code);
    setPhone(saved?.startsWith(dialCode) ? saved.slice(dialCode.length) : (saved ?? toAsciiDigits(contact.phone ?? "")));
    setNameError(null);
    setPhoneError(null);
    setPicking(false);
    Keyboard.dismiss();
  }

  async function save() {
    if (saving.current) return;
    if (!isDebtsAfterName(name)) {
      setNameError(t("onboarding.nameRequired"));
      nameRef.current?.focus();
      return;
    }
    const number = phone.trim() ? normalizePhone(phone, country) : "";
    if (number === null || (number && !isDebtsAfterPhone(number))) {
      setPhoneError(t("personAdd.phone.invalid"));
      phoneRef.current?.focus();
      return;
    }
    saving.current = true;
    setBusy(true);
    setFailed(false);
    Keyboard.dismiss();
    try {
      await onSave(name, number);
    } catch {
      saving.current = false;
      setBusy(false);
      setFailed(true);
    }
  }

  const dial = getCountry(country);
  return (
    <View>
      <FormField
        ref={nameRef}
        testID="debts-after-name"
        label={c.name}
        value={name}
        editable={!busy}
        maxLength={DEBTS_AFTER_NAME_MAX}
        autoCapitalize="words"
        autoCorrect={false}
        returnKeyType="next"
        submitBehavior="submit"
        onSubmitEditing={() => phoneRef.current?.focus()}
        onFocus={() => focusInput(nameRef.current)}
        onBlur={() => blurInput(nameRef.current)}
        onChangeText={(text) => {
          setName(text);
          setNameError(null);
        }}
        error={nameError}
      />
      <View style={styles.contacts}>
        {found.map((contact) => (
          <NavRow
            key={contact.id}
            icon="person-outline"
            label={contact.name}
            labelLines={2}
            hint={contact.phone ? ltrIsolate(contact.phone) : t("contacts.noPhone")}
            onPress={() => choose(contact)}
            isRTL={rtl}
            style={styles.contact}
          />
        ))}
        {picking && access?.granted && !found.length ? (
          <Text style={[styles.hint, dir]}>
            {access.contacts.length
              ? t("contacts.empty.noMatch", { query })
              : t("contacts.empty.none")}
          </Text>
        ) : null}
        {device.failed ? (
          <Text style={[styles.hint, dir]}>{t("personAdd.contacts.failed")}</Text>
        ) : null}
        {!picking || !access?.granted || access.limited ? (
          <Button
            variant="secondary"
            icon="people-outline"
            label={
              picking && access?.limited
                ? t("personAdd.contacts.manage")
                : picking && access?.granted === false && !access.canAskAgain
                  ? t("personAdd.contacts.openSettings")
                  : c.contacts
            }
            disabled={busy || device.busy}
            fullWidth
            onPress={() => {
              if (picking) void device.requestAccess();
              else pickFromContacts();
            }}
          />
        ) : null}
      </View>

      <Text style={[styles.label, dir]}>{c.phone}</Text>
      {/* A number reads from the left in every language, and so does its row. */}
      <View style={styles.phoneRow}>
        {/* design-ok press: the country in front of a number, as on every page that asks for one */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("country.title")}
          accessibilityValue={{ text: dial.dialCode }}
          disabled={busy}
          onPress={() => {
            Keyboard.dismiss();
            setCountries(true);
          }}
          style={({ pressed }) => [styles.country, pressed && styles.pressed]}
        >
          <Text style={styles.flag}>{dial.flag}</Text>
          <Text style={styles.dial}>{ltrIsolate(dial.dialCode)}</Text>
          <Ionicons name="chevron-down" size={icon.trailing} color={colors.textMuted} />
        </Pressable>
        <View style={[styles.number, fontScale > 1.3 && styles.ownLine]}>
          <FormField
            ref={phoneRef}
            testID="debts-after-phone"
            style={[LTR_INPUT, styles.digits]}
            value={phone}
            editable={!busy}
            accessibilityLabel={c.phone}
            hint={c.phoneHint}
            error={phoneError}
            keyboardType="phone-pad"
            returnKeyType="done"
            onSubmitEditing={() => void save()}
            onFocus={() => focusInput(phoneRef.current)}
            onBlur={() => blurInput(phoneRef.current)}
            onChangeText={(text) => {
              setPhone(toAsciiDigits(text));
              setPhoneError(null);
            }}
          />
        </View>
      </View>
      {failed ? (
        <Text style={[styles.failed, dir]} accessibilityLiveRegion="polite">
          {t("entry.saveFailed")}
        </Text>
      ) : null}

      <ActionPair
        main={{ label: c.save, onPress: () => void save(), loading: busy }}
        other={{ label: otherLabel, onPress: onOther, disabled: busy }}
      />

      <CountryPickerSheet
        visible={countries}
        selectedCode={country}
        onSelect={(code) => {
          setCountry(code);
          setPhoneError(null);
        }}
        onDismiss={() => setCountries(false)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  pair: { flexDirection: "row", gap: space.md, alignItems: "stretch" },
  half: { flex: 1, minWidth: 0 },
  stack: { gap: space.md },
  contacts: { marginTop: -space.sm, marginBottom: space.xl, gap: space.sm },
  // The card and the page around it already keep the sides free.
  contact: { paddingHorizontal: 0 },
  label: { ...typography.bodySm, fontFamily: fonts.sansMedium, color: colors.textDefault, marginBottom: space.sm },
  phoneRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "flex-start", gap: space.sm },
  number: { flex: 1, minWidth: 0 },
  // Large digits: the whole number stays in sight.
  ownLine: { flexBasis: "100%" },
  digits: { fontFamily: fonts.monoRegular },
  country: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
    minHeight: TOUCH_MIN,
    paddingHorizontal: space.md,
    borderWidth: 1,
    borderColor: colors.borderDefault,
    borderRadius: radius.sm,
    backgroundColor: colors.bgDefault,
  },
  flag: typography.title,
  dial: { ...typography.numMeta, color: colors.textEmphasis },
  hint: { ...typography.bodySm, color: colors.textSubtle },
  failed: { ...typography.bodySm, color: colors.danger, marginBottom: space.md },
  pressed: { backgroundColor: colors.bgMuted },
});
