import { useRef, useState } from "react";
import { Keyboard, Platform, StyleSheet, Text, View } from "react-native";
import { colors } from "../lib/colors";
import { CURRENCIES, getCurrencyName } from "../lib/currency";
import { bidiIsolate, ltrIsolate, rowDir, textDir, useIsRTL } from "../lib/direction";
import { quoteUnit, type QuotePair } from "../lib/exchange-quote";
import { middleRate, rateBetween, type ExchangeRates } from "../lib/exchange-rates";
import { saveRates, type RatesSaved } from "../lib/exchange-rates-store";
import { getLocale, t } from "../lib/i18n";
import { readPriceMessage } from "../lib/price-message";
import { ratesCopy, type RatesCopy } from "../lib/rates-copy";
import {
  marketOffer,
  offerSides,
  ownPrice,
  ownPrices,
  ownToSave,
  priceText,
  typedPrices,
  type TypedPrices,
} from "../lib/rates-model";
import { isMetal } from "../lib/receipt-method";
import { radius, space, typography } from "../lib/tokens";
import { Button } from "./Button";
import { CurrencyPickerSheet } from "./CurrencyPickerSheet";
import { EntrySaveBar } from "./EntrySaveBar";
import { FormField, LTR_INPUT } from "./FormField";
import { SheetKeyboardAvoidingView, SheetScrollView } from "./PageSheet";
import { ProtectedModal } from "./ProtectedModal";
import { ScreenHeader } from "./SettingsScreen";
import { useSheetMotionPreference } from "./SheetBackdrop";
import { SheetSurface } from "./SheetSurface";
import { useDraftDismissal } from "./useDraftDismissal";

/** "1 USD", and "1 USD in IRT" where the price is not in the usual currency. */
export function priceUnit(pair: QuotePair, usual: string, r: RatesCopy) {
  const unit = ltrIsolate(quoteUnit(pair));
  return pair.other === usual
    ? unit
    : r.against.replace("{unit}", unit).replace("{other}", ltrIsolate(pair.other));
}

const EMPTY_MESSAGE = { text: "", pairs: [] as string[], unread: [] as string[] };

/** A kaata's own prices. Someone types them, or pastes what a market sent to a
 * Telegram or WhatsApp group and looks it over before saving. */
export function OwnPrices({
  rates,
  currencies,
  close,
}: {
  rates: ExchangeRates;
  currencies: readonly string[];
  close: (saved?: boolean) => void;
}) {
  const rtl = useIsRTL();
  const row = rowDir(rtl);
  const dir = textDir(rtl);
  const r = ratesCopy[getLocale()];
  const reduced = useSheetMotionPreference();
  const { currency, own } = rates.settings;
  const [message, setMessage] = useState(EMPTY_MESSAGE);
  const [typed, setTyped] = useState<TypedPrices>({});
  const [invalid, setInvalid] = useState(false);
  const [error, setError] = useState<Exclude<RatesSaved, "saved"> | null>(null);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const rows = ownPrices(rates, currencies, typed);
  const dirty = Object.keys(typed).length > 0;
  const blank = { buy: "", sell: "" };
  const dismissal = useDraftDismissal(dirty, busy, () => close());

  function read(text: string) {
    const { prices, unread } = readPriceMessage(text, currency, (unit, other) => {
      const rate = rateBetween(rates, unit, other);
      return rate && middleRate(rate);
    });
    const next = typedPrices(prices, currencies);
    setTyped((old) => ({
      ...Object.fromEntries(Object.entries(old).filter(([pair]) => !message.pairs.includes(pair))),
      ...next,
    }));
    setMessage({ text, pairs: Object.keys(next), unread });
    setInvalid(false);
  }

  async function save() {
    if (writing.current || !dirty) return;
    Keyboard.dismiss();
    const prices = ownToSave(rates, rows);
    setInvalid(!prices);
    setError(null);
    if (!prices) return;
    writing.current = true;
    setBusy(true);
    const result = await saveRates({ ...rates.settings, own: prices });
    writing.current = false;
    setBusy(false);
    if (result === "saved") close(true);
    else setError(result);
  }

  const found = message.pairs.length;
  const others = CURRENCIES.map(({ code }) => code).filter(
    (code) =>
      code !== currency &&
      !isMetal(code) &&
      !rows.some(({ unit, other }) => unit === code || other === code),
  );
  const saveAction = {
    label: t("entry.save"),
    onPress: () => void save(),
    loading: busy,
    disabled: !dirty,
  };
  return (
    <ProtectedModal
      sheet={dismissal.sheet}
      visible
      animationType={reduced ? "none" : "slide"}
      onRequestClose={dismissal.dismiss}
    >
      <SheetSurface fullScreen style={s.page}>
        <ScreenHeader title={r.own} onBack={dismissal.dismiss} isRTL={rtl} backDisabled={busy} />
        <SheetKeyboardAvoidingView
          style={s.page}
          behavior={Platform.OS === "ios" ? "padding" : "height"}
          saveAction={saveAction}
        >
          <SheetScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.form}>
            <FormField
              testID="own-prices-message"
              label={r.paste}
              placeholder={r.pastePlace}
              value={message.text}
              onChangeText={read}
              editable={!busy}
              multiline
              maxLength={8000}
              style={s.message}
            />
            {!!message.text.trim() && (
              <View style={s.read} accessibilityLiveRegion="polite" testID="own-prices-read">
                <Text style={[s.label, dir]}>
                  {found === 0
                    ? r.readNone
                    : found === 1
                      ? r.readOne
                      : r.readMany.replace("{count}", ltrIsolate(String(found)))}
                </Text>
                {message.unread.length > 0 && (
                  <>
                    <Text style={[s.hint, dir]}>{r.unread}:</Text>
                    {message.unread.slice(0, 8).map((line) => (
                      <Text key={line} style={[s.hint, dir]} numberOfLines={2}>
                        {bidiIsolate(line)}
                      </Text>
                    ))}
                  </>
                )}
              </View>
            )}
            <Text style={[s.hint, dir]}>
              {rates.market || rates.world ? r.follow : r.followNone}
            </Text>
            {rows.map((price) => {
              const code = price.unit === currency ? price.other : price.unit;
              const market = marketOffer(rates, price.unit, price.other);
              const wrong = invalid && ownPrice(price) === null;
              return (
                <View key={price.pair} style={s.price}>
                  <Text style={[s.label, dir]}>
                    {bidiIsolate(getCurrencyName(code))} · {priceUnit(price, currency, r)}
                  </Text>
                  <View style={[s.pair, row]}>
                    {offerSides.map((side) => (
                      <View key={side} style={s.grow}>
                        <FormField
                          testID={`own-${price.pair}-${side}`}
                          label={r[side]}
                          accessibilityLabel={`${r[side]} ${ltrIsolate(quoteUnit(price))}`}
                          style={LTR_INPUT}
                          keyboardType="decimal-pad"
                          calculatorPrecision={12}
                          editable={!busy}
                          maxLength={20}
                          placeholder={market ? priceText(market[side]) : undefined}
                          value={price[side]}
                          error={wrong ? " " : null}
                          onChangeText={(value) => {
                            const { buy, sell } = price;
                            setInvalid(false);
                            setTyped((old) => ({
                              ...old,
                              [price.pair]: { buy, sell, [side]: value },
                            }));
                          }}
                        />
                      </View>
                    ))}
                  </View>
                </View>
              );
            })}
            <Button
              variant="secondary"
              icon="add"
              label={r.add}
              disabled={busy}
              onPress={() => {
                Keyboard.dismiss();
                setPicking(true);
              }}
            />
            {Object.keys(own).length > 0 && (
              <Button
                variant="secondary"
                label={r.clear}
                disabled={busy}
                onPress={() => {
                  setMessage(EMPTY_MESSAGE);
                  setTyped(Object.fromEntries(rows.map(({ pair }) => [pair, blank])));
                }}
              />
            )}
          </SheetScrollView>
          <EntrySaveBar>
            {(invalid || error) && (
              <Text style={[s.error, dir]} accessibilityLiveRegion="polite">
                {error ? r[error] : r.invalid}
              </Text>
            )}
            <Button {...saveAction} fullWidth />
          </EntrySaveBar>
        </SheetKeyboardAvoidingView>
        <CurrencyPickerSheet
          visible={picking}
          selectedCode=""
          title={r.add}
          allowedCurrencies={others}
          onSelect={(code) => {
            setPicking(false);
            setTyped((old) => ({ ...old, [ownPrices(rates, [code])[0].pair]: blank }));
          }}
          onDismiss={() => setPicking(false)}
        />
        {dismissal.dialog}
      </SheetSurface>
    </ProtectedModal>
  );
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bgDefault },
  form: { padding: space.lg, gap: space.md },
  message: { minHeight: 88, maxHeight: 200, paddingVertical: space.md, textAlignVertical: "top" },
  read: {
    backgroundColor: colors.bgMuted,
    borderRadius: radius.md,
    padding: space.md,
    gap: space.xs,
  },
  price: { gap: space.sm },
  pair: { gap: space.md },
  grow: { flex: 1, minWidth: 0 },
  label: { ...typography.label, color: colors.textEmphasis },
  hint: { ...typography.bodySm, color: colors.textSubtle },
  error: { ...typography.body, color: colors.danger, marginBottom: space.sm },
});
