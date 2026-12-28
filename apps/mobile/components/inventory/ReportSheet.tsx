import { Ionicons } from "@expo/vector-icons";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AppState, Keyboard, Pressable, StyleSheet, Text, View } from "react-native";
import { useCalendar } from "../../lib/calendar";
import { colors } from "../../lib/colors";
import { getCurrencyLabel } from "../../lib/currency";
import { ltrIsolate } from "../../lib/direction";
import { inventoryCopy } from "../../lib/inventory-copy";
import type { Movement, Product } from "../../lib/inventory-model";
import {
  buildInventoryReport,
  isBelowZero,
  lacksCost,
  stockCost,
  type InventoryReportDocument,
  type InventoryReportKind,
} from "../../lib/inventory-report";
import { inventoryReportCopy } from "../../lib/inventory-report-copy";
import { productSearch, stockProblem } from "../../lib/inventory-view";
import { moneyText, say, signedText, stockText } from "../../lib/stock-text";
import { datePresetRange, localDayStart, shiftLocalDay } from "../../lib/tally-date-filter";
import { radius, space, TOUCH_MIN, typography } from "../../lib/tokens";
import { formatTransactionAmount } from "../../lib/transaction-view";
import { Button } from "../Button";
import { EntrySaveBar } from "../EntrySaveBar";
import { SheetFlatList } from "../PageSheet";
import { ProtectedModal } from "../ProtectedModal";
import { ScreenHeader } from "../SettingsScreen";
import { useSheetMotionPreference } from "../SheetBackdrop";
import { SheetSurface } from "../SheetSurface";
import { TransactionDates, type TransactionPeriod } from "../TransactionDates";
import { NoticeText } from "./Notices";
import { Chip, Heading, p, SearchBar, useLocaleText } from "./parts";

function useRange(period: TransactionPeriod) {
  const calendar = useCalendar();
  const [today, setToday] = useState(() => localDayStart(Date.now()));
  useEffect(() => {
    if (period !== "today" && period !== "month") return;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = () => {
      clearTimeout(timer);
      const now = Date.now();
      setToday(localDayStart(now));
      timer = setTimeout(refresh, shiftLocalDay(now, 1) - now + 100);
    };
    refresh();
    const app = AppState.addEventListener("change", (state) => {
      if (state === "active") refresh();
    });
    return () => {
      clearTimeout(timer);
      app.remove();
    };
  }, [period]);
  const range = useMemo(
    () =>
      period === "all"
        ? null
        : typeof period === "object"
          ? period
          : datePresetRange(period, today, calendar),
    [calendar, period, today],
  );
  return { range, calendar };
}

/** What stands in the list: a product of the value page, or a line of a report. */
type Entry =
  | { key: string; title: string; hint?: string }
  | { key: string; product: Product; missing?: "cost" | "stock" }
  | { key: string; cells: string[] };

/** What the stock is worth, the price list, and what came in and went out. */
export function ReportSheet({
  kind,
  kinds,
  onKind,
  singleProduct,
  products,
  movements,
  close,
  onExport,
  onMissing,
  children,
}: {
  kind: InventoryReportKind;
  /** The others that are a tap away. */
  kinds?: readonly InventoryReportKind[];
  onKind?: (kind: InventoryReportKind) => void;
  singleProduct: boolean;
  products: Product[];
  movements: Movement[];
  close: () => void;
  onExport: (report: InventoryReportDocument, action: "pdf" | "print") => void | Promise<void>;
  /** Write what is missing from the sum: a purchase cost, or how many are there. */
  onMissing?: (product: Product, what: "cost" | "stock") => void;
  children?: ReactNode;
}) {
  const { c: words, rtl, row, dir, locale } = useLocaleText();
  const c = inventoryReportCopy[locale];
  const reduced = useSheetMotionPreference();
  const [query, setQuery] = useState("");
  const [period, setPeriod] = useState<TransactionPeriod>("all");
  const { range, calendar } = useRange(period);
  const report = useMemo(
    () => buildInventoryReport({ kind, products, movements, query, locale, range, calendar }),
    [kind, products, movements, query, locale, range, calendar],
  );
  const moving = kind === "in" || kind === "out";
  const entries = useMemo((): Entry[] => {
    if (kind !== "value") return report.rows.map((cells, index) => ({ key: String(index), cells }));
    // The same products as on paper. What is missing stands first, with its way out.
    const found = productSearch(products, query)
      .filter((product) => !product.archived)
      .sort((a, b) => a.name.localeCompare(b.name) || a.sku.localeCompare(b.sku));
    const part = (title: string, rows: Product[], hint?: string, missing?: "cost" | "stock") =>
      rows.length
        ? [
            { key: title, title, hint },
            ...rows.map((product) => ({ key: product.id, product, missing })),
          ]
        : [];
    const gaps: Entry[] = [
      ...part(
        words.noCostTitle,
        found.filter(lacksCost),
        onMissing ? words.noCostHint : words.noCostOnly,
        "cost",
      ),
      ...part(
        words.belowZero,
        found.filter(isBelowZero),
        onMissing ? words.belowHint : words.noCostOnly,
        "stock",
      ),
    ];
    const counted = part(
      words.inTotal,
      found.filter((product) => !lacksCost(product) && !isBelowZero(product)),
    );
    // One list alone needs no name.
    return gaps.length ? [...gaps, ...counted] : counted.slice(1);
  }, [kind, report, products, query, words, onMissing]);
  const empty = !report.rows.length;

  const [busy, setBusy] = useState<"pdf" | "print" | null>(null);
  const [failed, setFailed] = useState<InventoryReportDocument | null>(null);
  const exporting = useRef(false);
  const current = useRef<InventoryReportDocument | null>(report);
  useEffect(() => {
    current.current = report;
    return () => {
      current.current = null;
    };
  }, [report]);
  const dismiss = () => {
    if (!exporting.current) close();
  };
  const output = async (action: "pdf" | "print") => {
    if (empty || exporting.current || current.current !== report) return;
    exporting.current = true;
    setFailed(null);
    setBusy(action);
    Keyboard.dismiss();
    try {
      await onExport(report, action);
    } catch {
      if (current.current === report) setFailed(report);
    } finally {
      exporting.current = false;
      if (current.current) setBusy(null);
    }
  };

  const header = (
    <View style={s.top}>
      {!!kinds && kinds.length > 1 && (
        <View accessibilityRole="radiogroup" style={[p.chips, row]}>
          {kinds.map((key) => (
            <Chip
              key={key}
              radio
              testID={"inventory-report-" + key}
              label={c[key]}
              chosen={key === kind}
              disabled={!!busy}
              onPress={() => {
                Keyboard.dismiss();
                onKind?.(key);
              }}
            />
          ))}
        </View>
      )}
      {kind === "value" ? (
        <ValueCard
          totals={report.totals}
          missing={products.some((product) => !product.archived && lacksCost(product))}
        />
      ) : (
        <>
          {report.totals.length > 0 && (
            <View style={s.card}>
              {report.totals.map((total) => {
                const [label, amount] = total.split("   ");
                return (
                  <View key={total} style={[s.line, row]}>
                    <Text style={[p.body, dir]}>{label}</Text>
                    <Text style={s.total}>{directedAmount(amount)}</Text>
                  </View>
                );
              })}
            </View>
          )}
          <Text style={[p.hint, dir]}>{report.subtitle}</Text>
        </>
      )}
      {kind === "value" && report.subtitle.includes(c.review) && (
        <NoticeText attention>{c.review}</NoticeText>
      )}
      {kind === "prices" &&
        products.some((product) => !product.archived && stockProblem(product)) && (
          <NoticeText attention>{c.withheld}</NoticeText>
        )}
      {moving && <TransactionDates value={period} onChange={setPeriod} />}
      {!singleProduct && <SearchBar value={query} onChange={setQuery} />}
    </View>
  );
  return (
    <ProtectedModal
      sheet={busy ? "locked" : "dismissible"}
      visible
      animationType={reduced ? "none" : "slide"}
      onRequestClose={dismiss}
      over={children}
    >
      <SheetSurface fullScreen style={p.page}>
        <ScreenHeader title={report.title} isRTL={rtl} onBack={dismiss} backDisabled={!!busy} />
        <SheetFlatList
          style={p.grow}
          data={entries}
          keyExtractor={(entry) => entry.key}
          contentContainerStyle={s.content}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          automaticallyAdjustKeyboardInsets
          ListHeaderComponent={header}
          ListEmptyComponent={
            <Text style={[p.hint, s.empty]}>
              {moving
                ? c.noMovement
                : query.trim()
                  ? say(locale, "notFound", { text: query.trim() })
                  : inventoryCopy[locale].noResults}
            </Text>
          }
          renderItem={({ item }) =>
            "title" in item ? (
              <View>
                <Heading title={item.title} />
                {!!item.hint && <Text style={[p.hint, dir]}>{item.hint}</Text>}
              </View>
            ) : "product" in item ? (
              <ValueRow
                product={item.product}
                missing={item.missing}
                onPress={
                  item.missing && onMissing
                    ? () => onMissing(item.product, item.missing!)
                    : undefined
                }
              />
            ) : (
              <ReportRow cells={item.cells} kind={kind} />
            )
          }
        />
        <EntrySaveBar>
          {failed === report && (
            <Text accessibilityRole="alert" style={[p.attention, dir]}>
              {c.failed}
            </Text>
          )}
          <View style={[s.outputs, row]}>
            {(["print", "pdf"] as const).map((action) => (
              <View key={action} style={p.grow}>
                <Button
                  fullWidth
                  variant={action === "print" ? "secondary" : "primary"}
                  label={c[action]}
                  icon={action === "print" ? "print-outline" : "share-outline"}
                  disabled={empty || !!busy}
                  loading={busy === action}
                  onPress={() => void output(action)}
                />
              </View>
            ))}
          </View>
        </EntrySaveBar>
      </SheetSurface>
    </ProtectedModal>
  );
}

/** The sum, or what has to be written before there is one. Never a dash. */
function ValueCard({ totals, missing }: { totals: string[]; missing: boolean }) {
  const { c, dir } = useLocaleText();
  if (!totals.length && !missing) return null;
  return (
    <View style={s.card}>
      <Text style={[p.hint, dir]}>{totals.length ? c.stockCost : c.valueNone}</Text>
      {totals.map((total) => (
        <Text
          key={total}
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.5}
          style={[s.value, dir]}
        >
          {ltrIsolate(total.split("   ")[1])}
        </Text>
      ))}
    </View>
  );
}

function ValueRow({
  product,
  missing,
  onPress,
}: {
  product: Product;
  missing?: "cost" | "stock";
  onPress?: () => void;
}) {
  const { c, rtl, row, dir, locale } = useLocaleText();
  const currency = getCurrencyLabel(product.currency);
  const value = missing ? null : stockCost(product);
  const left = stockText(locale, product, product.on_hand_milli);
  return (
    <Pressable
      disabled={!onPress}
      accessibilityRole={onPress ? "button" : undefined}
      onPress={onPress}
      style={({ pressed }) => [s.row, row, pressed && p.pressed]}
    >
      <View style={p.grow}>
        <Text style={[p.title, dir]}>{product.name}</Text>
        <Text style={[missing === "stock" ? p.attention : p.hint, dir]}>
          {missing === "stock" ? `${c.belowZero}  ${left}` : left}
          {!!product.cost_minor &&
            !missing &&
            `  ·  ${moneyText(product.cost_minor)} ${say(locale, "per", { unit: product.unit })}`}
        </Text>
      </View>
      {value !== null && (
        <Text style={s.amount}>{ltrIsolate(`${formatTransactionAmount(value)} ${currency}`)}</Text>
      )}
      {onPress && (
        <Ionicons
          name={rtl ? "chevron-back" : "chevron-forward"}
          size={18}
          color={colors.textSubtle}
        />
      )}
    </Pressable>
  );
}

/** A count already reads in the language of the report. Only money goes from left to right. */
const directedAmount = (amount: string) =>
  /^[\u200e\u200f]/.test(amount) ? amount : ltrIsolate(amount);

function ReportRow({ cells, kind }: { cells: string[]; kind: InventoryReportKind }) {
  const { row, dir, locale } = useLocaleText();
  const [quantity, rate, amount] = cells.slice(-3);
  const moving = kind === "in" || kind === "out";
  return (
    <View style={[s.row, row]}>
      <View style={p.grow}>
        <Text style={[p.title, dir]}>{cells[0]}</Text>
        {moving ? (
          <>
            <Text style={[p.hint, dir]}>{`${cells[1]} · ${cells[2]}`}</Text>
            <Text style={[p.hint, dir]}>
              {signedText(locale, kind === "in", quantity) +
                (rate === "—" ? "" : " × " + ltrIsolate(rate))}
            </Text>
          </>
        ) : (
          <Text style={[p.hint, dir]}>{[cells[1], cells[2]].filter(Boolean).join(" · ")}</Text>
        )}
      </View>
      {amount !== "—" && <Text style={s.amount}>{ltrIsolate(amount)}</Text>}
    </View>
  );
}

const s = StyleSheet.create({
  content: { paddingHorizontal: space.lg, paddingBottom: space.xl },
  top: { gap: space.md, paddingTop: space.md, paddingBottom: space.xs },
  card: {
    gap: space.xs,
    padding: space.md,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.borderDefault,
    backgroundColor: colors.bgMuted,
  },
  line: {
    alignItems: "baseline",
    justifyContent: "space-between",
    flexWrap: "wrap",
    columnGap: space.sm,
  },
  total: { ...typography.heading, color: colors.textEmphasis, maxWidth: "100%" },
  value: {
    ...typography.display,
    color: colors.textEmphasis,
    fontVariant: ["tabular-nums"],
  },
  row: {
    minHeight: TOUCH_MIN + 12,
    alignItems: "center",
    gap: space.md,
    paddingVertical: space.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderSubtle,
  },
  amount: { ...typography.numRow, color: colors.textEmphasis, maxWidth: "48%" },
  outputs: { gap: space.sm },
  empty: { paddingVertical: space.xxl, textAlign: "center" },
});
