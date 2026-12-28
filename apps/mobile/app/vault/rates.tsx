import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Switch, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Button } from "../../components/Button";
import { CurrencySelector } from "../../components/CurrencySelector";
import { EntrySaveBar } from "../../components/EntrySaveBar";
import { LoadingSkeleton } from "../../components/LoadingSkeleton";
import { RatesSignIn } from "../../components/RatesSignIn";
import { NavRow, ScreenHeader, SectionGap } from "../../components/SettingsScreen";
import { useToast } from "../../components/Toast";
import { colors } from "../../lib/colors";
import { getEnabledCurrencies } from "../../lib/currency";
import { getActiveVaultIdSyncMaybe } from "../../lib/db-tx";
import { ltrIsolate, rowDir, textDir, useIsRTL } from "../../lib/direction";
import {
  rateSources,
  type ExchangeRates,
  type RateSettings,
  type RateSource,
} from "../../lib/exchange-rates";
import { saveRates, useFreshRates, type RatesSaved } from "../../lib/exchange-rates-store";
import { getLocale, t } from "../../lib/i18n";
import { usePrimary } from "../../lib/primary-theme";
import { ratesCopy } from "../../lib/rates-copy";
import { isMetal } from "../../lib/receipt-method";
import { space, TOUCH_MIN, typography } from "../../lib/tokens";

/** The switch for exchange rates. They stay off until somebody turns this on,
 * and every kaata decides for itself. */
export default function RateSettingsScreen() {
  const router = useRouter();
  const rtl = useIsRTL();
  const dir = textDir(rtl);
  const r = ratesCopy[getLocale()];
  const { loaded, failed, signedOut, reload } = useFreshRates();
  const [vault] = useState(getActiveVaultIdSyncMaybe);
  const [currencies, setCurrencies] = useState<readonly string[]>();
  useEffect(() => {
    if (!vault) return;
    let left = false;
    void getEnabledCurrencies(vault)
      .then((codes) => {
        if (!left) setCurrencies(codes.filter((code) => !isMetal(code)));
      })
      .catch(() => {
        if (!left) setCurrencies([]);
      });
    return () => {
      left = true;
    };
  }, [vault]);
  return (
    <SafeAreaView style={s.page} edges={["top", "bottom"]}>
      <ScreenHeader title={r.settings} onBack={() => router.back()} isRTL={rtl} />
      {signedOut ? (
        <RatesSignIn />
      ) : loaded && currencies ? (
        <RateForm rates={loaded} currencies={currencies} />
      ) : failed ? (
        <View style={s.message}>
          <Text style={[s.body, dir]}>{r.loadError}</Text>
          <Button variant="secondary" label={t("common.retry")} onPress={reload} />
        </View>
      ) : (
        <LoadingSkeleton variant="list" style={s.page} />
      )}
    </SafeAreaView>
  );
}

function draftOf({ settings }: ExchangeRates, currencies: readonly string[]) {
  return {
    on: settings.source !== "off",
    source: settings.source === "off" ? ("sarai-shahzada" as RateSource) : settings.source,
    // Afghan markets price in afghanis, so that is the natural start.
    currency: settings.currency || (currencies.includes("AFN") ? "AFN" : (currencies[0] ?? "AFN")),
    total: settings.total,
  };
}

function RateForm({ rates, currencies }: { rates: ExchangeRates; currencies: readonly string[] }) {
  const router = useRouter();
  const toast = useToast();
  const primary = usePrimary();
  const rtl = useIsRTL();
  const row = rowDir(rtl);
  const dir = textDir(rtl);
  const r = ratesCopy[getLocale()];
  const { settings, can_manage: canManage } = rates;
  const saved = draftOf(rates, currencies);
  const [form, setForm] = useState({ revision: settings.revision, draft: saved });
  // Somebody else's newer choice replaces what was not saved here.
  if (form.revision !== settings.revision) setForm({ revision: settings.revision, draft: saved });
  const { draft } = form;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Exclude<RatesSaved, "saved"> | null>(null);
  const writing = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const locked = busy || !canManage;
  const dirty =
    draft.on !== saved.on ||
    (draft.on &&
      (["source", "currency", "total"] as const).some((key) => draft[key] !== saved[key]));
  const change = (values: Partial<typeof draft>) => {
    if (locked) return;
    setForm((old) => ({ ...old, draft: { ...old.draft, ...values } }));
  };

  async function save() {
    if (writing.current || locked || !dirty) return;
    writing.current = true;
    setBusy(true);
    setError(null);
    const next: RateSettings = {
      ...settings,
      source: draft.on ? draft.source : "off",
      currency: draft.currency,
      total: draft.total,
    };
    const result = await saveRates(next);
    writing.current = false;
    if (!mounted.current) return;
    setBusy(false);
    if (result === "saved") toast.push(r.saved, "success");
    else setError(result);
  }

  return (
    <>
      <ScrollView contentContainerStyle={s.form} style={s.page}>
        <View style={[s.switch, row]}>
          <View style={s.grow}>
            <Text style={[s.title, dir]}>{r.settings}</Text>
            <Text style={[s.hint, dir]}>{r.intro}</Text>
          </View>
          <Switch
            testID="rates-on"
            accessibilityLabel={r.settings}
            value={draft.on}
            disabled={locked}
            onValueChange={(on) => change({ on })}
          />
        </View>
        {saved.on && (
          <NavRow
            icon="swap-horizontal-outline"
            label={r.open}
            onPress={() => router.push("/rates")}
            isRTL={rtl}
            isLast
          />
        )}
        {draft.on && (
          <>
            <SectionGap />
            <View style={s.section}>
              <Text style={[s.title, dir]}>{r.from}</Text>
            </View>
            <View accessibilityRole="radiogroup">
              {rateSources.map((source) => {
                const chosen = draft.source === source;
                const [name, about] = r.sources[source];
                return (
                  <Pressable
                    key={source}
                    testID={`rates-source-${source}`}
                    accessibilityRole="radio"
                    accessibilityLabel={`${name}. ${about}`}
                    accessibilityState={{ checked: chosen, disabled: locked }}
                    disabled={locked}
                    onPress={() => change({ source })}
                    style={({ pressed }) => [s.source, row, pressed && s.pressed]}
                  >
                    <Ionicons
                      name={chosen ? "radio-button-on" : "radio-button-off"}
                      size={22}
                      color={chosen ? primary.color : colors.textMuted}
                    />
                    <View style={s.grow}>
                      <Text style={[s.label, dir]}>{name}</Text>
                      <Text style={[s.hint, dir]}>{about}</Text>
                    </View>
                  </Pressable>
                );
              })}
            </View>
            {draft.source !== "own" && (
              <View style={s.section}>
                <Text style={[s.hint, dir]}>{r.mixed}</Text>
              </View>
            )}
            <SectionGap />
            <View style={s.section}>
              <CurrencySelector
                label={r.priced}
                value={draft.currency}
                allowedCurrencies={[...new Set([draft.currency, "AFN", ...currencies])]}
                disabled={locked}
                onChange={(currency) => change({ currency })}
              />
            </View>
            {(currencies.length > 1 || draft.total) && (
              <View style={[s.switch, row]}>
                <View style={s.grow}>
                  <Text style={[s.label, dir]}>{r.total}</Text>
                  <Text style={[s.hint, dir]}>
                    {r.totalHint.replace("{currency}", ltrIsolate(draft.currency))}
                  </Text>
                </View>
                <Switch
                  testID="rates-total"
                  accessibilityLabel={r.total}
                  value={draft.total}
                  disabled={locked}
                  onValueChange={(total) => change({ total })}
                />
              </View>
            )}
          </>
        )}
        {!canManage && (
          <View style={s.section}>
            <Text style={[s.hint, dir]}>{r.managers}</Text>
          </View>
        )}
      </ScrollView>
      {canManage && (dirty || busy || error) && (
        <EntrySaveBar>
          {error && (
            <Text accessibilityLiveRegion="polite" style={[s.error, dir]}>
              {r[error]}
            </Text>
          )}
          <Button
            fullWidth
            label={t("entry.save")}
            loading={busy}
            disabled={!dirty}
            onPress={() => void save()}
          />
        </EntrySaveBar>
      )}
    </>
  );
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bgDefault },
  form: { paddingBottom: space.xxxl },
  message: { padding: space.xl, gap: space.lg },
  section: { paddingHorizontal: space.xl, paddingVertical: space.md },
  switch: {
    alignItems: "center",
    gap: space.lg,
    paddingHorizontal: space.xl,
    paddingVertical: space.lg,
  },
  grow: { flex: 1, minWidth: 0, gap: 2 },
  source: {
    alignItems: "center",
    gap: space.md,
    minHeight: TOUCH_MIN,
    paddingHorizontal: space.xl,
    paddingVertical: space.md,
  },
  pressed: { backgroundColor: colors.bgMuted },
  title: { ...typography.labelBold, color: colors.textEmphasis },
  label: { ...typography.label, color: colors.textEmphasis },
  body: { ...typography.body, color: colors.textDefault },
  hint: { ...typography.bodySm, color: colors.textSubtle },
  error: { ...typography.body, color: colors.danger, marginBottom: space.sm },
});
