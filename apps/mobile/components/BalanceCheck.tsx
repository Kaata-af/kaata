import { useCallback, useEffect, useRef, useState } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { balanceCheckCopy, compareBalances, parseBalanceInput } from "../lib/balance-check";
import { readBalanceCheck, type BalanceCheckRow } from "../lib/balance-check-data";
import { startBalanceCheckTrace } from "../lib/balance-check-trace";
import { useAppLockPrivacy } from "../lib/app-lock-privacy";
import { colors } from "../lib/colors";
import { getCurrencyLabel } from "../lib/currency";
import { onAccountIdentityChanged, onLimitedAccessChanged } from "../lib/db-tx";
import { ltrIsolate, rowDir, textDir, useIsRTL } from "../lib/direction";
import { getLocale } from "../lib/i18n";
import { onLedgerApplied } from "../lib/ledger-events";
import { onTabApplied } from "../lib/tabs/events";
import { radius, TOUCH_MIN, typography } from "../lib/tokens";
import { Button } from "./Button";
import { FormField, LTR_INPUT } from "./FormField";
import { SheetKeyboardAvoidingView, SheetScrollView } from "./PageSheet";
import { ProtectedModal } from "./ProtectedModal";
import { ScreenHeader } from "./SettingsScreen";
import { SheetSurface } from "./SheetSurface";
import { LoadingIndicator } from "./LoadingIndicator";

function amountText(minor: bigint, currency: string) {
  const abs = minor < 0n ? -minor : minor;
  const whole = String(abs / 100n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const cents = abs % 100n;
  return ltrIsolate(whole + (cents ? "." + String(cents).padStart(2, "0") : "") + " " + currency);
}

function CurrencyCheck({ currency, minor }: BalanceCheckRow) {
  const c = balanceCheckCopy(getLocale());
  const rtl = useIsRTL();
  const dir = textDir(rtl);
  const label = getCurrencyLabel(currency);
  const [text, setText] = useState("");
  const [direction, setDirection] = useState<"theyOwe" | "weOwe" | null>(null);
  if (minor == null)
    return (
      <View style={s.card}>
        <Text style={[s.name, dir]}>{label}</Text>
        <Text style={[s.hint, dir]}>{c.unavailable}</Text>
      </View>
    );
  const input = parseBalanceInput(text);
  // Never infer agreement from the sign of our own balance.
  const difference =
    input === null || (input !== 0n && !direction)
      ? null
      : compareBalances(minor, direction === "weOwe" ? -input : input);
  const ours = minor > 0n ? "↙ " + c.theyOwe : minor < 0n ? "↗ " + c.weOwe : c.even;
  return (
    <View style={s.card}>
      <Text style={[s.hint, dir]}>
        {c.ourBalance} · {ours}
      </Text>
      <Text style={[s.total, dir, minor > 0n ? s.collect : minor < 0n ? s.pay : null]}>
        {amountText(minor, label)}
      </Text>
      <Text style={[s.label, dir]}>{c.theirBalance}</Text>
      <View style={[s.choices, rowDir(rtl)]}>
        {(["theyOwe", "weOwe"] as const).map((side) => {
          const checked = direction === side;
          const collect = side === "theyOwe";
          return (
            <Pressable
              key={side}
              testID={"balance-check-" + currency + "-" + side}
              accessibilityRole="radio"
              accessibilityLabel={c[side] + " · " + label}
              accessibilityState={{ checked }}
              onPress={() => setDirection(side)}
              style={[s.choice, checked && (collect ? s.chosenCollect : s.chosenPay)]}
            >
              <Text style={[s.option, collect ? s.collect : s.pay]}>
                {collect ? "↙ " : "↗ "}
                {c[side]}
              </Text>
            </Pressable>
          );
        })}
      </View>
      <FormField
        testID={"balance-check-input-" + currency}
        accessibilityLabel={c.theirBalance + " · " + label}
        placeholder={c.amount + " · " + label}
        value={text}
        onChangeText={setText}
        keyboardType="decimal-pad"
        autoCorrect={false}
        autoComplete="off"
        style={LTR_INPUT}
        error={text.trim() && input === null ? c.invalid : undefined}
      />
      {input !== null && input !== 0n && !direction && (
        <Text style={[s.hint, dir]} accessibilityLiveRegion="polite">
          {c.chooseDirection}
        </Text>
      )}
      {difference !== null && (
        <Text
          testID={"balance-check-result-" + currency}
          accessibilityLiveRegion="polite"
          style={[s.name, dir]}
        >
          {difference === 0n
            ? "✓ " + c.matches
            : c.difference + " · " + amountText(difference, label)}
        </Text>
      )}
    </View>
  );
}

/** Mounted for one customer and one session. Discard the comparison when
 * the book changes. No reported values ever go to the ledger or server. */
export function BalanceCheck({
  vault,
  personId,
  onClose,
}: {
  vault: string;
  personId: string;
  onClose: () => void;
}) {
  const c = balanceCheckCopy(getLocale());
  const rtl = useIsRTL();
  const dir = textDir(rtl);
  const [result, setResult] = useState<Awaited<ReturnType<typeof readBalanceCheck>>>();
  const trace = useRef<ReturnType<typeof startBalanceCheckTrace> | null>(null);
  useEffect(() => {
    const visit = startBalanceCheckTrace();
    trace.current = visit;
    return () => {
      trace.current = null;
      visit.finish();
    };
  }, []);
  const close = useCallback(() => {
    trace.current?.close();
    onClose();
  }, [onClose]);
  const dismiss = useCallback(() => {
    trace.current?.request();
    close();
  }, [close]);
  const locked = useAppLockPrivacy();
  useEffect(() => {
    if (locked) dismiss();
  }, [locked, dismiss]);
  useEffect(() => {
    let live = true;
    let reading = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    // The cards stay and keep what was typed. Only the newest read counts.
    const read = () => {
      timer = null;
      const mine = ++reading;
      void readBalanceCheck(vault, personId).then(
        (book) => {
          if (live && mine === reading) setResult(book);
        },
        () => {
          if (live && mine === reading) setResult(null);
        },
      );
    };
    // The events name no customer, and a sync brings several at once.
    const refresh = () => {
      if (!live) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(read, 150);
    };
    const leave = () => {
      live = false;
      setResult(null);
      dismiss();
    };
    const stopIdentity = onAccountIdentityChanged(leave);
    const stopAccess = onLimitedAccessChanged(leave);
    const stopLedger = onLedgerApplied((id) => {
      if (id === vault) refresh();
    });
    const stopTabs = onTabApplied((e) => {
      if (e.vaultId === vault) refresh();
    });
    read();
    return () => {
      live = false;
      if (timer) clearTimeout(timer);
      stopIdentity();
      stopAccess();
      stopLedger();
      stopTabs();
    };
  }, [vault, personId, dismiss]);
  return (
    <ProtectedModal
      sheet="dismissible"
      visible
      animationType="slide"
      onCloseAttempt={() => trace.current?.request()}
      onRequestClose={close}
    >
      <SheetSurface fullScreen style={s.page} onAccessibilityEscape={dismiss}>
        <ScreenHeader title={c.title} isRTL={rtl} onBack={dismiss} backLabel={c.close} />
        <SheetKeyboardAvoidingView
          style={s.fill}
          behavior={Platform.OS === "ios" ? "padding" : "height"}
        >
          <SheetScrollView
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            contentContainerStyle={s.body}
          >
            {result === undefined ? (
              <LoadingIndicator />
            ) : !result?.rows.length ? (
              <Text style={[s.hint, dir]}>{c.unavailable}</Text>
            ) : (
              <>
                <Text accessibilityRole="header" style={[s.name, dir]}>
                  {result.name}
                </Text>
                <Text style={[s.hint, dir]}>{c.intro}</Text>
                {result.rows.map((row) => (
                  <CurrencyCheck key={row.currency} {...row} />
                ))}
              </>
            )}
            <Button label={c.close} variant="secondary" onPress={dismiss} />
          </SheetScrollView>
        </SheetKeyboardAvoidingView>
      </SheetSurface>
    </ProtectedModal>
  );
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bgDefault },
  fill: { flex: 1 },
  body: { padding: 18, gap: 12, paddingBottom: 36 },
  card: {
    padding: 14,
    gap: 10,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.borderDefault,
  },
  name: { ...typography.title, color: colors.textEmphasis },
  hint: { ...typography.body, color: colors.textSubtle },
  label: { ...typography.label, color: colors.textDefault, marginTop: 4 },
  total: { ...typography.heading, color: colors.textEmphasis },
  collect: { color: colors.collectText },
  pay: { color: colors.payText },
  choices: { gap: 8, flexWrap: "wrap" },
  choice: {
    flexGrow: 1,
    flexBasis: 110,
    justifyContent: "center",
    padding: 8,
    minHeight: TOUCH_MIN,
    borderWidth: 1,
    borderRadius: radius.sm,
    borderColor: colors.borderDefault,
  },
  chosenCollect: { backgroundColor: colors.collectBg, borderColor: colors.collectText },
  chosenPay: { backgroundColor: colors.payBg, borderColor: colors.payText },
  option: { ...typography.body, textAlign: "center" },
});
