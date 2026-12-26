import type { TextInputInstance } from "react-native";
import { useEffect, useRef } from "react";
import { Pressable, StyleSheet, Text } from "react-native";
import { CODE_LENGTH, normalizeCodeInput } from "../lib/account-rules";
import { colors } from "../lib/colors";
import { textDir, useIsRTL } from "../lib/direction";
import { toAsciiDigits } from "../lib/digits";
import { fonts } from "../lib/fonts";
import { t } from "../lib/i18n";
import { TOUCH_MIN, typography } from "../lib/tokens";
import { FormField, LTR_INPUT } from "./FormField";

/** What is typed, and whether it's one of the codes that were saved for a lost phone. */
export type AuthenticatorCode = { value: string; recovery: boolean };
export const NO_CODE: AuthenticatorCode = { value: "", recovery: false };

/** What is missing before it can be sent, or null. */
export function authenticatorCodeProblem({ value, recovery }: AuthenticatorCode): string | null {
  if (recovery) return value.trim() ? null : t("security.recoveryCodeHelp");
  return value.length === CODE_LENGTH ? null : t("security.firstCode");
}

// ref + setTimeout, never autoFocus (Android opens no keyboard mid-transition).
const FOCUS_DELAY_MS = 280;

/** The code from the authenticator app, or a recovery code instead. */
export function AuthenticatorCodeField(props: {
  code: AuthenticatorCode;
  onChange: (code: AuthenticatorCode) => void;
  onSubmit: () => void;
  disabled: boolean;
  error?: string | null;
  /** While two-step verification is being turned on there are no recovery codes yet. */
  appOnly?: boolean;
  /** Opens the keyboard when the field appears. */
  focus?: boolean;
  focusInput?: (input: TextInputInstance | null) => void;
  blurInput?: (input: TextInputInstance | null) => void;
}) {
  const isRTL = useIsRTL();
  const input = useRef<TextInputInstance>(null);
  const { value, recovery } = props.code;
  const switched = useRef(false);
  useEffect(() => {
    if (!props.focus && !switched.current) return;
    const timer = setTimeout(() => input.current?.focus(), FOCUS_DELAY_MS);
    return () => clearTimeout(timer);
    // Only a new field moves the focus.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recovery]);
  // Android closes the keyboard while a code is being checked. A refused one is
  // typed again.
  const again = !!props.error && !props.disabled;
  useEffect(() => {
    if (!again) return;
    const timer = setTimeout(() => input.current?.focus(), FOCUS_DELAY_MS);
    return () => clearTimeout(timer);
  }, [again]);

  const other = t(recovery ? "security.useApp" : "security.useRecovery");
  return (
    <>
      <FormField
        // Android keeps the old keyboard when only keyboardType changes.
        key={String(recovery)}
        ref={input}
        onFocus={() => props.focusInput?.(input.current)}
        onBlur={() => props.blurInput?.(input.current)}
        label={t(recovery ? "security.recoveryCode" : "security.appCode")}
        hint={t(recovery ? "security.recoveryCodeHelp" : "security.appCodeHelp")}
        value={value}
        onChangeText={(text) =>
          props.onChange({
            recovery,
            value: recovery ? toAsciiDigits(text).slice(0, 24) : normalizeCodeInput(text),
          })
        }
        keyboardType={recovery ? "default" : "number-pad"}
        autoCapitalize={recovery ? "characters" : "none"}
        autoComplete={recovery ? "off" : "2fa-app-otp"}
        textContentType={recovery ? "none" : "oneTimeCode"}
        autoCorrect={false}
        spellCheck={false}
        editable={!props.disabled}
        returnKeyType="go"
        onSubmitEditing={props.onSubmit}
        style={[LTR_INPUT, styles.input]}
        error={props.error}
      />
      {props.appOnly ? null : (
        <Pressable
          onPress={() => {
            switched.current = true;
            props.onChange({ value: "", recovery: !recovery });
          }}
          disabled={props.disabled}
          accessibilityRole="button"
          accessibilityLabel={other}
          accessibilityState={{ disabled: props.disabled }}
          style={({ pressed }) => [
            styles.link,
            pressed && { opacity: 0.6 },
            props.disabled && { opacity: 0.5 },
          ]}
        >
          <Text style={[styles.linkText, textDir(isRTL)]}>{other}</Text>
        </Pressable>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  // Latin letters and digits: mono, spaced, a size up (LTR in every language).
  input: { fontFamily: fonts.monoMedium, fontSize: 20, letterSpacing: 4 },
  link: {
    alignSelf: "center",
    justifyContent: "center",
    minHeight: TOUCH_MIN,
    marginTop: -8,
    marginBottom: 8,
    paddingHorizontal: 12,
  },
  linkText: {
    ...typography.body,
    fontFamily: fonts.sansMedium,
    color: colors.textSubtle,
    textDecorationLine: "underline",
    textAlign: "center",
  },
});
