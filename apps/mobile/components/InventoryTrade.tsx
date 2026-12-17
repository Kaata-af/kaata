import { Ionicons } from "@expo/vector-icons";
import { useEffect, useRef, useState } from "react";
import { Keyboard, Platform, Pressable, Text, View } from "react-native";
import { useCalendar } from "../lib/calendar";
import { cashCopy } from "../lib/cash-copy";
import { colors } from "../lib/colors";
import { getEnabledCurrencies } from "../lib/currency";
import { bidiIsolate, ltrIsolate, rowDir, textDir, useIsRTL } from "../lib/direction";
import { formatDate } from "../lib/format";
import { getLocale, t } from "../lib/i18n";
import { inventoryCopy } from "../lib/inventory-copy";
import type { Product } from "../lib/inventory-model";
import {
  prepareTrade,
  sameTradeProduct,
  type TradeDraft,
  type TradeKind,
} from "../lib/inventory-trade";
import { isMetal, receiptMethodCopy } from "../lib/receipt-method";
import { space } from "../lib/tokens";
import { transactionCopy } from "../lib/transaction-copy";
import type { TransactionInput } from "../lib/transaction-model";
import { formatTransactionAmount, transactionDay, transactionTime } from "../lib/transaction-view";
import { Button } from "./Button";
import { CalendarDayPicker } from "./CalendarDayPicker";
import { ConfirmDialog } from "./ConfirmDialog";
import { FormField, LTR_INPUT } from "./FormField";
import {
  inventoryStyles as s,
  priceInput,
  ProductLabel,
  units,
  type Inventory,
} from "./InventoryControls";
import { SheetKeyboardAvoidingView, SheetScrollView } from "./PageSheet";
import { ProtectedModal } from "./ProtectedModal";
import { ReceiptMethodPicker } from "./ReceiptMethodPicker";
import { ScreenHeader } from "./SettingsScreen";
import { useSheetMotionPreference } from "./SheetBackdrop";
import { SheetSurface } from "./SheetSurface";

const copy = {
  en: {
    purchase: "Save this purchase?",
    sale: "Save this sale?",
    changed: "The product or stock changed. Reopen the product to check the latest details.",
  },
  fa: {
    purchase: "این خرید ذخیره شود؟",
    sale: "این فروش ذخیره شود؟",
    changed: "جنس یا موجودی تغییر کرده است. برای بررسی جزئیات تازه، جنس را دوباره باز کنید.",
  },
  ps: {
    purchase: "دا پېرود خوندي شي؟",
    sale: "دا پلور خوندي شي؟",
    changed: "توکی یا زېرمه بدله شوې ده. د تازه معلوماتو د کتلو لپاره توکی بیا پرانیزئ.",
  },
};

type Props = { product: Product; inventory: Inventory; kind: TradeKind; close: () => void };
type Question =
  | { leave: true }
  | { leave: false; input: TransactionInput; before: number; draft: TradeDraft };

export function InventoryTrade({ product, inventory, kind, close }: Props) {
  const locale = getLocale();
  const c = copy[locale],
    stock = inventoryCopy[locale],
    tx = transactionCopy[locale],
    cash = cashCopy[locale];
  const rtl = useIsRTL(),
    dir = textDir(rtl),
    row = rowDir(rtl);
  const reduced = useSheetMotionPreference();
  const calendar = useCalendar();
  const [start] = useState(() => ({
    product: { ...product },
    vault: inventory.vaultId,
    kind,
    draft: {
      quantity: "1",
      price: priceInput(kind === "purchase" ? product.cost_minor : product.price_minor),
      date: transactionDay(Date.now()),
      method: "cash" as const,
      note: "",
    },
  }));
  const [draft, setDraft] = useState<TradeDraft>(start.draft);
  const [dateOpen, setDateOpen] = useState(false);
  const [question, setQuestion] = useState<Question | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef<Question | null>(null);
  const writing = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      pending.current = null;
    };
  }, []);

  const latest = useRef({ inventory, product, kind, draft });
  latest.current = { inventory, product, kind, draft };
  function blocked() {
    const current = latest.current;
    const book = current.inventory;
    if (
      !start.vault ||
      book.vaultId !== start.vault ||
      !book.isCurrent() ||
      !book.canCreate ||
      !book.canAccessTransactions
    )
      return tx.unavailable;
    if (current.kind !== start.kind || !sameTradeProduct(start.product, current.product))
      return c.changed;
    return "";
  }

  const unavailable = blocked();
  useEffect(() => {
    // Never change the projected balance underneath an open confirmation.
    // An invalidated confirmation must release Back as well.
    const open = pending.current;
    if (!open || (!unavailable && (open.leave || open.before === product.on_hand_milli))) return;
    pending.current = null;
    setQuestion(null);
    if (!unavailable) setError(c.changed);
  }, [unavailable, product.on_hand_milli, c.changed]);
  const result = prepareTrade(product, kind, draft);
  const update = (fields: Partial<TradeDraft>) => {
    if (!mounted.current || pending.current || writing.current) return;
    setDraft((current) => ({ ...current, ...fields }));
    setError("");
  };
  const ask = (next: Question) => {
    if (pending.current || writing.current || !mounted.current) return;
    Keyboard.dismiss();
    pending.current = next;
    setQuestion(next);
  };
  const dismiss = () => {
    if (pending.current || writing.current) return;
    if (draft === start.draft || unavailable) close();
    else ask({ leave: true });
  };
  const review = () => {
    if (busy || !mounted.current || blocked() || draft !== latest.current.draft) return;
    if (!result.input) {
      setError(result.error === "textLimit" ? tx.textLimit : stock[result.error]);
      return;
    }
    ask({ leave: false, input: result.input, before: product.on_hand_milli, draft });
  };

  const answer = async (confirmed: boolean) => {
    if (!question || pending.current !== question || !mounted.current || writing.current) return;
    pending.current = null;
    setQuestion(null);
    if (!confirmed) return;
    if (question.leave) return close();
    // The confirmation refers to a specific form, stock preview and Kaata.
    // Recheck after the asynchronous currency read as well as before it.
    const stale = () =>
      blocked() ||
      (latest.current.draft !== question.draft ||
      latest.current.product.on_hand_milli !== question.before
        ? c.changed
        : "");
    const problem = stale();
    if (problem || !start.vault) return setError(problem || tx.unavailable);
    writing.current = true;
    setBusy(true);
    setError("");
    try {
      const currencies = await getEnabledCurrencies(start.vault);
      if (!mounted.current) return;
      const changed = stale();
      if (changed) return setError(changed);
      if (!currencies.includes(question.input.currency))
        return setError(t("entry.currency.disabled"));
      await latest.current.inventory.book.save(question.input);
      if (mounted.current) close();
    } catch {
      if (mounted.current) setError(stock.saveFailed);
    } finally {
      writing.current = false;
      if (mounted.current) setBusy(false);
    }
  };

  const metal = isMetal(product.currency);
  const total = ltrIsolate(
    (result.total === null ? "—" : formatTransactionAmount(result.total)) + " " + product.currency,
  );
  const day = formatDate(transactionTime(draft.date));
  const after = result.after === null ? "—" : units(product, result.after);
  const negative = result.after !== null && result.after < 0;
  const title = kind === "sale" ? stock.sell : stock.buy;
  const line = result.input?.stock?.[0];
  const confirmation = [
    [product.name, product.sku].filter(Boolean).map(bidiIsolate).join(" · "),
    line
      ? units(product, line.qty_milli) +
        " × " +
        ltrIsolate(formatTransactionAmount(line.unit_minor)) +
        " = " +
        total
      : "",
    [bidiIsolate(day), !metal && receiptMethodCopy[locale][draft.method]]
      .filter(Boolean)
      .join("  ·  "),
    stock.after + "  " + after,
    negative && stock.negative,
  ]
    .filter(Boolean)
    .join("\n");

  return (
    <ProtectedModal
      sheet={
        busy || question
          ? "locked"
          : draft !== start.draft && !unavailable
            ? "guarded"
            : "dismissible"
      }
      visible
      animationType={reduced ? "none" : "slide"}
      onRequestClose={dismiss}
    >
      <SheetSurface fullScreen style={s.page}>
        <ScreenHeader title={title} isRTL={rtl} onBack={dismiss} backDisabled={busy} />
        <SheetKeyboardAvoidingView
          style={s.grow}
          behavior={Platform.OS === "ios" ? "padding" : "height"}
        >
          <SheetScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.form}>
            {!unavailable && (
              <>
                <View style={[s.surface, s.gap, row]}>
                  <ProductLabel product={product} online={inventory.onlineAccount} />
                </View>
                <View style={[s.pair, row]}>
                  <View style={s.grow}>
                    <FormField
                      required
                      label={stock.qty + " · " + product.unit}
                      value={draft.quantity}
                      keyboardType="decimal-pad"
                      style={LTR_INPUT}
                      editable={!busy}
                      placeholder="0"
                      onChangeText={(quantity) => update({ quantity })}
                    />
                  </View>
                  <View style={s.grow}>
                    <FormField
                      required
                      label={stock.price + " · " + ltrIsolate(product.currency)}
                      value={draft.price}
                      keyboardType="decimal-pad"
                      style={LTR_INPUT}
                      editable={!busy}
                      placeholder="0"
                      onChangeText={(price) => update({ price })}
                    />
                  </View>
                </View>
                <View style={[s.surface, s.gap]}>
                  <View style={[s.line, row]}>
                    <Text style={[s.body, dir, s.grow]}>{stock.total}</Text>
                    <Text style={[s.title, s.grow, textDir(!rtl)]}>{total}</Text>
                  </View>
                  <View style={[s.line, row]}>
                    <Text style={[s.hint, dir, s.grow]}>{stock.after}</Text>
                    <Text style={[negative ? s.warn : s.hint, s.grow, textDir(!rtl)]}>{after}</Text>
                  </View>
                  {negative && <Text style={[s.warn, dir]}>{stock.negative}</Text>}
                </View>
                {!metal && (
                  <ReceiptMethodPicker
                    transaction={{ label: cash.method, hint: cash.methodHint }}
                    value={draft.method}
                    disabled={busy}
                    onChange={(method) => method && update({ method })}
                  />
                )}
                <View style={{ marginVertical: space.md }}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ expanded: dateOpen }}
                    disabled={busy}
                    style={[s.search, row]}
                    onPress={() => {
                      Keyboard.dismiss();
                      setDateOpen(!dateOpen);
                    }}
                  >
                    <Ionicons name="calendar-outline" size={18} color={colors.textSubtle} />
                    <Text style={[s.body, dir, s.grow]}>{tx.date + "  " + bidiIsolate(day)}</Text>
                    <Ionicons
                      name={dateOpen ? "chevron-up" : "chevron-down"}
                      size={16}
                      color={colors.textSubtle}
                    />
                  </Pressable>
                  {dateOpen && (
                    <CalendarDayPicker
                      value={transactionTime(draft.date)}
                      calendar={calendar}
                      isRTL={rtl}
                      disabled={busy}
                      minimum={new Date(1900, 0, 1).getTime()}
                      onChange={(value) => {
                        update({ date: transactionDay(value) });
                        setDateOpen(false);
                      }}
                    />
                  )}
                </View>
                <FormField
                  label={t("entry.note.label")}
                  value={draft.note}
                  editable={!busy}
                  multiline
                  maxLength={1000}
                  onChangeText={(note) => update({ note })}
                />
              </>
            )}
          </SheetScrollView>
          <View style={s.footer}>
            {!!(unavailable || error) && (
              <Text style={[s.warn, dir]} accessibilityLiveRegion="polite">
                {unavailable || error}
              </Text>
            )}
            <Button
              size="hero"
              fullWidth
              label={t("entry.save")}
              loading={busy}
              disabled={busy || !!unavailable}
              onPress={review}
            />
          </View>
        </SheetKeyboardAvoidingView>
      </SheetSurface>
      <ConfirmDialog
        visible={!!question && !unavailable}
        title={question?.leave ? tx.draftTitle : c[kind]}
        description={question?.leave ? tx.draftBody : confirmation}
        destructive={!!question?.leave}
        confirmLabel={question?.leave ? t("credit.discard") : t("entry.save")}
        onCancel={() => void answer(false)}
        onConfirm={() => void answer(true)}
      />
    </ProtectedModal>
  );
}
