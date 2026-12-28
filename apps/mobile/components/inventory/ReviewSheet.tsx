// Changes of this phone that the server did not take, or that somebody changed
// elsewhere meanwhile: both versions, and what can be done about it.
import { Ionicons } from "@expo/vector-icons";
import { useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { colors } from "../../lib/colors";
import { sentenceValue } from "../../lib/bidi";
import { getCurrencyLabel } from "../../lib/currency";
import { editText } from "../../lib/edit-text";
import { formatDate } from "../../lib/format";
import { t } from "../../lib/i18n";
import { inventoryCopy } from "../../lib/inventory-copy";
import type { InventoryRecord, InventoryRow, Product } from "../../lib/inventory-model";
import { stockKey, suggestPriceMinor } from "../../lib/inventory-units";
import { reviewedProduct } from "../../lib/inventory-view";
import { countOf, moneyText, signedText } from "../../lib/stock-text";
import { radius, space } from "../../lib/tokens";
import { transactionCopy } from "../../lib/transaction-copy";
import { transactionTime } from "../../lib/transaction-view";
import { Button } from "../Button";
import { ConfirmDialog } from "../ConfirmDialog";
import type { Inventory } from "../InventoryControls";
import { SheetFlatList } from "../PageSheet";
import { ProtectedModal } from "../ProtectedModal";
import { ScreenHeader } from "../SettingsScreen";
import { useSheetMotionPreference } from "../SheetBackdrop";
import { SheetSurface } from "../SheetSurface";
import { NoticeText } from "./Notices";
import { p, useLocaleText } from "./parts";
import { ProductForm } from "./ProductForm";

export function ReviewSheet({
  inventory,
  rows,
  close,
}: {
  inventory: Inventory;
  rows: InventoryRow[];
  close: () => void;
}) {
  const { rtl, row, dir, locale } = useLocaleText();
  const copy = inventoryCopy[locale];
  const tx = transactionCopy[locale];
  const reduced = useSheetMotionPreference();
  const [discard, setDiscard] = useState<InventoryRow | null>(null);
  const [editing, setEditing] = useState<Product | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const resolve = async (change: InventoryRow, remove: boolean) => {
    if (saving.current) return;
    setDiscard(null);
    setBusy(true);
    saving.current = true;
    setFailed(false);
    try {
      if (remove) await inventory.discard(change);
      else await inventory.retry(change);
      if (rows.length === 1) close();
    } catch {
      setFailed(true);
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };
  /** Sending it again needs the right that saving it needed. */
  const canRetry = (change: InventoryRow) =>
    change.status === "blocked" &&
    ((change.kind === "private" || change.kind === "shared") && !change.revision
      ? inventory.canCreate
      : inventory.canManage);
  return (
    <ProtectedModal
      sheet={busy ? "locked" : "dismissible"}
      visible
      animationType={reduced ? "none" : "slide"}
      onRequestClose={() => {
        if (!saving.current) close();
      }}
      over={
        <>
          {editing && (
            <ProductForm
              original={editing}
              inventory={inventory}
              close={(saved) => {
                setEditing(null);
                // The refreshed list may already have dropped the saved row.
                if (saved && rows.every((item) => item.kind === "product" && item.id === editing.id)) {
                  close();
                }
              }}
            />
          )}
          <ConfirmDialog
            visible={!!discard}
            destructive
            title={tx.discardTitle}
            description={copy.discard}
            confirmLabel={t("credit.discard")}
            onCancel={() => setDiscard(null)}
            onConfirm={() => {
              if (discard) void resolve(discard, true);
            }}
          />
        </>
      }
    >
      <SheetSurface fullScreen style={p.page}>
        <ScreenHeader title={copy.review} isRTL={rtl} onBack={close} backDisabled={busy} />
        <SheetFlatList
          data={rows}
          keyExtractor={(change) => change.kind + change.id}
          contentContainerStyle={s.content}
          ListHeaderComponent={
            failed ? (
              <NoticeText attention>{copy.saveFailed}</NoticeText>
            ) : rows.length ? (
              <NoticeText>{copy.reviewHint}</NoticeText>
            ) : undefined
          }
          ListEmptyComponent={<Button label={t("common.back")} onPress={close} />}
          renderItem={({ item }) => {
            const product = reviewedProduct(item, inventory.products);
            return (
              <View style={s.change}>
                <View style={[s.state, row]}>
                  <Ionicons name="alert-circle-outline" size={20} color={colors.needsYouText} />
                  <Text accessibilityRole="header" style={[p.attention, p.grow, dir]}>
                    {item.status === "conflict" ? tx.conflict : tx.blocked}
                  </Text>
                </View>
                {item.server && (
                  <View style={s.version}>
                    <Text style={[p.hint, dir]}>{tx.server}</Text>
                    <Version of={item.server} inventory={inventory} />
                  </View>
                )}
                <View style={item.server && s.version}>
                  {item.server && <Text style={[p.hint, dir]}>{tx.onPhone}</Text>}
                  <Version of={item} inventory={inventory} />
                </View>
                {product && inventory.canManage && (
                  <Button label={copy.edit} onPress={() => setEditing(product)} disabled={busy} />
                )}
                {canRetry(item) && (
                  <Button
                    label={t("common.retry")}
                    variant="secondary"
                    onPress={() => resolve(item, false)}
                    disabled={busy}
                  />
                )}
                <Button
                  label={t("credit.discard")}
                  variant="secondary"
                  onPress={() => setDiscard(item)}
                  disabled={busy}
                />
              </View>
            );
          }}
        />
      </SheetSurface>
    </ProtectedModal>
  );
}

function Version({ of: change, inventory }: { of: InventoryRecord; inventory: Inventory }) {
  const { c, row, dir, locale } = useLocaleText();
  const copy = inventoryCopy[locale];
  if (change.kind === "product") {
    const price = (minor: number) =>
      minor ? moneyText(minor, getCurrencyLabel(change.currency)) : "—";
    const sizes = (change.sizes ?? []).filter((size) => !size.retired).reverse();
    const selling = sizes.length > 1
      ? sizes.map((size, index) => {
          const next = sizes[index + 1];
          const count = next ? " = " + countOf(locale, next.name, (size.factor / next.factor) * 1000) : "";
          const minor = suggestPriceMinor(change, size.id);
          return [size.name + count, minor ? price(minor) : c.noPrice];
        })
      : [[c.sellingPrice, price(change.price_minor)]];
    const facts = [
      // As it was typed: these two stay in the unit the product began with.
      [copy.opening, countOf(locale, change.unit, change.opening_milli)],
      [c.warnLow, countOf(locale, change.unit, change.low_milli)],
      ...selling,
      [c.purchaseCost, price(change.cost_minor)],
    ];
    const about = [change.sku, change.category, change.archived && editText("removedList")];
    return (
      <View>
        <Text style={[p.title, dir]}>{change.name}</Text>
        {about.some(Boolean) && (
          <Text style={[p.hint, dir]}>
            {about
              .filter((part) => !!part)
              .map((part) => sentenceValue(String(part)))
              .join(" · ")}
          </Text>
        )}
        {facts.map(([label, value]) => (
          <View key={label} style={[s.fact, row]}>
            <Text style={[p.hint, dir]}>{label}</Text>
            <Text style={p.body}>{value}</Text>
          </View>
        ))}
      </View>
    );
  }
  const correction = change.kind === "adjustment";
  const lines = correction ? [{ ...change, qty_milli: change.delta_milli }] : change.stock;
  const less = correction ? change.delta_milli < 0 : change.direction === "out";
  return (
    <View>
      <Text style={[p.title, dir]}>{copy[change.kind]}</Text>
      <Text style={[p.hint, dir]}>
        {[
          formatDate(transactionTime(change.date)),
          correction ? change.note : lines.length ? null : copy.untracked,
        ]
          .filter(Boolean)
          .join(" · ")}
      </Text>
      {lines.map((line) => {
        const known = inventory.products.find((product) => product.id === line.product_id);
        const unit = line.size ?? known?.unit ?? "";
        return (
          <View key={stockKey(line)} style={[s.fact, row]}>
            <Text style={[p.body, dir]}>{known?.name ?? copy.missing}</Text>
            <Text style={p.body}>
              {signedText(locale, !less, countOf(locale, unit, line.qty_milli))}
            </Text>
          </View>
        );
      })}
    </View>
  );
}

const s = StyleSheet.create({
  content: { padding: space.lg, gap: space.lg },
  change: {
    gap: space.md,
    padding: space.md,
    borderWidth: 1,
    borderColor: colors.borderDefault,
    borderRadius: radius.lg,
  },
  state: { alignItems: "center", gap: space.sm },
  version: { gap: 2, padding: space.md, borderRadius: radius.md, backgroundColor: colors.bgMuted },
  // A long label and a large amount go below each other instead of being cut.
  fact: { flexWrap: "wrap", justifyContent: "space-between", columnGap: space.md },
});
