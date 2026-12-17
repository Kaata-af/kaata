import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AppState, Keyboard, StyleSheet, Text, View } from "react-native";
import { useCalendar } from "../lib/calendar";
import { colors } from "../lib/colors";
import { ltrIsolate, rowDir, textDir, useIsRTL } from "../lib/direction";
import { getLocale } from "../lib/i18n";
import { inventoryCopy } from "../lib/inventory-copy";
import type { Movement, Product } from "../lib/inventory-model";
import {
  buildInventoryReport,
  type InventoryReportDocument,
  type InventoryReportKind,
} from "../lib/inventory-report";
import { inventoryReportCopy } from "../lib/inventory-report-copy";
import { stockProblem } from "../lib/inventory-view";
import { datePresetRange, localDayStart, shiftLocalDay } from "../lib/tally-date-filter";
import { space, typography } from "../lib/tokens";
import { Button } from "./Button";
import { inventoryStyles as s, ProductSearch } from "./InventoryControls";
import { SheetFlatList } from "./PageSheet";
import { ProtectedModal } from "./ProtectedModal";
import { ScreenHeader } from "./SettingsScreen";
import { useSheetMotionPreference } from "./SheetBackdrop";
import { SheetSurface } from "./SheetSurface";
import { TransactionDates, type TransactionPeriod } from "./TransactionDates";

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

export function InventoryReport({
  kind,
  singleProduct,
  products,
  movements,
  close,
  onExport,
  children,
}: {
  kind: InventoryReportKind;
  singleProduct: boolean;
  products: Product[];
  movements: Movement[];
  close: () => void;
  onExport: (report: InventoryReportDocument, action: "pdf" | "print") => void | Promise<void>;
  children?: ReactNode;
}) {
  const locale = getLocale();
  const c = inventoryReportCopy[locale];
  const rtl = useIsRTL(),
    dir = textDir(rtl);
  const reduced = useSheetMotionPreference();
  const [query, setQuery] = useState("");
  const [period, setPeriod] = useState<TransactionPeriod>("all");
  const { range, calendar } = useRange(period);
  const report = useMemo(
    () => buildInventoryReport({ kind, products, movements, query, locale, range, calendar }),
    [kind, products, movements, query, locale, range, calendar],
  );
  const moving = kind === "in" || kind === "out";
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
    <View style={styles.filters}>
      {!singleProduct && <ProductSearch value={query} set={setQuery} />}
      {kind === "prices" && products.some((p) => !p.archived && stockProblem(p)) && (
        <Text style={[s.hint, dir]}>{c.withheld}</Text>
      )}
      {moving && <TransactionDates value={period} onChange={setPeriod} />}
      <View style={report.totals.length ? s.surface : undefined}>
        {report.totals.map((total) => {
          const [label, amount] = total.split("   ");
          return (
            <View key={total} style={[styles.line, rowDir(rtl)]}>
              <Text style={[s.body, dir]}>{label}</Text>
              <Text style={[styles.total, textDir(!rtl)]}>{ltrIsolate(amount)}</Text>
            </View>
          );
        })}
        <Text style={[s.hint, dir]}>{report.subtitle}</Text>
      </View>
    </View>
  );
  return (
    <ProtectedModal
      sheet={busy ? "locked" : "dismissible"}
      visible
      animationType={reduced ? "none" : "slide"}
      onRequestClose={dismiss}
    >
      <SheetSurface fullScreen style={s.page}>
        <ScreenHeader title={report.title} isRTL={rtl} onBack={dismiss} backDisabled={!!busy} />
        <SheetFlatList
          data={report.rows}
          keyExtractor={(_, index) => String(index)}
          contentContainerStyle={s.form}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          automaticallyAdjustKeyboardInsets
          ListHeaderComponent={header}
          ListEmptyComponent={
            <Text style={[s.hint, styles.empty]}>
              {moving ? c.noMovement : inventoryCopy[locale].noResults}
            </Text>
          }
          renderItem={({ item }) => {
            const quantity = item[item.length - 3],
              rate = item[item.length - 2],
              amount = item[item.length - 1];
            return (
              <View style={styles.row}>
                <View style={[styles.line, rowDir(rtl)]}>
                  <Text style={[s.title, styles.product, dir]}>{item[0]}</Text>
                  <Text style={[styles.amount, textDir(!rtl)]}>{ltrIsolate(amount)}</Text>
                </View>
                {moving && <Text style={[s.hint, dir]}>{item[1] + " / " + item[2]}</Text>}
                {kind === "prices" ? (
                  <Text style={[s.hint, dir]}>
                    {[item[1], item[2]].filter(Boolean).join(" / ")}
                  </Text>
                ) : (
                  <Text style={[s.hint, dir]}>
                    {ltrIsolate((moving ? (kind === "in" ? "+" : "−") : "") + quantity) +
                      (rate === "—" ? "" : " × " + ltrIsolate(rate))}
                  </Text>
                )}
              </View>
            );
          }}
        />
        <View style={s.footer}>
          {failed === report && (
            <Text accessibilityRole="alert" style={[s.warn, dir]}>
              {c.failed}
            </Text>
          )}
          <View style={[s.pair, rowDir(rtl)]}>
            <View style={s.grow}>
              <Button
                variant="secondary"
                label={c.print}
                icon="print-outline"
                disabled={empty || !!busy}
                loading={busy === "print"}
                onPress={() => output("print")}
              />
            </View>
            <View style={s.grow}>
              <Button
                label={c.pdf}
                icon="share-outline"
                disabled={empty || !!busy}
                loading={busy === "pdf"}
                onPress={() => output("pdf")}
              />
            </View>
          </View>
        </View>
        {children}
      </SheetSurface>
    </ProtectedModal>
  );
}

const styles = StyleSheet.create({
  filters: { gap: space.md, paddingBottom: space.sm },
  line: {
    alignItems: "baseline",
    justifyContent: "space-between",
    flexWrap: "wrap",
    columnGap: space.sm,
  },
  total: { ...typography.heading, color: colors.textEmphasis, maxWidth: "100%" },
  row: {
    borderBottomWidth: 1,
    borderBottomColor: colors.borderSubtle,
    paddingVertical: space.md,
    gap: space.xs,
  },
  product: { flexBasis: 120, flexGrow: 1, flexShrink: 1, minWidth: 0 },
  amount: { ...typography.numRow, color: colors.textEmphasis, maxWidth: "100%" },
  empty: { paddingVertical: space.xxl, textAlign: "center" },
});
