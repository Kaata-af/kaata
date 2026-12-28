import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import {
  KeyboardAvoidingView,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Button } from "../components/Button";
import { CurrencySelector } from "../components/CurrencySelector";
import { EmptyState } from "../components/EmptyState";
import { FormField, LTR_INPUT } from "../components/FormField";
import { LoadingSkeleton } from "../components/LoadingSkeleton";
import { OwnPrices, priceUnit } from "../components/OwnPrices";
import { RatesSignIn } from "../components/RatesSignIn";
import { ScreenHeader } from "../components/SettingsScreen";
import { useToast } from "../components/Toast";
import { colors } from "../lib/colors";
import { getCurrencyName, getEnabledCurrencies } from "../lib/currency";
import { getActiveVaultIdSyncMaybe } from "../lib/db-tx";
import { bidiIsolate, ltrIsolate, rowDir, textDir, useIsRTL } from "../lib/direction";
import { decimalText, type ExchangeRates } from "../lib/exchange-rates";
import { useFreshRates } from "../lib/exchange-rates-store";
import { formatTime } from "../lib/format";
import { getLocale, t } from "../lib/i18n";
import { rateTime } from "../lib/rate-time";
import { originName, ratesCopy, sourceName } from "../lib/rates-copy";
import {
  boardTime,
  converted,
  offerFor,
  offerSides,
  priceText,
  rateCodes,
  rateRows,
  type OfferSide,
  type RateRow,
} from "../lib/rates-model";
import { gutter, radius, space, TOUCH_MIN, typography } from "../lib/tokens";
import { transactionDay } from "../lib/transaction-date";
import { formatTransactionAmount } from "../lib/transaction-view";

/** What the market pays and asks for the money this kaata uses. Only for a
 * kaata that switched the rates on, and it changes no account. */
export default function RatesScreen() {
  const router = useRouter();
  const toast = useToast();
  const rtl = useIsRTL();
  const dir = textDir(rtl);
  const r = ratesCopy[getLocale()];
  const { on, rates, loaded, failed, signedOut, reload } = useFreshRates();
  const [vault] = useState(getActiveVaultIdSyncMaybe);
  const [currencies, setCurrencies] = useState<readonly string[]>();
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    if (!vault) return;
    let left = false;
    void getEnabledCurrencies(vault)
      .then((codes) => {
        if (!left) setCurrencies(codes);
      })
      .catch(() => {
        if (!left) setCurrencies([]);
      });
    return () => {
      left = true;
    };
  }, [vault]);
  const openSettings = () => router.push("/vault/rates");
  return (
    <SafeAreaView style={s.page} edges={["top", "bottom"]}>
      <ScreenHeader
        title={r.title}
        onBack={() => router.back()}
        isRTL={rtl}
        trailing={
          <Pressable
            testID="rates-settings"
            accessibilityRole="button"
            accessibilityLabel={r.settings}
            hitSlop={8}
            onPress={openSettings}
            style={({ pressed }) => pressed && s.dim}
          >
            <Ionicons name="settings-outline" size={22} color={colors.textEmphasis} />
          </Pressable>
        }
      />
      {signedOut ? (
        <RatesSignIn />
      ) : rates && currencies ? (
        <KeyboardAvoidingView style={s.page} behavior="height" enabled={Platform.OS === "android"}>
          <ScrollView
            automaticallyAdjustKeyboardInsets
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={s.content}
          >
            <Text style={[s.hint, dir]}>{r.hint}</Text>
            <Board rates={rates} currencies={currencies} />
            {rates.can_manage && (
              <Button
                variant="secondary"
                icon="create-outline"
                label={r.setMine}
                onPress={() => setEditing(true)}
              />
            )}
            <Converter rates={rates} currencies={currencies} />
          </ScrollView>
        </KeyboardAvoidingView>
      ) : failed ? (
        <EmptyState
          title={r.loadError}
          isRTL={rtl}
          action={<Button label={t("common.retry")} variant="secondary" onPress={reload} />}
        />
      ) : loaded && !on ? (
        <EmptyState
          title={r.settings}
          subtitle={r.intro}
          icon="swap-horizontal-outline"
          isRTL={rtl}
          action={<Button label={r.settings} variant="secondary" onPress={openSettings} />}
        />
      ) : (
        <LoadingSkeleton variant="list" style={s.page} />
      )}
      {editing && rates && currencies && (
        <OwnPrices
          rates={rates}
          currencies={currencies}
          close={(saved) => {
            setEditing(false);
            if (saved) toast.push(r.savedMine, "success");
          }}
        />
      )}
    </SafeAreaView>
  );
}

function Board({ rates, currencies }: { rates: ExchangeRates; currencies: readonly string[] }) {
  const rtl = useIsRTL();
  const row = rowDir(rtl);
  const dir = textDir(rtl);
  const r = ratesCopy[getLocale()];
  const { source, currency } = rates.settings;
  const [all, setAll] = useState(false);
  const { main, more } = useMemo(() => rateRows(rates, currencies), [rates, currencies]);
  if (![...main, ...more].some(({ offer }) => offer))
    return (
      <EmptyState
        size="inline"
        icon="swap-horizontal-outline"
        title={r.empty}
        subtitle={source === "own" ? r.emptyOwn : r.emptyBoard}
        isRTL={rtl}
      />
    );
  const rows = all || !main.length ? [...main, ...more] : main;
  // The world has one middle rate, so there is no buying and selling.
  const single = rows.every(({ offer }) => !offer || offer.buy === offer.sell);
  const written = boardTime(rates);
  const feed = rates.market ?? rates.world;
  const separator = rtl ? "، " : " · ";
  return (
    <View style={s.stack}>
      {feed?.failed && (
        <Text style={[s.notice, dir]}>
          {r.silent.replace("{source}", () => bidiIsolate(sourceName(r, source)))}
        </Text>
      )}
      <View style={s.card}>
        <View style={[s.head, row]}>
          <Text style={[s.column, s.grow, dir]}>
            {r.pricesIn.replace("{currency}", ltrIsolate(currency))}
          </Text>
          {single ? (
            <Text style={[s.column, s.cell, endText(rtl)]}>{r.rate}</Text>
          ) : (
            offerSides.map((side) => (
              <Text key={side} style={[s.column, s.cell, endText(rtl)]}>
                {r[side]}
              </Text>
            ))
          )}
        </View>
        {rows.map((price) => (
          <PriceRow
            key={price.code + price.against}
            row={price}
            rates={rates}
            single={single}
            written={written}
          />
        ))}
        {main.length > 0 && more.length > 0 && (
          <Pressable
            testID="rates-more"
            accessibilityRole="button"
            accessibilityState={{ expanded: all }}
            onPress={() => setAll(!all)}
            style={({ pressed }) => [s.more, row, pressed && s.pressed]}
          >
            <Text style={s.label}>{all ? r.fewer : r.more}</Text>
            <Ionicons
              name={all ? "chevron-up" : "chevron-down"}
              size={16}
              color={colors.textSubtle}
            />
          </Pressable>
        )}
      </View>
      {feed && (
        <View style={s.footer}>
          <Text style={[s.hint, dir]}>
            {[
              sourceName(r, source),
              written > 0 && rateTime(written),
              feed.checked_at > 0 && r.checked.replace("{time}", formatTime(feed.checked_at)),
            ]
              .filter((part): part is string => !!part)
              .map(bidiIsolate)
              .join(separator)}
          </Text>
          <View style={[s.sources, row]}>
            {rates.market && <Source href="https://sarafi.af" name="sarafi.af" />}
            {rows.some(({ offer }) => offer?.origin === "world") && (
              <Source href="https://www.exchangerate-api.com" name="Rates By Exchange Rate API" />
            )}
          </View>
        </View>
      )}
    </View>
  );
}

const endText = (rtl: boolean) => ({ textAlign: rtl ? ("left" as const) : ("right" as const) });

function Source({ href, name }: { href: string; name: string }) {
  return (
    <Pressable
      accessibilityRole="link"
      hitSlop={8}
      onPress={() => void Linking.openURL(href).catch(() => {})}
      style={({ pressed }) => pressed && s.dim}
    >
      <Text style={s.link}>{ltrIsolate(name)}</Text>
    </Pressable>
  );
}

function PriceRow({
  row: { code, offer, market, change },
  rates,
  single,
  written,
}: {
  row: RateRow;
  rates: ExchangeRates;
  single: boolean;
  written: number;
}) {
  const rtl = useIsRTL();
  const row = rowDir(rtl);
  const dir = textDir(rtl);
  const r = ratesCopy[getLocale()];
  const { source, currency } = rates.settings;
  const usual = source === "own" || source === "world" ? source : "market";
  const mine = offer?.origin === "own";
  const from = offer && offer.origin !== usual && originName(r, offer, source);
  // One's own price always says when it was set. The market's only when it is
  // from another day than the rest of the board.
  const dated =
    !!offer?.at && (mine || transactionDay(offer.at) !== transactionDay(written || Date.now()));
  const moved = change === 0 ? "" : `${change > 0 ? "▲" : "▼"} ${priceText(Math.abs(change))}`;
  const about = [from, dated && rateTime(offer.at)].filter((part): part is string => !!part);
  const sides: readonly OfferSide[] = single ? ["buy"] : offerSides;
  const name = getCurrencyName(code);
  const spoken = offer
    ? [
        `${name}, ${priceUnit(offer, currency, r)}`,
        ...sides.map((side) => `${single ? r.rate : r[side]} ${priceText(offer[side])}`),
        change !== 0 &&
          r[change > 0 ? "up" : "down"].replace("{amount}", priceText(Math.abs(change))),
        ...about,
      ]
        .filter(Boolean)
        .join(", ")
    : `${name}, ${r.none}`;
  return (
    <View style={[s.price, row]} accessible accessibilityLabel={spoken} testID={`rate-row-${code}`}>
      <View style={s.grow}>
        <Text style={[s.label, dir]} numberOfLines={2}>
          {name}
        </Text>
        {offer && (
          <Text style={[s.small, dir]}>
            {priceUnit(offer, currency, r)}
            {!!moved && `  ${ltrIsolate(moved)}`}
          </Text>
        )}
        {about.length > 0 && (
          <Text style={[s.small, dir]}>{about.map(bidiIsolate).join(rtl ? "، " : " · ")}</Text>
        )}
      </View>
      {!offer ? (
        <Text style={[s.small, s.cell, endText(rtl)]}>{r.none}</Text>
      ) : (
        sides.map((side) => (
          <View key={side} style={s.cell}>
            <Text style={[s.value, endText(rtl)]} numberOfLines={1} adjustsFontSizeToFit>
              {ltrIsolate(priceText(offer[side], true))}
            </Text>
            {market && (
              <Text style={[s.small, endText(rtl)]} numberOfLines={2}>
                {r.market} {ltrIsolate(priceText(market[side], true))}
              </Text>
            )}
          </View>
        ))
      )}
    </View>
  );
}

function Converter({ rates, currencies }: { rates: ExchangeRates; currencies: readonly string[] }) {
  const rtl = useIsRTL();
  const row = rowDir(rtl);
  const dir = textDir(rtl);
  const r = ratesCopy[getLocale()];
  const codes = rateCodes(rates, currencies);
  const [amount, setAmount] = useState("100");
  const [pair, setPair] = useState([codes[0], rates.settings.currency]);
  // A choice can disappear, for example with the price that somebody removed.
  const [from, to] = pair.map((code, index) => (codes.includes(code) ? code : codes[index]));
  if (codes.length < 2) return null;
  const offer = offerFor(rates, from, to);
  const typed = decimalText(amount);
  const minor = Math.round(Number(typed) * 100);
  const sides: readonly OfferSide[] = offer?.buy === offer?.sell ? ["buy"] : offerSides;
  const result = (side: OfferSide) => {
    const value = offer && minor > 0 ? converted(minor, from, offer, side) : 0;
    return value > 0 && Number.isSafeInteger(value) ? formatTransactionAmount(value) : "—";
  };
  return (
    <View style={[s.card, s.converter]}>
      <Text style={[s.title, dir]} accessibilityRole="header">
        {r.convert}
      </Text>
      <FormField
        testID="convert-amount"
        label={r.amount}
        style={LTR_INPUT}
        keyboardType="decimal-pad"
        maxLength={16}
        value={amount}
        onChangeText={setAmount}
      />
      <View style={[s.pair, row]}>
        <CurrencySelector
          compact
          label={r.outOf}
          value={from}
          allowedCurrencies={codes}
          onChange={(code) => setPair([code, code === to ? from : to])}
        />
        <Pressable
          testID="convert-swap"
          accessibilityRole="button"
          accessibilityLabel={r.swap}
          onPress={() => setPair([to, from])}
          style={({ pressed }) => [s.swap, pressed && s.pressed]}
        >
          <Ionicons name="swap-horizontal-outline" size={20} color={colors.textEmphasis} />
        </Pressable>
        <CurrencySelector
          compact
          label={r.into}
          value={to}
          allowedCurrencies={codes}
          onChange={(code) => setPair([code === from ? to : from, code])}
        />
      </View>
      {offer ? (
        sides.map((side) => (
          <View key={side} style={[s.result, row]} accessible testID={`convert-${side}`}>
            <Text style={[s.small, s.grow, dir]}>
              {sides.length > 1 ? r[side] : r.rate} {ltrIsolate(priceText(offer[side]))}
            </Text>
            <Text style={s.value} numberOfLines={1} adjustsFontSizeToFit>
              {ltrIsolate(`${result(side)} ${to}`)}
            </Text>
          </View>
        ))
      ) : (
        <Text style={[s.small, dir]}>{r.none}</Text>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bgDefault },
  content: { padding: gutter.ledger, gap: space.lg, paddingBottom: space.xxxl },
  stack: { gap: space.sm },
  grow: { flex: 1, minWidth: 0 },
  dim: { opacity: 0.6 },
  pressed: { backgroundColor: colors.bgMuted },
  card: {
    borderWidth: 1,
    borderColor: colors.borderDefault,
    borderRadius: radius.lg,
    overflow: "hidden",
  },
  head: {
    alignItems: "center",
    gap: space.md,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
    backgroundColor: colors.bgMuted,
  },
  column: { ...typography.bodySm, color: colors.textSubtle },
  cell: { width: 82 },
  price: {
    alignItems: "center",
    gap: space.md,
    minHeight: TOUCH_MIN,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.borderDefault,
  },
  title: { ...typography.title, color: colors.textEmphasis },
  label: { ...typography.label, color: colors.textEmphasis },
  small: { ...typography.hint, color: colors.textSubtle },
  value: { ...typography.numRow, color: colors.textEmphasis },
  more: {
    alignItems: "center",
    justifyContent: "center",
    gap: space.xs,
    minHeight: TOUCH_MIN,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.borderDefault,
  },
  footer: { gap: space.xs },
  sources: { flexWrap: "wrap", gap: space.lg },
  hint: { ...typography.bodySm, color: colors.textSubtle },
  link: {
    ...typography.bodySm,
    color: colors.textDefault,
    textDecorationLine: "underline",
    paddingVertical: space.xs,
  },
  notice: {
    ...typography.bodySm,
    color: colors.textDefault,
    backgroundColor: colors.bgMuted,
    borderRadius: radius.md,
    padding: space.md,
    overflow: "hidden",
  },
  converter: { padding: space.lg, gap: space.sm },
  pair: { flexWrap: "wrap", alignItems: "center", gap: space.sm },
  swap: {
    width: TOUCH_MIN,
    height: TOUCH_MIN,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: TOUCH_MIN / 2,
  },
  result: { alignItems: "center", gap: space.md, minHeight: 36 },
});
