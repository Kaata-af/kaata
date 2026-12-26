import type { TextInputInstance } from "react-native";
import { useRouter } from "expo-router";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import {
  accountFailureText,
  accountRefusal,
  CODE_LENGTH,
  countdownText,
  normalizeCodeInput,
} from "../lib/account-rules";
import {
  confirmAccount,
  type Confirmation,
  neededConfirmation,
  sendConfirmationCode,
} from "../lib/account-security";
import {
  accountChangeMayHaveSucceeded,
  captureCurrentSession,
  EmailAuthError,
  SessionChangedError,
  type SessionSnapshot,
  signOut,
} from "../lib/auth";
import { colors } from "../lib/colors";
import { getAppMeta, setAppMeta } from "../lib/db";
import { ltrIsolate, textDir, useIsRTL } from "../lib/direction";
import { fonts } from "../lib/fonts";
import { getLocale, t } from "../lib/i18n";
import { gutter, TOUCH_MIN, typography } from "../lib/tokens";
import {
  type AuthenticatorCode,
  AuthenticatorCodeField,
  authenticatorCodeProblem,
  NO_CODE,
} from "./AuthenticatorCodeField";
import { Button } from "./Button";
import { FormField, LTR_INPUT } from "./FormField";
import { LoadingIndicator } from "./LoadingIndicator";
import { SHEET_EXIT_MS } from "./OptionSheet";
import { SheetKeyboardAvoidingView, SheetScrollView } from "./PageSheet";
import { PasswordField } from "./PasswordField";
import { ProtectedModal } from "./ProtectedModal";
import { ScreenHeader } from "./SettingsScreen";

// "Confirm it's you" (docs/kaata-accounts.md §6, 15). A change to how an account
// opens is refused with confirm_required when the last sign-in is a while ago.
// The question comes up over the page, and the change runs again afterwards.

/** They closed the question, so the change was not made. Nothing to tell them. */
export class NotConfirmed extends Error {
  constructor() {
    super("not_confirmed");
    this.name = "NotConfirmed";
  }
}

/** Makes a change to the account, asking first who it is when the server wants to know. */
export type Confirmed = <T>(change: () => Promise<T>) => Promise<T>;

/** Only the hint and timing survive a trip to the mail app. */
type Mailed = { email: string; at: number; next: number };
const CODE_LASTS_MS = 15 * 60_000;
const mailKey = (accountId: string) => `account_confirmation_mail:${accountId}`;

async function waitingForCode(accountId: string | null, email: string): Promise<Mailed | null> {
  if (!accountId) return null;
  try {
    const saved: Mailed | null = JSON.parse((await getAppMeta(mailKey(accountId))) ?? "null");
    if (saved?.email !== email || !Number.isFinite(saved.next)) return null;
    return Math.abs(Date.now() - saved.at) < CODE_LASTS_MS ? saved : null;
  } catch {
    return null;
  }
}

async function rememberCode(accountId: string | null, mailed: Mailed | null): Promise<void> {
  if (accountId)
    await setAppMeta(mailKey(accountId), mailed ? JSON.stringify(mailed) : "").catch(() => {});
}

async function currentConfirmationSession(expected: SessionSnapshot): Promise<SessionSnapshot> {
  const current = await captureCurrentSession();
  if (current.bindingVersion !== expected.bindingVersion || current.accountId !== expected.accountId) {
    throw new SessionChangedError();
  }
  return current;
}
// ref + setTimeout, never autoFocus (Android opens no keyboard mid-transition).
const FOCUS_DELAY_MS = 280;

type Question = {
  session: SessionSnapshot;
  methods: Confirmation[];
  email: string;
  waiting: Mailed | null;
  answered: Promise<boolean>;
  /** null after signing out: /sign-in takes the page's place, so the page is not
   * told. It might go back, and that would close /sign-in. */
  answer: (confirmed: boolean | null) => void;
};

export function useAccountConfirmation(): { confirmed: Confirmed; question: ReactNode } {
  const [asked, setAsked] = useState<Question | null>(null);
  // Two changes that wait at the same time get one answer.
  const open = useRef<Question | null>(null);
  const left = useRef(false);
  useEffect(() => {
    left.current = false;
    return () => {
      left.current = true;
      open.current?.answer(false);
    };
  }, []);

  async function ask(
    session: SessionSnapshot,
    methods: Confirmation[],
    email: string,
  ): Promise<boolean> {
    const waiting = methods.includes("email")
      ? await waitingForCode(session.accountId, email)
      : null;
    // The dialog or sheet that led here has to be gone: two native windows at
    // once leave the second one blank.
    await new Promise((done) => setTimeout(done, SHEET_EXIT_MS));
    const current = await currentConfirmationSession(session);
    if (left.current) return false;
    if (open.current) return open.current.answered;
    let settle!: (confirmed: boolean) => void;
    const answered = new Promise<boolean>((resolve) => {
      settle = resolve;
    });
    const question: Question = {
      session: current,
      methods,
      email,
      waiting,
      answered,
      answer(confirmed) {
        if (open.current !== question) return;
        open.current = null;
        setAsked(null);
        if (confirmed !== null) settle(confirmed);
      },
    };
    open.current = question;
    setAsked(question);
    return answered;
  }

  const confirmed: Confirmed = async (change) => {
    const session = await captureCurrentSession();
    for (;;) {
      try {
        return await change();
      } catch (err) {
        const needed = neededConfirmation(err);
        if (!needed) throw err;
        if (!(await ask(session, needed.methods, needed.email ?? ""))) throw new NotConfirmed();
        await currentConfirmationSession(session);
      }
    }
  };

  return { confirmed, question: asked ? <ConfirmSheet {...asked} /> : null };
}

/** The question itself. Exported for its self-test. */
export function ConfirmSheet({ session, methods, email, answer, waiting }: Question) {
  const router = useRouter();
  const isRTL = useIsRTL();
  const mailed = useRef(waiting);
  // Without any of them, only a new sign-in shows who it is.
  const [method, setMethod] = useState<Confirmation | null>(
    waiting && methods.includes("email") ? "email" : (methods[0] ?? null),
  );
  const [sent, setSent] = useState(!!waiting);
  const [nextAt, setNextAt] = useState(waiting?.next ?? 0);
  const [now, setNow] = useState(Date.now());
  const [value, setValue] = useState("");
  const [code, setCode] = useState<AuthenticatorCode>(NO_CODE);
  const [busy, setBusy] = useState<null | "submit" | "resend">(null);
  const busyRef = useRef(false);
  const [error, setError] = useState<{ text: string; field?: boolean } | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const input = useRef<TextInputInstance>(null);
  const mailing = method === "email" && !sent;
  const other = methods.find((name) => name !== method);
  const remaining = Math.max(0, Math.ceil((nextAt - now) / 1000));

  useEffect(() => {
    if (nextAt <= Date.now()) return;
    const timer = setInterval(() => {
      const at = Date.now();
      setNow(at);
      if (at >= nextAt) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [nextAt]);

  useEffect(() => {
    if (method !== "password" && !(method === "email" && sent)) return;
    const timer = setTimeout(() => input.current?.focus(), FOCUS_DELAY_MS);
    return () => clearTimeout(timer);
  }, [method, sent]);

  async function run(kind: "submit" | "resend", work: () => Promise<void>) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(kind);
    setError(null);
    setInfo(null);
    try {
      await work();
    } catch (err) {
      if (err instanceof SessionChangedError) {
        // A confirmation from the old account must not resume the change.
        answer(false);
        return;
      }
      // The server now requires a different method or no further confirmation.
      if (
        err instanceof EmailAuthError &&
        (err.reason === "mfa_required" || err.reason === "confirm_unavailable")
      ) {
        await rememberCode(session.accountId, null);
        answer(true);
        return;
      }
      const refusal = accountRefusal(err);
      const field = refusal?.field === "code" || refusal?.field === "currentPassword";
      if (field) clear();
      setError({ text: accountFailureText(err), field });
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  }

  function clear() {
    setValue("");
    setCode((current) => ({ ...current, value: "" }));
  }

  const mailCode = (kind: "submit" | "resend") =>
    run(kind, async () => {
      const at = Date.now();
      const before = mailed.current;
      let entry: Mailed;
      let uncertain = false;
      try {
        const wait = await sendConfirmationCode(session, getLocale());
        entry = { email, at, next: at + wait * 1000 };
      } catch (err) {
        const tooSoon = err instanceof EmailAuthError && err.extra.limit === "minute";
        uncertain = accountChangeMayHaveSucceeded(err);
        if (!tooSoon && !uncertain) throw err;
        // A minute limit means a recent mail. With a lost answer, it may also
        // be on the way, so let them enter the code or request another one.
        entry = {
          email,
          at: tooSoon ? (before?.at ?? at) : at,
          next: tooSoon ? at + (err.extra.retryAfterS ?? 60) * 1000 : (before?.next ?? 0),
        };
      }
      mailed.current = entry;
      await rememberCode(session.accountId, entry);
      setNow(Date.now());
      setNextAt(entry.next);
      setSent(true);
      if (uncertain) setInfo(t("security.unsureMail"));
      else if (kind === "resend") setInfo(t("auth.email.code.resent"));
    });

  async function submit() {
    if (busyRef.current) return;
    if (!method) {
      return run("submit", async () => {
        await signOut();
        answer(null);
        router.replace("/sign-in");
      });
    }
    if (mailing) return mailCode("submit");
    const missing =
      method === "authenticator"
        ? authenticatorCodeProblem(code)
        : method === "email"
          ? value.length === CODE_LENGTH
            ? null
            : t("auth.email.codeRequired")
          : value.trim()
            ? null
            : t("auth.email.passwordRequired");
    if (missing) return setError({ text: missing, field: true });
    await run("submit", async () => {
      await confirmAccount(session, method, method === "authenticator" ? code.value.trim() : value);
      await rememberCode(session.accountId, null);
      answer(true);
    });
  }

  function switchTo(next: Confirmation) {
    clear();
    setError(null);
    setInfo(null);
    setMethod(next);
    if (next === "email" && !sent) void mailCode("submit");
  }

  function link(label: string, onPress: () => void, spinning = false) {
    return (
      <Pressable
        onPress={onPress}
        disabled={busy !== null}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ disabled: busy !== null, busy: spinning }}
        style={({ pressed }) => [
          styles.link,
          pressed && { opacity: 0.6 },
          busy !== null && !spinning && { opacity: 0.5 },
        ]}
      >
        {spinning ? (
          <LoadingIndicator color={colors.textSubtle} />
        ) : (
          <Text style={[styles.linkText, textDir(isRTL)]}>{label}</Text>
        )}
      </Pressable>
    );
  }

  const address = ltrIsolate(email);
  const fieldError = error?.field ? error.text : null;
  const dismiss = () => {
    if (!busyRef.current) answer(false);
  };
  return (
    <ProtectedModal
      sheet={busy ? "locked" : "dismissible"}
      visible
      animationType="slide"
      onRequestClose={dismiss}
    >
      <SafeAreaView style={styles.page}>
        <ScreenHeader
          title={t("security.confirm")}
          onBack={dismiss}
          backLabel={t("common.cancel")}
          backDisabled={busy !== null}
          isRTL={isRTL}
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
            <Text style={[styles.body, textDir(isRTL)]}>
              {method === "password"
                ? t("security.confirmPassword")
                : method === "authenticator"
                  ? t("security.confirmAuthenticator")
                  : method === "email"
                    ? t(sent ? "security.codeSent" : "security.confirmEmail", { email: address })
                    : t("security.signInAgain")}
            </Text>
            <View style={styles.gap} />
            {method === "password" ? (
              <PasswordField
                ref={input}
                label={t("auth.email.password")}
                value={value}
                onChangeText={(text) => {
                  setValue(text);
                  setError(null);
                }}
                autoComplete="current-password"
                textContentType="password"
                editable={busy === null}
                returnKeyType="go"
                onSubmitEditing={() => void submit()}
                error={fieldError}
              />
            ) : method === "email" && sent ? (
              <FormField
                ref={input}
                label={t("auth.email.code.label")}
                value={value}
                onChangeText={(text) => {
                  setValue(normalizeCodeInput(text));
                  setError(null);
                }}
                keyboardType="number-pad"
                autoComplete="one-time-code"
                textContentType="oneTimeCode"
                autoCorrect={false}
                editable={busy === null}
                returnKeyType="go"
                onSubmitEditing={() => void submit()}
                style={[LTR_INPUT, styles.codeInput]}
                error={fieldError}
              />
            ) : method === "authenticator" ? (
              <AuthenticatorCodeField
                code={code}
                onChange={(next) => {
                  setCode(next);
                  setError(null);
                }}
                onSubmit={() => void submit()}
                disabled={busy !== null}
                error={fieldError}
                focus
              />
            ) : null}
            {error && !error.field ? (
              <Text style={[styles.error, textDir(isRTL)]} accessibilityLiveRegion="polite">
                {error.text}
              </Text>
            ) : null}
            {info ? (
              <Text style={[styles.info, textDir(isRTL)]} accessibilityLiveRegion="polite">
                {info}
              </Text>
            ) : null}
            <Button
              label={t(
                !method
                  ? "menu.account.signOut"
                  : mailing
                    ? "auth.email.sendCode"
                    : "security.confirmNow",
              )}
              onPress={() => void submit()}
              loading={busy === "submit"}
              disabled={busy !== null}
              fullWidth
            />
            {method === "email" && sent ? (
              <>
                <Text style={[styles.note, textDir(isRTL)]}>{t("auth.email.code.spam")}</Text>
                {remaining > 0 ? (
                  <Text style={styles.countdown}>
                    {t("auth.email.code.resendIn", { time: ltrIsolate(countdownText(remaining)) })}
                  </Text>
                ) : (
                  link(
                    t("auth.email.code.resend"),
                    () => void mailCode("resend"),
                    busy === "resend",
                  )
                )}
              </>
            ) : null}
            {other
              ? link(t(other === "email" ? "security.useEmail" : "security.usePassword"), () =>
                  switchTo(other),
                )
              : null}
          </SheetScrollView>
        </SheetKeyboardAvoidingView>
      </SafeAreaView>
    </ProtectedModal>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bgDefault },
  content: { paddingHorizontal: gutter.settings, paddingTop: 20, paddingBottom: 48 },
  gap: { height: 20 },
  body: { ...typography.body, color: colors.textDefault },
  note: { ...typography.bodySm, color: colors.textSubtle, marginTop: 12 },
  // Six Latin digits: mono, spaced, a size up (LTR in every language).
  codeInput: { fontFamily: fonts.monoMedium, fontSize: 20, letterSpacing: 4 },
  countdown: {
    ...typography.body,
    fontFamily: fonts.sansMedium,
    color: colors.textMuted,
    textAlign: "center",
    paddingVertical: 12,
  },
  link: {
    alignSelf: "center",
    justifyContent: "center",
    minHeight: TOUCH_MIN,
    marginTop: 4,
    paddingHorizontal: 12,
  },
  linkText: {
    ...typography.body,
    fontFamily: fonts.sansMedium,
    color: colors.textSubtle,
    textDecorationLine: "underline",
    textAlign: "center",
  },
  error: {
    ...typography.bodySm,
    fontFamily: fonts.sansMedium,
    color: colors.danger,
    marginBottom: 12,
  },
  info: {
    ...typography.bodySm,
    fontFamily: fonts.sansMedium,
    color: colors.textEmphasis,
    marginBottom: 12,
  },
});
