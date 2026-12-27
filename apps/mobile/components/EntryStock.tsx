import { StyleSheet, Text, View } from "react-native";
import { colors } from "../lib/colors";
import { bidiIsolate, ltrIsolate, textDir, useIsRTL } from "../lib/direction";
import { getLocale } from "../lib/i18n";
import { inventoryCopy } from "../lib/inventory-copy";
import { formatQuantity } from "../lib/inventory-model";
import type { StockFact } from "../lib/record-view";
import { space, typography } from "../lib/tokens";

// The products of an opened tally. They are read together with the list
// (lib/entry-facts.ts), from this book's own links and only for somebody who may
// see its stock. Never the peer's shared evidence.
export function EntryStock({
  lines,
  outgoing,
}: {
  lines: readonly StockFact[];
  outgoing: boolean;
}) {
  const dir = textDir(useIsRTL());
  const copy = inventoryCopy[getLocale()];
  if (!lines.length) return null;
  return (
    <View style={s.section}>
      <Text style={[s.heading, dir]}>{outgoing ? copy.stockOut : copy.stockIn}</Text>
      {lines.map((line, at) => (
        <Text key={at} style={[s.line, dir]}>
          {bidiIsolate(line.name) +
            " · " +
            ltrIsolate(formatQuantity(line.qty_milli)) +
            " " +
            bidiIsolate(line.unit)}
        </Text>
      ))}
    </View>
  );
}

const s = StyleSheet.create({
  section: { marginTop: space.sm, gap: space.xs },
  heading: { ...typography.bodySm, color: colors.textSubtle },
  line: { ...typography.bodySm, color: colors.textDefault },
});
