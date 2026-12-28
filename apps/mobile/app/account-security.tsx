// Account settings → Security (docs/kaata-accounts.md §6, 13 to 16): how the
// account is opened, and where it is open now. The web has the same page, with
// the same rules and words, in AccountSecurity.tsx.

import { useRouter } from "expo-router";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { NotConfirmed, useAccountConfirmation } from "../components/AccountConfirm";
import { AccountSessions, useAccountRead } from "../components/AccountSessions";
import { Button } from "../components/Button";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { GoogleGIcon } from "../components/GoogleGIcon";
import { LoadingIndicator } from "../components/LoadingIndicator";
import {
  NavRow,
  ScreenHeader,
  SectionGap,
  SectionHeader,
  SettingRow,
} from "../components/SettingsScreen";
import { useToast } from "../components/Toast";
import { connectFailureText } from "../lib/account-rules";
import {
  connectProvider,
  disconnectProvider,
  fetchAccountSecurity,
  newCodesRoute,
  type Provider,
  turnOffTwoStep,
} from "../lib/account-security";
import {
  type AccountMe,
  accountChangeMayHaveSucceeded,
  acquireProviderToken,
  applyForCurrentSession,
  cacheSessionEmail,
  captureCurrentSession,
  isAppleSignInAvailable,
  isCancellation,
  isGoogleSignInAvailable,
  refreshAppleSignInAvailability,
  removePassword,
  SessionChangedError,
  type SessionSnapshot,
} from "../lib/auth";
import { colors } from "../lib/colors";
import { getSessionAccountIdSync, onAccountIdentityChanged } from "../lib/db-tx";
import { ltrIsolate, textDir, useIsRTL } from "../lib/direction";
import { getLocale, t } from "../lib/i18n";
import { faDigits } from "../lib/jalali";
import { gutter, space, typography } from "../lib/tokens";

export default function AccountSecurityScreen() {
  const router = useRouter();
  const isRTL = useIsRTL();
  const accountId = useSyncExternalStore(
    onAccountIdentityChanged,
    getSessionAccountIdSync,
    getSessionAccountIdSync,
  );
  return (
    <SafeAreaView style={styles.screen}>
      <ScreenHeader title={t("security.title")} onBack={() => router.back()} isRTL={isRTL} />
      {accountId ? (
        // The key: nothing of one account, read or asked, is left for the next.
        <Security key={accountId} accountId={accountId} isRTL={isRTL} />
      ) : (
        <SignInRow hint={t("common.signInToContinue")} isRTL={isRTL} />
      )}
    </SafeAreaView>
  );
}

function SignInRow({ hint, isRTL }: { hint: string; isRTL: boolean }) {
  const router = useRouter();
  return (
    <NavRow
      icon="log-in-outline"
      label={t("menu.account.signIn.choose")}
      hint={hint}
      hintLines={3}
      onPress={() => router.replace("/sign-in")}
      isRTL={isRTL}
      isLast
    />
  );
}

type Part = Provider | "password" | "twoStep";
type Question = { title: string; body: string; confirm: string; onConfirm: () => void };

function Security({ accountId, isRTL }: { accountId: string; isRTL: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const {
    value: me,
    error: readError,
    loading,
    load,
    replace,
  } = useAccountRead(accountId, fetchAccountSecurity);
  const { confirmed, question: confirmation } = useAccountConfirmation();
  // A change here can sign other devices out.
  const [changes, setChanges] = useState(0);
  const [busy, setBusy] = useState<Part | null>(null);
  const running = useRef(false);
  const [error, setError] = useState<{ part: Part; text: string } | null>(null);
  // The question keeps its words while its dialog fades out.
  const [question, setQuestion] = useState<Question | null>(null);
  const [asking, setAsking] = useState(false);
  const [appleAvailable, setAppleAvailable] = useState(isAppleSignInAvailable);
  useEffect(() => {
    let alive = true;
    void refreshAppleSignInAvailability().then((ok) => {
      if (alive) setAppleAvailable(ok);
    });
    return () => {
      alive = false;
    };
  }, []);

  const methods = me?.signInMethods ?? [];
  const several = methods.length > 1;
  const password = methods.find((each) => each.provider === "email");
  const twoStep = me?.twoStep.enabled ?? false;
  const codesLeft = me?.twoStep.recoveryCodesLeft ?? 0;
  const providers = (["google", "apple"] as const).filter(
    (provider) =>
      methods.some((each) => each.provider === provider) ||
      (provider === "google" ? isGoogleSignInAvailable() : appleAvailable),
  );

  function reload() {
    void load();
    setChanges((count) => count + 1);
  }

  // One change at a time, for the session it was started in.
  async function change(
    part: Part,
    done: string,
    make: (session: SessionSnapshot) => Promise<AccountMe>,
  ) {
    if (running.current) return;
    running.current = true;
    setBusy(part);
    setError(null);
    try {
      const session = await captureCurrentSession();
      if (session.accountId !== accountId) throw new SessionChangedError();
      const next = await make(session);
      replace(next);
      setChanges((count) => count + 1);
      toast.push(done, "success");
      await cacheSessionEmail(session, next.email).catch(() => {});
    } catch (err) {
      if (
        isCancellation(err) ||
        err instanceof NotConfirmed ||
        err instanceof SessionChangedError
      ) {
        return;
      }
      const provider = part === "google" || part === "apple" ? t(`provider.${part}`) : "";
      setError({
        part,
        text: accountChangeMayHaveSucceeded(err)
          ? t("security.unsure")
          : connectFailureText(err, provider),
      });
      setAppleAvailable(isAppleSignInAvailable());
      // It may have gone through all the same, or the page was out of date.
      reload();
    } finally {
      running.current = false;
      setBusy(null);
    }
  }

  const connect = (provider: Provider) =>
    change(
      provider,
      t("security.isConnected", { provider: t(`provider.${provider}`) }),
      async (session) => {
        const { token, requireLive } = await acquireProviderToken(provider);
        return confirmed(async () => {
          // The question may have taken longer than the token lives.
          requireLive();
          return connectProvider(session, provider, token, getLocale());
        });
      },
    );

  function ask(next: Question) {
    setQuestion(next);
    setAsking(true);
  }

  // What signs phones out has to say which of them can't come back.
  const withOldPhones = (text: string) =>
    twoStep ? `${text}\n\n${t("security.oldPhones")}` : text;

  function askDisconnect(provider: Provider) {
    const name = t(`provider.${provider}`);
    // Google and the password often have the same address. Its owner can then
    // sign in with that Google account again.
    const email = methods.find((each) => each.provider === provider)?.email;
    const staysOpen =
      !!email &&
      methods.some(
        (each) => each.provider !== provider && each.email?.toLowerCase() === email.toLowerCase(),
      );
    ask({
      title: t("security.askDisconnect", { provider: name }),
      body: withOldPhones(
        staysOpen
          ? t("security.askDisconnectSameEmail", { provider: name, email: ltrIsolate(email) })
          : t("security.askDisconnectBody", { provider: name }),
      ),
      confirm: t("security.disconnect"),
      onConfirm: () =>
        void change(provider, t("security.isDisconnected", { provider: name }), (session) =>
          confirmed(() => disconnectProvider(session, provider, getLocale())),
        ),
    });
  }

  function askRemovePassword(account: AccountMe) {
    ask({
      title: t("accountPassword.remove.title"),
      body: withOldPhones(t("accountPassword.remove.body")),
      confirm: t("accountPassword.remove.cta"),
      onConfirm: () =>
        void change("password", t("accountPassword.remove.done"), async (session) => {
          await confirmed(async () => {
            // This request takes whatever session the phone has by now.
            await applyForCurrentSession(session, async () => {});
            await removePassword(getLocale());
          });
          // It's gone, also when the account can't be read again right now.
          return fetchAccountSecurity(session).catch(() => ({
            ...account,
            hasPassword: false,
            loginEmail: null,
            signInMethods: account.signInMethods.filter((each) => each.provider !== "email"),
          }));
        }),
    });
  }

  function askNewCodes() {
    ask({
      title: t("security.askNewCodes"),
      body: t("security.askNewCodesBody"),
      confirm: t("security.makeCodes"),
      onConfirm: () => router.navigate(newCodesRoute()),
    });
  }

  function askTurnOff() {
    ask({
      title: t("security.askTurnOff"),
      body: t("security.askTurnOffBody"),
      confirm: t("security.turnOff"),
      onConfirm: () =>
        void change("twoStep", t("security.turnedOff"), (session) =>
          confirmed(() => turnOffTwoStep(session, getLocale())),
        ),
    });
  }

  const note = (text: string) => <Text style={[styles.note, textDir(isRTL)]}>{text}</Text>;
  const failure = (...parts: Part[]) =>
    error && parts.includes(error.part) ? (
      <Text style={[styles.note, styles.error, textDir(isRTL)]} accessibilityLiveRegion="polite">
        {error.text}
      </Text>
    ) : null;
  const spinner = (part: Part) =>
    busy === part ? <LoadingIndicator color={colors.textSubtle} decorative /> : undefined;

  function providerRow(provider: Provider) {
    const method = methods.find((each) => each.provider === provider);
    const here = me?.sessionProvider === provider;
    const name = t(`provider.${provider}`);
    const action = t(method ? "security.disconnect" : "security.connect");
    return (
      <SettingRow
        key={provider}
        icon={provider === "google" ? ({ size }) => <GoogleGIcon size={size} /> : "logo-apple"}
        label={name}
        value={
          method
            ? [t("security.connected"), method.email && ltrIsolate(method.email)]
                .filter(Boolean)
                .join(" · ")
            : t("security.notConnected")
        }
        hint={method && here && several ? t("security.inUseHere") : undefined}
        isRTL={isRTL}
        isLast={provider === providers.at(-1)}
      >
        {!method || (several && !here) ? (
          <Button
            size="pill"
            variant="muted"
            label={action}
            accessibilityLabel={`${action} ${name}`}
            loading={busy === provider}
            disabled={busy !== null}
            onPress={() => (method ? askDisconnect(provider) : void connect(provider))}
          />
        ) : null}
      </SettingRow>
    );
  }

  function ways(account: AccountMe) {
    const removable = password && several && account.sessionProvider !== "email";
    return (
      <>
        {account.email ? (
          <>
            <SettingRow
              icon="mail-outline"
              label={t("provider.email")}
              value={ltrIsolate(account.email)}
              isRTL={isRTL}
              isLast
            />
            <SectionGap />
          </>
        ) : null}
        <SectionHeader label={t("security.methods")} isRTL={isRTL} />
        {note(t("security.methodsHelp"))}
        {providers.map(providerRow)}
        {failure("google", "apple")}

        <SectionGap />
        <SectionHeader label={t("auth.email.password")} isRTL={isRTL} />
        {note(
          password
            ? t(account.username ? "security.passwordHelpUsername" : "security.passwordHelp", {
                email: ltrIsolate(password.email ?? account.email),
              })
            : t("security.noPassword"),
        )}
        {password && several && !removable ? note(t("security.removeHow")) : null}
        <NavRow
          icon="key-outline"
          label={t(password ? "account.signin.password.change" : "security.setPassword")}
          onPress={() => router.navigate("/account-password")}
          disabled={busy !== null}
          isRTL={isRTL}
          isLast={!removable}
        />
        {removable ? (
          <NavRow
            icon="close-circle-outline"
            label={t("account.signin.password.remove")}
            hint={t("account.signin.password.removeHint")}
            trailing={spinner("password")}
            onPress={() => askRemovePassword(account)}
            disabled={busy !== null}
            isRTL={isRTL}
            danger
            isLast
          />
        ) : null}
        {failure("password")}

        <SectionGap />
        <SectionHeader
          label={t("security.twoStep")}
          trailing={twoStep ? t("security.on") : undefined}
          isRTL={isRTL}
        />
        {note(t(twoStep ? "security.twoStepOn" : "security.twoStepOff"))}
        {twoStep
          ? note(
              codesLeft > 1
                ? t("security.codesLeft", { n: isRTL ? faDigits(codesLeft) : codesLeft })
                : t(codesLeft ? "security.oneCodeLeft" : "security.noCodesLeft"),
            )
          : null}
        {twoStep ? note(t("security.newPhone")) : null}
        {note(t("security.oldPhones"))}
        {twoStep ? (
          <>
            <NavRow
              icon="refresh-outline"
              label={t("security.newCodes")}
              onPress={askNewCodes}
              disabled={busy !== null}
              isRTL={isRTL}
            />
            <NavRow
              icon="close-circle-outline"
              label={t("security.turnOff")}
              accessibilityLabel={`${t("security.turnOff")}, ${t("security.twoStep")}`}
              trailing={spinner("twoStep")}
              onPress={askTurnOff}
              disabled={busy !== null}
              isRTL={isRTL}
              danger
              isLast
            />
          </>
        ) : (
          <NavRow
            icon="shield-checkmark-outline"
            label={t("security.turnOn")}
            accessibilityLabel={`${t("security.turnOn")}, ${t("security.twoStep")}`}
            onPress={() => router.navigate("/account-two-step")}
            disabled={busy !== null}
            isRTL={isRTL}
            isLast
          />
        )}
        {failure("twoStep")}
        <SectionGap />
      </>
    );
  }

  return (
    <>
      {readError === "expired" ? (
        <SignInRow hint={t("auth.error.sessionExpired")} isRTL={isRTL} />
      ) : (
        <ScrollView
          contentContainerStyle={styles.content}
          refreshControl={<RefreshControl refreshing={loading && !!me} onRefresh={reload} />}
        >
          {readError ? (
            <NavRow
              icon="refresh-outline"
              label={t("common.retry")}
              hint={t("accountPassword.loadFailed")}
              hintLines={3}
              accessibilityHint={t("accountPassword.loadFailed")}
              onPress={() => void load()}
              disabled={loading}
              isRTL={isRTL}
              isLast
            />
          ) : me ? null : (
            <LoadingIndicator
              style={styles.loading}
              accessibilityLabel={t("common.loading")}
              color={colors.textDefault}
            />
          )}
          {me ? ways(me) : null}
          {/* The sessions wait until what is above them has its size. */}
          <View collapsable={false} style={!me && !readError && styles.hidden}>
            <AccountSessions
              accountId={accountId}
              changes={changes}
              twoStep={twoStep}
              disabled={busy !== null}
              isRTL={isRTL}
            />
          </View>
        </ScrollView>
      )}
      {question ? (
        <ConfirmDialog
          visible={asking}
          title={question.title}
          description={question.body}
          confirmLabel={question.confirm}
          destructive
          onConfirm={() => {
            // A second tap reaches the button while the dialog fades out.
            if (!asking) return;
            setAsking(false);
            question.onConfirm();
          }}
          onCancel={() => setAsking(false)}
        />
      ) : null}
      {confirmation}
    </>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bgDefault },
  content: { paddingBottom: space.xxl },
  loading: { marginVertical: space.xl },
  hidden: { display: "none" },
  note: {
    ...typography.bodySm,
    color: colors.textSubtle,
    paddingHorizontal: gutter.settings,
    paddingBottom: space.sm,
  },
  error: { color: colors.danger, paddingTop: space.sm },
});
