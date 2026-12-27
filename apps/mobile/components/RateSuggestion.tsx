import { Pressable, StyleSheet, Text, View } from "react-native";
import { colors } from "../lib/colors";
import { bidiIsolate, ltrIsolate, rowDir, textDir, useIsRTL } from "../lib/direction";
import { quoteUnit } from "../lib/exchange-quote";
import { useRates } from "../lib/exchange-rates-store";
import { getLocale } from "../lib/i18n";
import { rateTime } from "../lib/rate-time";
import { originName, ratesCopy } from "../lib/rates-copy";
import {
  converted,
  offerFor,
  offerSides,
  priceText,
  type Offer,
  type OfferSide,
} from "../lib/rates-model";
import { radius, space, typography } from "../lib/tokens";

/** Today's buy and sell offers beside a field. Each button applies its price. */
export function RateSuggestion({
  from,
  to,
  named = false,
  onPick,
}: {
  from: string;
  to: string;
  /** Says what the price is for, where no question above it does. */
  named?: boolean;
  onPick: (offer: Offer, side: OfferSide) => void;
}) {
  const rtl = useIsRTL();
  const { rates } = useRates();
  const r = ratesCopy[getLocale()];
  const offer = rates && offerFor(rates, from, to);
  if (!offer) return null;
  const sides = offer.buy === offer.sell ? offerSides.slice(0, 1) : offerSides;
  const source = originName(r, offer, rates.settings.source);
  return (
    <View style={s.group} testID="rate-suggestion">
      <View style={[s.row, rowDir(rtl)]}>
        {named && <Text style={s.unit}>{ltrIsolate(quoteUnit(offer))}</Text>}
        {sides.map((side) => {
          const price = ltrIsolate(priceText(offer[side]) + (named ? ` ${offer.other}` : ""));
          const label = sides.length > 1 ? `${r[side]} ${price}` : price;
          return (
            <Pressable
              key={side}
              testID={`rate-${side}`}
              accessibilityRole="button"
              accessibilityLabel={`${r.use}: ${ltrIsolate(quoteUnit(offer))}, ${label}`}
              hitSlop={{ top: 4, bottom: 4 }}
              onPress={() => onPick(offer, side)}
              style={({ pressed }) => [s.price, pressed && s.pressed]}
            >
              <Text style={s.label}>{label}</Text>
            </Pressable>
          );
        })}
      </View>
      {!!source && (
        <Text style={[s.source, textDir(rtl)]}>
          {[source, rateTime(offer.at)].map(bidiIsolate).join(rtl ? "، " : " · ")}
        </Text>
      )}
    </View>
  );
}

type Known = { currency: string; minor: number };

/** The same below two amounts in different currencies. Once one of them is
 * typed, a tap works out the other. */
export function AmountRate({
  from,
  to,
  onChange,
}: {
  from: Known;
  to: Known;
  onChange: (side: "from" | "to", amount: string) => void;
}) {
  if (!from.currency || !to.currency || from.currency === to.currency) return null;
  if (!(from.minor > 0 || to.minor > 0)) return null;
  const [known, side] = from.minor > 0 ? ([from, "to"] as const) : ([to, "from"] as const);
  return (
    <RateSuggestion
      named
      from={from.currency}
      to={to.currency}
      onPick={(offer, price) => {
        const minor = converted(known.minor, known.currency, offer, price);
        if (minor > 0 && Number.isSafeInteger(minor)) onChange(side, String(minor / 100));
      }}
    />
  );
}

const s = StyleSheet.create({
  group: { gap: space.xs },
  row: { flexWrap: "wrap", alignItems: "center", gap: space.sm },
  unit: { ...typography.bodySm, color: colors.textSubtle },
  price: {
    minHeight: 36,
    justifyContent: "center",
    paddingHorizontal: space.md,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.borderDefault,
    backgroundColor: colors.bgDefault,
  },
  pressed: { backgroundColor: colors.bgMuted },
  label: { ...typography.label, fontSize: 14, color: colors.textEmphasis },
  source: { ...typography.hint, color: colors.textSubtle },
});
