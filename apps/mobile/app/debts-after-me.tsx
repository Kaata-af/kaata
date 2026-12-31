import { useFocusEffect, useRouter } from "expo-router";
import { type RefObject, useCallback, useEffect, useRef, useState } from "react";
import {
  AppState,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  type TextInputInstance,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Button } from "../components/Button";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { ActionPair, DebtsAfterForm } from "../components/DebtsAfterForm";
import { FormField } from "../components/FormField";
import { IconButton } from "../components/inventory/parts";
import { MoneyArrow } from "../components/MoneyArrow";
import { MoneyPaper, paperPalette } from "../components/MoneyPaper";
import { MoneyFigure } from "../components/RollingNumber";
import { ScreenLoading } from "../components/ScreenLoading";
import { NavRow, ScreenHeader } from "../components/SettingsScreen";
import { useToast } from "../components/Toast";
import { colors } from "../lib/colors";
import { getCurrencyLabel } from "../lib/currency";
import { debtsAfterCopy, fillDebtsAfter } from "../lib/debts-after-copy";
import { readMyDebts, type MyDebts } from "../lib/debts-after-list";
import {
  type DebtsAfter,
  DEBTS_AFTER_WORDS_MAX,
  debtGroups,
  debtsFingerprint,
  debtTotals,
  withPerson,
} from "../lib/debts-after-model";
import {
  debtsAfterDate,
  openDebtsAfterInWhatsApp,
  saveDebtsAfterPdf,
} from "../lib/debts-after-send";
import {
  DebtsAfterChanged,
  draftOf,
  removeDebtsAfter,
  saveDebtsAfter,
  useDebtsAfter,
} from "../lib/debts-after-store";
import { MESSAGE_DEBTS } from "../lib/debts-after-text";
import { dateInSentence, directed, nameInLine } from "../lib/bidi";
import { bidiIsolate, ltrIsolate, rowDir, textDir, useIsRTL } from "../lib/direction";
import { savedMessage } from "../lib/export";
import { getLocale, t } from "../lib/i18n";
import { onCustomerScopeChanged } from "../lib/home-scope";
import { onLedgerApplied } from "../lib/ledger-events";
import { formatMinorAmount } from "../lib/money";
import { formatPhoneForDisplay } from "../lib/phone";
import { gutter, radius, space, TOUCH_MIN, typography } from "../lib/tokens";
import { useOnboardingKeyboardScroll } from "../lib/use-onboarding-keyboard-scroll";
import { onVaultRoleInvalidated } from "../lib/use-vault-role";

const FIRST = 10;

/** Who pays my debts after me, what I owe, and my words. Only its owner sees it, and
 * Kaata sends it to nobody. */
export default function DebtsAfterMeScreen() {
  const { scope, value, looked } = useDebtsAfter();
  const router = useRouter();
  const rtl = useIsRTL();
  const { title } = debtsAfterCopy[getLocale()];
  const goBack = () => {
    if (router.canGoBack()) router.back();
    else router.replace("/");
  };
  // Another account never finds what the last one was writing.
  if (scope !== null) return <DebtsAfterMe key={scope} scope={scope} value={value} goBack={goBack} />;
  if (!looked)
    return <ScreenLoading title={title} onBack={goBack} isRTL={rtl} edges={["top", "bottom"]} />;
  return (
    <SafeAreaView style={styles.screen} edges={["top", "bottom"]}>
      <ScreenHeader title={title} onBack={goBack} isRTL={rtl} backLabel={t("common.back")} />
      <NavRow
        icon="log-in-outline"
        label={t("menu.account.signIn.choose")}
        hint={t("common.signInToContinue")}
        hintLines={3}
        onPress={() => router.replace("/sign-in")}
        isRTL={rtl}
        isLast
      />
    </SafeAreaView>
  );
}

function DebtsAfterMe({
  scope,
  value,
  goBack,
}: {
  scope: string;
  value: DebtsAfter;
  goBack: () => void;
}) {
  const toast = useToast();
  const rtl = useIsRTL();
  const dir = textDir(rtl);
  const row = rowDir(rtl);
  const c = debtsAfterCopy[getLocale()];
  const { scrollProps, focusInput, blurInput } = useOnboardingKeyboardScroll();
  const [list, setList] = useState<MyDebts | "failed" | null>(null);
  const [editing, setEditing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState<"send" | "pdf" | null>(null);
  const working = useRef(false);
  // Words that were typed a moment ago go into the list too.
  const keepWords = useRef<() => Promise<void>>(async () => {});

  const reading = useRef(0);
  const read = useCallback(() => {
    const turn = ++reading.current;
    readMyDebts().then(
      (next) => {
        if (turn === reading.current) setList(next);
      },
      () => {
        // Older numbers could be wrong by now.
        if (turn === reading.current) setList("failed");
      },
    );
  }, []);
  useFocusEffect(
    useCallback(() => {
      read();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const again = () => {
        clearTimeout(timer);
        timer = setTimeout(read, 400);
      };
      const stops = [onLedgerApplied(again), onCustomerScopeChanged(again), onVaultRoleInvalidated(again)];
      return () => {
        reading.current++;
        clearTimeout(timer);
        for (const stop of stops) stop();
      };
    }, [read]),
  );

  if (!list)
    return (
      <ScreenLoading title={c.title} onBack={goBack} isRTL={rtl} edges={["top", "bottom"]} />
    );

  const mine = list === "failed" ? null : list;
  const debts = mine?.debts ?? [];
  const groups = debtGroups(all ? debts : debts.slice(0, FIRST));
  const manyKaatas = debtGroups(debts).length > 1;
  const palette = paperPalette("pay");
  const name = nameInLine(value.name, rtl);

  async function run(kind: "send" | "pdf", work: () => Promise<void>) {
    if (!mine || working.current) return;
    working.current = true;
    setBusy(kind);
    try {
      await keepWords.current();
      await work();
    } catch (error) {
      if (!(error instanceof DebtsAfterChanged)) toast.push(t("entry.saveFailed"), "error");
    } finally {
      working.current = false;
      setBusy(null);
      read();
    }
  }
  // The person who stands on the button now, whatever happens until it opens.
  const to = { scope, name: value.name, phone: value.phone };
  const send = () =>
    run("send", async () => {
      if (!(await openDebtsAfterInWhatsApp(to)))
        toast.push(t("share.whatsappUnavailable"), "error");
    });
  const pdf = () =>
    run("pdf", async () => {
      const saved = savedMessage(t, bidiIsolate, await saveDebtsAfterPdf(to));
      if (saved) toast.push(saved, "success");
    });

  return (
    <SafeAreaView style={styles.screen} edges={["top", "bottom"]}>
      <ScreenHeader title={c.title} onBack={goBack} isRTL={rtl} backLabel={t("common.back")} />
      <KeyboardAvoidingView
        style={styles.body}
        behavior="height"
        enabled={Platform.OS === "android"}
      >
        <ScrollView {...scrollProps} style={styles.body} contentContainerStyle={styles.content}>
          <View style={styles.intro}>
            <Text accessibilityRole="header" style={[styles.question, dir]}>
              {c.question}
            </Text>
            <Text style={[styles.quiet, dir]}>{c.intro}</Text>
          </View>

          {editing ? (
            <View style={styles.card}>
              <DebtsAfterForm
                initial={value}
                onSave={async (person, phone) => {
                  await saveDebtsAfter(scope, (now) => withPerson(now, person, phone));
                  setEditing(false);
                }}
                otherLabel={t("common.cancel")}
                onOther={() => setEditing(false)}
                focusInput={focusInput}
                blurInput={blurInput}
              />
              {value.name ? (
                <View style={styles.remove}>
                  <Button
                    label={c.remove}
                    variant="dangerQuiet"
                    fullWidth
                    onPress={() => setRemoving(true)}
                  />
                </View>
              ) : null}
            </View>
          ) : value.name ? (
            <View style={[styles.card, styles.person, row]}>
              <View style={styles.flex}>
                <Text style={[styles.quiet, dir]}>{c.person}</Text>
                <Text style={[styles.personName, dir]}>{value.name}</Text>
                <Text style={[value.phone ? styles.phone : styles.quiet, dir]}>
                  {value.phone
                    ? ltrIsolate(formatPhoneForDisplay(value.phone))
                    : c.noPhone}
                </Text>
              </View>
              <IconButton
                name="create-outline"
                label={c.change}
                disabled={!!busy}
                onPress={() => setEditing(true)}
              />
            </View>
          ) : (
            <Button label={c.choose} size="hero" onPress={() => setEditing(true)} fullWidth />
          )}

          <View style={styles.section}>
            {mine && debts.length ? (
              <>
                <MoneyPaper tone="pay" name="debts-after" style={styles.paper}>
                  <View style={[styles.paperTitle, row]}>
                    <MoneyArrow way="out" color={palette.text} />
                    <Text
                      accessibilityRole="header"
                      style={[styles.flex, styles.debtsTitle, dir, { color: palette.text }]}
                    >
                      {c.debts}
                    </Text>
                  </View>
                  {/* A total with something missing would be taken for the whole. */}
                  {mine.waiting ? (
                    <Text style={[styles.missing, dir, { color: palette.text }]}>{c.waiting}</Text>
                  ) : (
                    debtTotals(debts).map(({ currency, minor }) => (
                      <View
                        key={currency}
                        accessible
                        accessibilityLabel={`${formatMinorAmount(minor)} ${getCurrencyLabel(currency)}`}
                      >
                        <MoneyFigure
                          value={formatMinorAmount(minor)}
                          unit={getCurrencyLabel(currency)}
                          size={24}
                          color={palette.ink}
                          right={rtl}
                        />
                      </View>
                    ))
                  )}
                </MoneyPaper>
                <View style={[styles.card, styles.debts]}>
                  {groups.map((group) => (
                    <View key={group.vaultId}>
                      {manyKaatas ? (
                        <Text style={[styles.kaata, dir]}>{group.vaultName}</Text>
                      ) : null}
                      {group.debts.map((debt) => (
                        <View
                          key={`${debt.personId} ${debt.currency}`}
                          accessible
                          style={[styles.debt, row]}
                        >
                          <Text style={[styles.debtName, dir]}>{debt.name}</Text>
                          <View style={styles.amount}>
                            <Text style={styles.number}>{formatMinorAmount(debt.minor)}</Text>
                            <Text style={styles.unit}>{getCurrencyLabel(debt.currency)}</Text>
                          </View>
                        </View>
                      ))}
                    </View>
                  ))}
                  {!all && debts.length > FIRST ? (
                    <View style={styles.more}>
                      <Button
                        label={fillDebtsAfter(c.all, { n: ltrIsolate(String(debts.length)) })}
                        variant="muted"
                        fullWidth
                        onPress={() => setAll(true)}
                      />
                    </View>
                  ) : null}
                </View>
              </>
            ) : (
              <View style={[styles.card, styles.empty]}>
                <Text accessibilityRole="header" style={[styles.debtsTitle, dir]}>
                  {c.debts}
                </Text>
                <Text style={[styles.quiet, dir]}>
                  {mine ? (mine.waiting ? c.waiting : c.none) : c.failed}
                </Text>
                {mine ? null : <Button label={t("common.retry")} variant="muted" onPress={read} />}
              </View>
            )}
          </View>

          {value.name ? (
            <>
              <Words
                scope={scope}
                saved={value.words}
                keepNow={keepWords}
                working={working}
                locked={!!busy}
                focusInput={focusInput}
                blurInput={blurInput}
              />
              {editing ? null : (
                <View style={styles.section}>
                  <ActionPair
                    main={{
                      // In Pashto the name comes first. An English one, or the word PDF
                      // below, would turn the line around.
                      label: directed(fillDebtsAfter(c.send, { name }), rtl),
                      onPress: () => void send(),
                      loading: busy === "send",
                      disabled: !mine || !!busy,
                    }}
                    other={{
                      label: directed(c.pdf, rtl),
                      onPress: () => void pdf(),
                      loading: busy === "pdf",
                      disabled: !mine || !!busy,
                    }}
                  />
                  {debts.length > MESSAGE_DEBTS ? (
                    <Text style={[styles.quiet, dir]}>
                      {fillDebtsAfter(c.long, { n: ltrIsolate(String(MESSAGE_DEBTS)) })}
                    </Text>
                  ) : null}
                  {value.sentAt ? (
                    <Text style={[styles.quiet, dir]}>
                      {fillDebtsAfter(c.opened, {
                        date: dateInSentence(debtsAfterDate(value.sentAt), rtl),
                      })}
                      {mine && value.sentList !== debtsFingerprint(debts) ? `\n${c.changed}` : ""}
                    </Text>
                  ) : null}
                </View>
              )}
            </>
          ) : null}

          <Text style={[styles.quiet, dir]}>{`${c.phoneOnly}\n${c.byHand}\n${c.notWill}`}</Text>
        </ScrollView>
      </KeyboardAvoidingView>

      <ConfirmDialog
        visible={removing}
        title={fillDebtsAfter(c.removeTitle, { name })}
        description={c.removeText}
        confirmLabel={c.remove}
        destructive
        onCancel={() => setRemoving(false)}
        onConfirm={() => {
          setRemoving(false);
          removeDebtsAfter(scope).then(
            () => setEditing(false),
            () => toast.push(t("entry.saveFailed"), "error"),
          );
        }}
      />
    </SafeAreaView>
  );
}

/** Kept a moment after every pause in the writing, and when the owner leaves. */
function Words({
  scope,
  saved,
  keepNow,
  working,
  locked,
  focusInput,
  blurInput,
}: {
  scope: string;
  saved: string;
  /** Filled in here, so that the page can wait for the last words. */
  keepNow: RefObject<() => Promise<void>>;
  /** While the page sends, it says itself what went wrong, and nothing is typed. */
  working: RefObject<boolean>;
  locked: boolean;
  focusInput: (input: TextInputInstance | null) => void;
  blurInput: (input: TextInputInstance | null) => void;
}) {
  const c = debtsAfterCopy[getLocale()];
  const toast = useToast();
  const [text, setText] = useState(saved);
  const input = useRef<TextInputInstance>(null);
  const writing = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [draft] = useState(() =>
    draftOf((words) => saveDebtsAfter(scope, (now) => (now.name ? { ...now, words } : now))),
  );

  // Never under the finger of somebody writing, and never over words not written yet.
  useEffect(() => {
    if (!writing.current && !draft.open) setText(saved);
  }, [saved, draft]);

  // Send and PDF wait for this one, and stop when it fails.
  keepNow.current = () => {
    clearTimeout(timer.current);
    return draft.keep();
  };
  const keep = () =>
    keepNow.current().catch((error) => {
      if (!working.current && !(error instanceof DebtsAfterChanged))
        toast.push(t("entry.saveFailed"), "error");
    });
  const latest = useRef(keep);
  latest.current = keep;
  useEffect(() => {
    const app = AppState.addEventListener("change", (state) => {
      if (state !== "active") void latest.current();
    });
    return () => {
      app.remove();
      void latest.current();
    };
  }, []);

  return (
    <View style={styles.words}>
      <FormField
        ref={input}
        testID="debts-after-words"
        label={c.words}
        hint={c.wordsSaved}
        placeholder={c.wordsHint}
        value={text}
        editable={!locked}
        maxLength={DEBTS_AFTER_WORDS_MAX}
        multiline
        textAlignVertical="top"
        style={styles.wordsInput}
        onFocus={() => {
          writing.current = true;
          focusInput(input.current);
        }}
        onBlur={() => {
          writing.current = false;
          blurInput(input.current);
          void keep();
        }}
        onChangeText={(next) => {
          // The page may not have painted the lock yet.
          if (working.current) return;
          setText(next);
          draft.set(next);
          clearTimeout(timer.current);
          timer.current = setTimeout(() => void latest.current(), 250);
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bgDefault },
  body: { flex: 1 },
  content: { padding: gutter.ledger, paddingBottom: space.xxxl, gap: space.xl },
  flex: { flex: 1, minWidth: 0 },
  intro: { gap: space.xs },
  question: { ...typography.heading, color: colors.textEmphasis },
  quiet: { ...typography.bodySm, color: colors.textSubtle },
  phone: { ...typography.numMeta, color: colors.textSubtle },
  card: {
    backgroundColor: colors.bgDefault,
    borderWidth: 1,
    borderColor: colors.borderDefault,
    borderRadius: radius.md,
    padding: space.lg,
  },
  person: { alignItems: "center", gap: space.md },
  personName: { ...typography.title, color: colors.textEmphasis },
  remove: { marginTop: space.md },
  section: { gap: space.sm },
  paper: { padding: space.lg, gap: space.xs },
  missing: { ...typography.bodySm },
  paperTitle: { alignItems: "center", gap: space.xs },
  debtsTitle: { ...typography.labelBold, color: colors.textEmphasis },
  debts: { paddingVertical: space.xs },
  kaata: { ...typography.hint, color: colors.textSubtle, paddingTop: space.md },
  // A long name or a large amount gets a line of its own.
  debt: {
    minHeight: TOUCH_MIN,
    alignItems: "center",
    justifyContent: "space-between",
    flexWrap: "wrap",
    columnGap: space.md,
    paddingVertical: space.sm,
  },
  debtName: {
    ...typography.label,
    color: colors.textEmphasis,
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 110,
  },
  amount: { flexDirection: "row", alignItems: "baseline", gap: space.xs },
  number: { ...typography.numRow, color: colors.payText },
  unit: { ...typography.hint, color: colors.textSubtle },
  more: { paddingVertical: space.sm },
  empty: { gap: space.xs },
  // The field already keeps a distance below it.
  words: { marginBottom: -space.lg },
  wordsInput: { minHeight: 112, paddingVertical: space.md },
});
