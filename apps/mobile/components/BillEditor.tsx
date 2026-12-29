import { Ionicons } from "@expo/vector-icons";
import { useIsFocused, useRouter } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  AccessibilityInfo,
  AppState,
  Keyboard,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import {
  againDraft,
  billAgainFrom,
  billReasonText,
  billStands,
  cannotReplace,
  dropBillDraft,
  earlierBill,
  keepBillDraft,
  neverAccepted,
  recordedAgain,
  replaceBill,
  sendNewBill,
  type BillAgain,
  type NoReplacement,
} from "../lib/bill-again";
import {
  addBillProduct,
  availableBillProducts,
  BILL_ITEM_LIMIT,
  billNumber,
  billCustomers,
  billFailure,
  blankLine,
  calculateBill,
  changeBillCurrency,
  duplicateBillNumber,
  nextBillNumber,
  hasBillDebt,
  prepareBill,
  setBillRate,
  startBill,
  typeCost,
  withoutCosts,
  wrongDiscount,
  type BillCustomer,
  type BillDraft,
  type BillRow,
  type DraftLine,
} from "../lib/bill-book";
import { billBookCopy } from "../lib/bill-book-copy";
import { billRateCurrencies, pricedBillDraft, ratePrices, wrongRate } from "../lib/bill-rates";
import { nameInLine } from "../lib/bidi";
import { useCalendar } from "../lib/calendar";
import { colors } from "../lib/colors";
import {
  amountLabelWithCurrency,
  getCurrentCurrencyCode,
  hasCurrencyChoice,
} from "../lib/currency";
import { customerReference } from "../lib/customer-reference";
import { listAllPeopleForSearch } from "../lib/db";
import { bidiIsolate, ltrIsolate, rowDir, textDir, useIsRTL } from "../lib/direction";
import { editText } from "../lib/edit-text";
import { parseExchangeRate } from "../lib/exchange-rate";
import type { ExchangeRates } from "../lib/exchange-rates";
import { useRates } from "../lib/exchange-rates-store";
import { formatDate } from "../lib/format";
import { getLocale, t } from "../lib/i18n";
import { useInventory } from "../lib/inventory";
import { inventoryCopy, inventoryPreviewCopy } from "../lib/inventory-copy";
import { stockSource, type Product } from "../lib/inventory-model";
import { originalSize, stockKey } from "../lib/inventory-units";
import { parsePrice, projectedStock, sameStock, stockProblem } from "../lib/inventory-view";
import { changeSize } from "../lib/sale-bill";
import { balanceText, commaText } from "../lib/stock-text";
import { useLedgerRefresh } from "../lib/ledger-events";
import { fromMinorUnits } from "../lib/money";
import { usePro } from "../lib/pro";
import { goldCheckoutRoute } from "../lib/gold-checkout-intent";
import { proCopy } from "../lib/pro-copy";
import { ratesCopy } from "../lib/rates-copy";
import { saleBoard } from "../lib/rates-model";
import { isMetal } from "../lib/receipt-method";
import { readCurrencies, seenCurrencies } from "../lib/seen-before";
import { radius, space, TOUCH_MIN, typography } from "../lib/tokens";
import { transactionCopy } from "../lib/transaction-copy";
import { billSubtotal } from "../lib/transaction-model";
import {
  formatTransactionAmount as money,
  needsReview,
  transactionDay,
  transactionTime,
} from "../lib/transaction-view";
import type { useTransactions } from "../lib/transactions";
import { BillAttachments, useBillAttachments } from "./BillAttachments";
import { BillPicker } from "./BillPicker";
import { Button } from "./Button";
import { CalendarDayPicker } from "./CalendarDayPicker";
import { ConfirmDialog } from "./ConfirmDialog";
import { CurrencySelector } from "./CurrencySelector";
import { EntrySaveBar } from "./EntrySaveBar";
import { useFieldProblem } from "./useFieldProblem";
import { FormField, LTR_INPUT } from "./FormField";
import { Segments } from "./inventory/parts";
import { LoadingIndicator } from "./LoadingIndicator";
import { LoadingSkeleton } from "./LoadingSkeleton";
import { SheetKeyboardAvoidingView, SheetScrollView } from "./PageSheet";
import { ProtectedModal } from "./ProtectedModal";
import { RateField } from "./RateField";
import { RecordActions, recordBarButton } from "./RecordActions";
import { ScreenHeader } from "./SettingsScreen";
import { useSheetMotionPreference } from "./SheetBackdrop";
import { SheetSurface } from "./SheetSurface";

type Props = {
  vault: string;
  book: ReturnType<typeof useTransactions>;
  original?: BillRow;
  /** Record again: the form opens filled in. With `original`, its customer was the
   *  wrong one and the form goes on where it was left. */
  again?: BillAgain;
  /** The old bill of `again` is gone. What is typed stays kept under its name. */
  draftOf?: string;
  initialDate?: string;
  initialCurrency?: string;
  initialProduct?: Product;
  /** `replaced`: the old bill still counts and is waiting for its question. */
  close: (id?: string, saved?: { date: string; currency: string; replaced?: boolean }) => void;
};
type Opened = { choices: string[]; start: BillDraft };
const named = (draft: BillDraft) => !!draft.customer && !draft.customerId;
const nextLine = (items: readonly DraftLine[]) =>
  items.reduce((next, line) => Math.max(next, line.key + 1), 0);

export function BillEditor({
  vault,
  book,
  original,
  again,
  draftOf,
  initialDate,
  initialCurrency,
  initialProduct,
  close,
}: Props) {
  const rtl = useIsRTL(),
    row = rowDir(rtl),
    dir = textDir(rtl);
  const locale = getLocale();
  const router = useRouter();
  const focused = useIsFocused();
  const c = billBookCopy[locale],
    stock = inventoryCopy[locale],
    trans = transactionCopy[locale];
  const calendar = useCalendar();
  const reduced = useSheetMotionPreference();
  // The saved bill stays as it is, and this form writes a new one beside it.
  const [replacing, setReplacing] = useState(!!original && !!again);
  const [unlocking, setUnlocking] = useState(false);
  // The saved bill behind this form, and the version of it that the form was written
  // from. When somebody else changes that bill meanwhile, the form says so before
  // anything is saved, and goes on from the bill as it is now.
  const [source, setSource] = useState(original);
  const [base, setBase] = useState(again?.of ?? original?.mutation_id);
  const [comparing, setComparing] = useState(base !== original?.mutation_id);
  const now =
    source &&
    book.rows.find(
      (row): row is BillRow =>
        row.id === source.id && !!row.bill && !row.deleted && !needsReview(row),
    );
  const changed = comparing && now && now.mutation_id !== base ? now : undefined;
  const editing = replacing ? undefined : source;
  const [directory, setDirectory] = useState<{ revision: number; customers: BillCustomer[] }>();
  const customers = directory?.customers;
  const arriving = useRef<Promise<BillCustomer[] | undefined>>(Promise.resolve(undefined));
  const [failedCustomers, setFailedCustomers] = useState(false);
  const [revision, setRevision] = useState(0);
  const [picker, setPicker] = useState<"customer" | "product" | null>(null);
  const [upgrade, setUpgrade] = useState(false);
  const gold = usePro().active;
  const inventory = useInventory();
  const stockNeedsRole = inventory.roleCanUse === false;
  const stockReady =
    gold &&
    inventory.canUse &&
    inventory.ready &&
    !inventory.unavailable &&
    inventory.vaultId === vault;
  const locked = hasBillDebt(editing);
  const stockBaseline = editing ? stockSource(editing)?.stock : undefined;
  const legacy =
    editing && !editing.bill.customer_id && editing.bill.paid_minor < editing.amount_minor;
  const media = useBillAttachments(vault, original?.id);
  // Snapshot the suggestion when the sheet opens. A sync while typing must
  // never reset this draft. Check the latest list again before saving.
  const [suggested] = useState(() => nextBillNumber(book.rows));
  const begin = (codes: string[]): Opened | null => {
    const choices = codes.filter((code) => !isMetal(code));
    if (again) return { choices, start: again.draft };
    const current = [initialCurrency, initialProduct?.currency, getCurrentCurrencyCode()].find(
      (code) => code !== undefined && choices.includes(code),
    );
    const start = startBill(
      current ?? choices[0] ?? "",
      original,
      billBookCopy[getLocale()].amount,
      suggested,
    );
    if (!original && initialProduct) {
      start.items = addBillProduct(start, initialProduct, 0);
      if (!start.items[0]?.productId) return null;
    }
    if (
      !original &&
      typeof initialDate === "string" &&
      /^(19|[2-9]\d)\d{2}-\d\d-\d\d$/.test(initialDate) &&
      transactionDay(transactionTime(initialDate)) === initialDate
    )
      start.date = initialDate;
    return { choices, start };
  };
  // The kaata's currencies of the last visit, so the form stands there at once.
  const [first] = useState(() => {
    const codes = seenCurrencies(vault);
    return codes && begin(codes);
  });
  const [choices, setChoices] = useState(first?.choices);
  const [showName, setShowName] = useState(!!first && named(first.start));
  const [showDiscount, setShowDiscount] = useState(false);
  const [reviewCurrency, setReviewCurrency] = useState(false);
  const walkIn = useRef("");
  const lastPayment = useRef<string | null>(null);
  // What is filled in for somebody is not saved anywhere, so leaving asks first.
  const [initial, setInitial] = useState(again ? undefined : first?.start);
  const [draft, setDraft] = useState(first?.start);
  const latest = useRef(first?.start);
  // A sale of today starts with today's middle rate, for a kaata that switched
  // exchange rates on. The draft keeps only what somebody entered.
  const { rates } = useRates();
  const board = useRef<ExchangeRates | null>(null);
  // Only for somebody who may see what goods cost. For everybody else a buying price that
  // the form was filled in with is neither shown nor saved.
  const showsCosts = !!book.costs;
  const pricing = (typed: BillDraft) => {
    const from = showsCosts ? typed : withoutCosts(typed);
    const today = !editing && from.date === transactionDay(Date.now());
    board.current = saleBoard(board.current, today ? rates : null, billRateCurrencies(from));
    return pricedBillDraft(from, board.current);
  };
  const [showCalendar, setShowCalendar] = useState(false);
  const typingDate = useRef(false);
  // Inventory can already include this sale while the sheet is still closing.
  // Keep projecting from the products shown at Save until close or failure.
  const [savingProducts, setSavingProducts] = useState<readonly Product[] | null>(null);
  const saving = savingProducts !== null;
  const setSaving = (active: boolean) => setSavingProducts(active ? inventory.products : null);
  const busy = saving || media.busy;
  const [error, setError] = useState("");
  const fields = useFieldProblem(error, setError);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const writing = useRef(false);
  const mounted = useRef(true);
  const nextKey = useRef(first ? nextLine(first.start.items) : 0);
  const opened = useRef(!!first);

  useEffect(() => {
    mounted.current = true;
    let active = true;
    // Already open from the first frame: only the choice of currencies is checked.
    const keep = opened.current;
    opened.current = false;
    void readCurrencies(vault)
      .then((codes) => {
        if (!active) return;
        const next = begin(codes);
        if (!next) {
          setError(inventoryCopy[getLocale()].missing);
          return;
        }
        setChoices(next.choices);
        // Its currency was switched off since then, and nobody has typed yet.
        const off =
          !original &&
          !again &&
          latest.current === first?.start &&
          !next.choices.includes(first?.start.currency ?? "");
        if (keep && !off) return;
        walkIn.current = "";
        lastPayment.current = null;
        setShowName(named(next.start));
        setShowDiscount(false);
        setReviewCurrency(false);
        nextKey.current = nextLine(next.start.items);
        setInitial(again ? undefined : next.start);
        latest.current = next.start;
        setDraft(next.start);
      })
      .catch(() => {
        if (active && !keep) setError(trans.failed);
      });
    return () => {
      active = false;
      mounted.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vault, original, initialDate, initialCurrency, initialProduct, suggested]);

  // Record again is kept while it is filled in. A phone that ran empty opens it
  // again from the old bill, which still counts until the new one is saved.
  const photos = !!again?.photos || !!media.savedCount || (replacing && !!media.drafts.length);
  const keptAs = replacing ? source?.id : draftOf;
  const keeping = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (!keptAs || !draft) return;
    const write = () => {
      keeping.current = null;
      keepBillDraft(vault, keptAs, { draft, photos, ...(base && { of: base }) });
    };
    keeping.current = write;
    const timer = setTimeout(() => keeping.current === write && write(), 400);
    return () => clearTimeout(timer);
  }, [keptAs, base, draft, photos, vault]);
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") keeping.current?.();
    });
    return () => {
      subscription.remove();
      keeping.current?.();
    };
  }, []);
  const forget = () => {
    keeping.current = null;
    if (keptAs) dropBillDraft(vault, keptAs);
  };

  // Check every currency for an open shared account. A typed walk-in name
  // never triggers a directory lookup or silently becomes a customer ID.
  const needCustomers = picker === "customer" || !!draft?.customerId;
  useLedgerRefresh(vault, () => {
    if (needCustomers) setRevision((n) => n + 1);
  });
  useEffect(() => {
    if (!needCustomers) {
      setDirectory(undefined);
      return;
    }
    let active = true;
    setFailedCustomers(false);
    arriving.current = listAllPeopleForSearch(vault, undefined, { allCurrencies: true })
      .then((people) => {
        const customers = billCustomers(people);
        if (active) setDirectory({ revision, customers });
        return customers;
      })
      .catch(() => {
        if (active) {
          setDirectory(undefined);
          setFailedCustomers(true);
        }
        return undefined;
      });
    return () => {
      active = false;
    };
  }, [vault, needCustomers, revision]);

  const chooseAccount = () => {
    if (writing.current || locked) return;
    Keyboard.dismiss();
    setPicker("customer");
  };

  const update = (patch: Partial<BillDraft>) => {
    if (latest.current && !writing.current) {
      latest.current = { ...latest.current, ...patch };
      setDraft(latest.current);
      setError("");
      // Nothing moves while somebody types. The next Save looks again.
      if (!changed) setComparing(false);
    }
  };
  const lineChange = (key: number, patch: Partial<DraftLine>) => {
    if (latest.current)
      update({
        items: latest.current.items.map((line) =>
          line.key === key ? { ...line, ...patch } : line,
        ),
      });
  };
  const selectCurrency = (currency: string) => {
    const current = latest.current;
    if (
      original ||
      !current ||
      !choices?.includes(currency) ||
      current.currency === currency ||
      writing.current
    )
      return;
    setReviewCurrency(
      current.items.some((line) => !!line.price) ||
        (!current.percent && !!current.discount) ||
        !!current.paid,
    );
    lastPayment.current = null;
    update(changeBillCurrency(current, currency));
  };
  const dirty =
    useMemo(() => JSON.stringify(initial) !== JSON.stringify(draft), [initial, draft]) ||
    !!media.drafts.length;
  const unchanged = !!editing && !dirty;
  const leave = () => {
    if (writing.current || media.busy) return;
    Keyboard.dismiss();
    // It can't be saved as it stands. What was typed waits on the old bill.
    if (replacing && ((now && now.mutation_id !== base) || blocking)) {
      keeping.current?.();
      return close();
    }
    if (!media.drafts.length && JSON.stringify(initial) === JSON.stringify(latest.current)) close();
    else setConfirmLeave(true);
  };
  // The bill that this one was recorded for still counts, so it has to go first.
  const [before, setBefore] = useState<string>();
  const blocking =
    source &&
    (earlierBill(book.billNotes ?? [], book.rows, source.id) ??
      book.rows.find(
        (row): row is BillRow => row.id === before && !!row.bill && billStands(row),
      ));
  const blockingNumber = blocking && billNumber(blocking.id, blocking.bill);
  const openEarlier = () => {
    if (!blocking || !source || writing.current || !focused) return;
    Keyboard.dismiss();
    keeping.current?.();
    router.push({ pathname: "/bill-book", params: { id: blocking.id, from: source.id } });
  };
  const explain = ({ reason, sourceId }: NoReplacement) => {
    if (sourceId && book.rows.some((row) => row.id === sourceId && row.bill && billStands(row)))
      setBefore(sourceId);
    else setError(billReasonText(reason));
  };
  /** The bill was changed on another phone: from here with one of the two. */
  function goOn(from: "current" | "typed") {
    if (!now || !latest.current || writing.current) return;
    Keyboard.dismiss();
    const fresh = startBill(now.currency, now, c.amount);
    if (from === "current") {
      latest.current = replacing
        ? billAgainFrom(now, { draft: latest.current, photos }).draft
        : fresh;
      nextKey.current = nextLine(latest.current.items);
      walkIn.current = "";
      lastPayment.current = null;
      setShowName(named(latest.current));
      if (!replacing) setInitial(latest.current);
    } else if (!replacing && hasBillDebt(now)) {
      // With open money these two are fixed.
      const { number, customer, customerId } = fresh;
      latest.current = { ...latest.current, number, customer, customerId };
    }
    setDraft(latest.current);
    setSource(now);
    setBase(now.mutation_id);
    setError("");
  }
  // The same form, unlocked: everything stays as it stands there.
  async function recordAgain() {
    if (!source || !latest.current || writing.current || media.busy || !focused) return;
    Keyboard.dismiss();
    writing.current = true;
    setUnlocking(true);
    setError("");
    const refused = await cannotReplace(vault, source.id).catch(() => ({
      reason: "unavailable" as const,
    }));
    writing.current = false;
    if (!mounted.current) return;
    setUnlocking(false);
    if (refused) return explain(refused);
    latest.current = againDraft(latest.current, source, suggested);
    setDraft(latest.current);
    setInitial(undefined);
    setReplacing(true);
    setComparing(true);
    AccessibilityInfo.announceForAccessibility(editText("recordAgain"));
  }
  async function save() {
    if (!latest.current || writing.current || media.busy || !mounted.current || !focused) return;
    Keyboard.dismiss();
    if (typingDate.current) return setError(t("person.date.typeFinish"));
    if (now && now.mutation_id !== base) return setComparing(true);

    const priced = pricing(latest.current);
    if (wrongRate(priced)) {
      fields.mark("rate", ratesCopy[getLocale()].badRate);
      return;
    }
    let people = customers;
    if (latest.current.customerId && !people) {
      // The list of customers is still being read.
      writing.current = true;
      setSaving(true);
      people = await arriving.current;
      writing.current = false;
      if (!mounted.current || !latest.current) return;
      setSaving(false);
    }
    const prepared = prepareBill(priced, editing, people);
    if ("error" in prepared) {
      const message = (prepared.line ? c.item + " " + prepared.line + " · " : "") + c[prepared.error];
      const { items, invalidCost } = calculateBill(priced);
      if (invalidCost !== undefined) {
        const cost = priced.items[invalidCost].cost ?? "";
        fields.mark(
          "cost" + invalidCost,
          parsePrice(cost) ? c.costRange : commaText(getLocale(), cost) ?? stock.invalidPrice,
        );
      } else if (prepared.line) {
        const item = items[prepared.line - 1];
        const part = !item.name || Array.from(item.name).length > 100 ? "name"
          : !item.qty_milli ? "quantity" : "price";
        const grouped = part === "quantity" &&
          commaText(getLocale(), priced.items[prepared.line - 1].quantity);
        fields.mark(part + (prepared.line - 1), grouped || message);
      } else {
        const targets: Record<string, string> = {
          invalidNumber: "number", invalidCustomer: "name", invalidTotal: "price0",
          invalidDiscount: "discount", invalidPaid: "paid", choosePrivate: "customer",
          customerUnavailable: "customer", sharedHint: "customer",
        };
        const key = targets[prepared.error];
        if (key) fields.mark(key, message);
        else setError(message);
      }
      return;
    }
    if (
      (!editing || initial?.number !== latest.current.number) &&
      duplicateBillNumber(book.rows, latest.current.number, editing?.id)
    ) {
      fields.mark("number", c.duplicateNumber);
      return;
    }
    if (!book.canAccessTransactions || !(editing ? book.canEdit : book.canCreate)) return;
    const { bill } = prepared.input;
    if (replacing && bill?.customer_id === source?.bill.customer_id)
      return setError(c.otherCustomer);
    if (replacing && !bill?.customer_id && prepared.input.payment_method !== "cash")
      return setError(c.againCash);
    const lines = prepared.input.stock ?? [];
    if (!sameStock(editing?.stock ?? [], lines)) {
      if (!stockReady) {
        setError(!gold ? proCopy().stockRequired : inventory.ready ? stock.readOnly : stock.failed);
        return;
      }
      for (const line of lines) {
        const product = inventory.products.find((p) => p.id === line.product_id);
        const previous = editing?.stock?.find((p) => stockKey(p) === stockKey(line));
        if (
          !product ||
          ((product.archived || stockProblem(product)) && previous?.qty_milli !== line.qty_milli)
        ) {
          setError(stock.missing);
          return;
        }
      }
    }
    writing.current = true;
    setSaving(true);
    setError("");
    try {
      if (replacing && source) {
        // Written for this old bill before and not accepted. It never counted, and
        // what it says stands in this form, which is kept.
        const refused = neverAccepted(book.billNotes ?? [], book.rows, source.id);
        if (refused) {
          keeping.current?.();
          await book.discard(refused);
        }
        const result = await replaceBill(vault, source, {
          ...prepared.input,
          category: source.category,
        });
        if (!result.ok) {
          if (result.reason === "changed") await book.reload().catch(() => {});
          writing.current = false;
          if (mounted.current) {
            setSaving(false);
            setComparing(true);
            explain(result);
          }
          return;
        }
        // What was typed stays until the server has the new bill, too.
        keeping.current?.();
        await sendNewBill(vault);
        await book.reload().catch(() => {});
        const { date, currency } = prepared.input;
        if (mounted.current) close(result.id, { date, currency, replaced: true });
        return;
      }
      if (!original) {
        const enabled = (await readCurrencies(vault)).filter((code) => !isMetal(code));
        if (!mounted.current) return;
        if (!enabled.includes(prepared.input.currency)) {
          setChoices(enabled);
          setError(t("entry.currency.disabled"));
          setSaving(false);
          writing.current = false;
          return;
        }
      }
      const id = await book.save(prepared.input, source, media.drafts);
      if (draftOf) forget();
      if (mounted.current)
        close(id, { date: prepared.input.date, currency: prepared.input.currency });
    } catch (reason) {
      const failure = billFailure(reason);
      // Perhaps the bill was changed on another phone in this moment.
      if (source && !failure) await book.reload().catch(() => {});
      writing.current = false;
      if (mounted.current) {
        setSaving(false);
        setComparing(true);
        setError(failure ? c[failure] : trans.saveFailed);
      }
    }
  }
  const priced = draft && pricing(draft);
  const values = priced && calculateBill(priced);
  const selected = draft?.customerId
    ? customers?.find((p) => p.id === draft.customerId)
    : undefined;
  const reference = selected && customerReference(selected);
  const customerLabel =
    draft?.customer && reference
      ? `${bidiIsolate(draft.customer)} · ${reference}`
      : draft?.customer;
  const hasStock = draft?.items.some((line) => !!line.productId);
  const quick = draft?.items.length === 1 && draft.items[0].amountOnly;
  const showCurrency =
    !!draft && !!choices && !original && hasCurrencyChoice(draft.currency, choices);
  const moneyLabel = (label: string) =>
    draft && (!quick || !showCurrency) ? amountLabelWithCurrency(label, draft.currency) : label;
  const owing = (values?.due ?? 0) > 0;
  // The customer of a saved bill is there before the list of customers is read.
  const arrivingSoon = !!draft?.customerId && !customers && !failedCustomers;
  const sameCustomer = replacing && draft?.customerId === source?.bill.customer_id;
  const needsAccount =
    sameCustomer ||
    (!arrivingSoon &&
      ((!!draft?.customerId && !selected) || (owing && (!selected || selected.shared))));
  const mayReplace = locked && !!editing && book.canCreate && book.canDelete;
  const canUnlock = mayReplace && !recordedAgain(book.billNotes ?? [], editing.id);
  const payment =
    draft?.payment ??
    (!editing ? "cash" : !editing.bill.paid_minor ? "unpaid" : editing.payment_method);
  const foreignCurrencies = priced ? billRateCurrencies(priced) : [];
  const currencySelector =
    showCurrency && draft ? (
      <CurrencySelector
        compact
        label={c.billCurrency}
        value={draft.currency}
        allowedCurrencies={choices}
        disabled={busy}
        onOpen={Keyboard.dismiss}
        onChange={selectCurrency}
      />
    ) : null;
  const chooseAccountToSave = needsAccount && !locked;
  const saveAction = {
    label: chooseAccountToSave
      ? c.chooseAccount
      : editing
        ? t("entry.saveChanges")
        : c.save,
    loading: saving,
    disabled: media.busy || unlocking || (unchanged && !chooseAccountToSave),
    onPress: chooseAccountToSave ? chooseAccount : save,
  };
  return (
    <ProtectedModal
      sheet={busy || confirmLeave || upgrade ? "locked" : dirty ? "guarded" : "dismissible"}
      visible={focused}
      animationType={reduced ? "none" : "slide"}
      onRequestClose={leave}
    >
      <SheetSurface fullScreen style={s.page}>
        <ScreenHeader
          title={
            replacing || again
              ? editText("recordAgain")
              : editing
                ? c.edit
                : c.create
          }
          isRTL={rtl}
          onBack={leave}
          backDisabled={busy}
        />
        {!draft || !priced || !choices || !values ? (
          error ? (
            <Text style={[s.message, dir]}>{error}</Text>
          ) : (
            <LoadingSkeleton variant="list" style={s.flex} />
          )
        ) : !draft.currency ? (
          <Text style={[s.message, dir]}>{c.invalidCurrency}</Text>
        ) : (
          <SheetKeyboardAvoidingView
            style={s.flex}
            behavior={Platform.OS === "ios" ? "padding" : "height"}
            saveAction={
              chooseAccountToSave || changed || (replacing && blocking) ? undefined : saveAction
            }
          >
            <SheetScrollView
              ref={fields.scroll}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              contentContainerStyle={s.body}
            >
              <View style={[s.row, row, s.meta]}>
                <View style={s.flex}>
                  <FormField
                    label={c.number}
                    {...fields.field("number")}
                    value={draft.number}
                    maxLength={32}
                    selectTextOnFocus
                    autoCapitalize="characters"
                    autoCorrect={false}
                    editable={!busy && !locked}
                    style={[LTR_INPUT, s.number]}
                    onChangeText={(number) => update({ number })}
                  />
                </View>
                <View style={s.price}>
                  <Text style={[s.caption, dir]}>{trans.date}</Text>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={trans.date}
                    accessibilityValue={{ text: formatDate(transactionTime(draft.date)) }}
                    accessibilityState={{ expanded: showCalendar }}
                    disabled={busy}
                    style={[s.row, row, s.date]}
                    onPress={() => {
                      Keyboard.dismiss();
                      setShowCalendar(!showCalendar);
                    }}
                  >
                    <Ionicons name="calendar-outline" size={18} color={colors.textSubtle} />
                    <Text style={[s.label, dir]}>{formatDate(transactionTime(draft.date))}</Text>
                  </Pressable>
                </View>
              </View>
              {showCalendar && (
                <CalendarDayPicker
                  value={transactionTime(draft.date)}
                  calendar={calendar}
                  isRTL={rtl}
                  minimum={new Date(1900, 0, 1).getTime()}
                  disabled={busy}
                  onChange={(value) => {
                    update({ date: transactionDay(value) });
                    setShowCalendar(false);
                  }}
                  onTyping={(typing) => {
                    typingDate.current = typing;
                    if (!typing) setError("");
                  }}
                />
              )}
              <View ref={fields.anchor("customer")} style={[s.customer, s.row, row,
                !!fields.field("customer").error && { borderWidth: 1, borderColor: colors.danger }]}>
                <Pressable
                  style={[s.flex, s.person, row]}
                  accessibilityRole={locked ? undefined : "button"}
                  accessibilityLabel={locked ? undefined : c.chooseAccount}
                  accessibilityValue={customerLabel ? { text: customerLabel } : undefined}
                  disabled={busy || locked}
                  onPress={chooseAccount}
                >
                  {picker === "customer" && !customers && !failedCustomers ? (
                    <LoadingIndicator size={19} decorative />
                  ) : (
                    <Ionicons
                      name={draft.customerId ? "person-outline" : "person-add-outline"}
                      size={19}
                      color={colors.textDefault}
                    />
                  )}
                  <View style={s.flex}>
                    <Text style={[s.title, dir]}>
                      {draft.customerId ? bidiIsolate(draft.customer) : c.addCustomer}
                    </Text>
                    {(selected || arrivingSoon) && (
                      <Text style={[s.hint, dir]}>
                        {selected ? reference : " "}
                        {selected?.shared ? " · " + c.shared : ""}
                      </Text>
                    )}
                    {draft.customerId && !selected && (customers || failedCustomers) && (
                      <Text style={[s.hint, dir]}>{c.customerUnavailable}</Text>
                    )}
                  </View>
                </Pressable>
                {locked ? (
                  <View style={s.remove}>
                    <Ionicons name="lock-closed-outline" size={18} color={colors.textSubtle} />
                  </View>
                ) : draft.customerId ? (
                  <Pressable
                    style={s.remove}
                    accessibilityRole="button"
                    accessibilityLabel={c.unlink}
                    disabled={busy}
                    onPress={() => update({ customer: walkIn.current, customerId: undefined })}
                  >
                    <Ionicons name="close-outline" size={24} color={colors.textDefault} />
                  </Pressable>
                ) : (
                  <Pressable
                    style={[s.walkIn, row]}
                    accessibilityRole="button"
                    accessibilityLabel={c.walkIn}
                    disabled={busy}
                    accessibilityState={{ expanded: showName }}
                    onPress={() => setShowName(!showName)}
                  >
                    <Text style={[s.hint, dir]}>{c.walkIn}</Text>
                    <Ionicons name="pencil-outline" size={15} color={colors.textSubtle} />
                  </Pressable>
                )}
              </View>
              {locked && (
                <View style={s.lock}>
                  <Text accessibilityLiveRegion="polite" style={[s.hint, dir]}>
                    {editText("billCustomer")}
                    {mayReplace && blocking
                      ? " " + billReasonText("replacement_source_alive", blockingNumber)
                      : editing && recordedAgain(book.billNotes ?? [], editing.id)
                        ? " " + c.againOnce
                        : ""}
                  </Text>
                  {mayReplace && blockingNumber ? (
                    <RecordActions
                      place="inside"
                      testID="bill-again"
                      start={recordBarButton(
                        { action: "openBill", values: { number: { text: blockingNumber } } },
                        openEarlier,
                        { disabled: busy || unlocking },
                      )}
                    />
                  ) : canUnlock ? (
                    <RecordActions
                      place="inside"
                      testID="bill-again"
                      start={recordBarButton({ action: "recordAgain" }, () => void recordAgain(), {
                        busy: unlocking,
                        disabled: busy,
                      })}
                    />
                  ) : null}
                </View>
              )}
              {!draft.customerId && showName && (
                <View style={s.tight}>
                  <FormField
                    accessibilityLabel={c.customerHint}
                    placeholder={c.customerHint}
                    {...fields.field("name")}
                    value={draft.customer}
                    editable={!busy}
                    maxLength={200}
                    onChangeText={(customer) => update({ customer })}
                  />
                </View>
              )}
              {needCustomers && !customers && failedCustomers && (
                <Button
                  variant="secondary"
                  label={t("common.retry")}
                  onPress={() => setRevision((n) => n + 1)}
                />
              )}
              {legacy && <Text style={[s.hint, dir]}>{c.legacy}</Text>}
              {editing?.posting?.deferred && <Text style={[s.hint, dir]}>{c.deferred}</Text>}
              {gold && !stockReady && inventory.failed && (
                <Button
                  variant="secondary"
                  label={stock.failed + " " + t("common.retry")}
                  onPress={inventory.refresh}
                  loading={inventory.refreshing}
                />
              )}
              {hasStock && (
                <Text style={[s.hint, dir]}>
                  {!gold
                    ? proCopy().stockRequired
                    : inventory.ready && !inventory.canUse
                      ? stock.readOnly
                      : stockBaseline?.length
                        ? c.stockCorrection
                        : c.stockHint}
                </Text>
              )}
              {!quick && currencySelector && (
                <View style={[s.row, row]}>
                  <Text style={[s.label, s.flex, dir]}>{c.billCurrency}</Text>
                  {currencySelector}
                </View>
              )}
              {reviewCurrency && (
                <Text style={[s.hint, dir]} accessibilityLiveRegion="polite">
                  {c.reviewCurrencyAmounts}
                </Text>
              )}
              {foreignCurrencies.length > 0 && (
                <View ref={fields.anchor("rate")} style={s.card}>
                  <Text style={[s.hint, dir]}>
                    {foreignCurrencies.some((source) => ratePrices(priced, source))
                      ? stock.exchangeRateHint
                      : stock.rateCost}
                  </Text>
                  {foreignCurrencies.map((source) => (
                    <RateField
                      key={source}
                      currency={draft.currency}
                      code={source}
                      rate={priced.rates?.[source]}
                      defaulted={priced.rates?.[source] !== draft.rates?.[source]}
                      disabled={busy}
                      onChange={(rate) => {
                        if (latest.current) update(setBillRate(latest.current, source, rate));
                      }}
                    />
                  ))}
                </View>
              )}
              {priced.items.map((item, index) => {
                if (quick) return null;
                const amount = billSubtotal([values.items[index]]);
                const product =
                  stockReady && item.productId
                    ? (savingProducts ?? inventory.products).find((p) => p.id === item.productId)
                    : undefined;
                const frozen =
                  !!item.productId && (!product || product.archived || stockProblem(product));
                const foreignCatalog =
                  item.catalog?.currency !== draft.currency ? item.catalog : undefined;
                const quote = foreignCatalog?.minor
                  ? priced.rates?.[foreignCatalog.currency]
                  : undefined;
                const line = values.items[index];
                const after =
                  product && line.qty_milli
                    ? projectedStock(
                        product,
                        { lines: stockBaseline ?? [], direction: "out" },
                        values.items.flatMap((sold) =>
                          sold.product_id && sold.qty_milli
                            ? [{ ...sold, product_id: sold.product_id }]
                            : [],
                        ),
                        "out",
                      )
                    : null;
                // Largest first. A size with a line of its own is taken.
                // A line from before the sizes counts in the original one.
                const original = product && originalSize(product);
                const sizes = (product?.sizes ?? [])
                  .filter(
                    (size) =>
                      size.id === (item.productId && (item.size_id ?? original)) ||
                      (!size.retired &&
                        !draft.items.some(
                          (line) =>
                            line.productId === product?.id &&
                            (line.size_id ?? original) === size.id,
                        )),
                  )
                  .reverse();
                const removable =
                  !item.productId ||
                  stockReady ||
                  !editing?.stock?.some((p) => p.product_id === item.productId);
                return (
                  <View key={item.key} style={s.card}>
                    <View style={[s.itemHeader, s.row, row]}>
                      <Text style={[s.title, s.flex, dir]}>
                        {item.productId ? bidiIsolate(item.name) : c.item + " " + (index + 1)}
                      </Text>
                      <Text style={s.amount}>
                        {Number.isFinite(amount) ? ltrIsolate(money(amount)) : "—"}
                      </Text>
                      {removable && (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={c.remove + " " + (index + 1)}
                          disabled={busy}
                          style={s.remove}
                          onPress={() =>
                            update({
                              items:
                                draft.items.length === 1
                                  ? [blankLine(nextKey.current++, c.amount)]
                                  : draft.items.filter((line) => line.key !== item.key),
                            })
                          }
                        >
                          <Ionicons name="close-outline" size={24} color={colors.textDefault} />
                        </Pressable>
                      )}
                    </View>
                    {item.productId ? (
                      <View style={s.itemHeader}>
                        <Text style={[s.hint, dir]}>
                          {[
                            stock.stockOut,
                            product?.sku && nameInLine(product.sku, rtl),
                            product && after != null
                              ? stock.after + " " + balanceText(getLocale(), product, after)
                              : "",
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </Text>
                        {after !== null && after < 0 && (
                          <Text style={[s.hint, dir]}>{stock.negative}</Text>
                        )}
                        {frozen && stockReady && <Text style={[s.hint, dir]}>{stock.missing}</Text>}
                        {foreignCatalog && (
                          <Text style={[s.hint, dir]}>
                            {stock.catalogPrice}{" "}
                            {ltrIsolate(
                              (foreignCatalog.minor ? money(foreignCatalog.minor) : "—") +
                                " " +
                                foreignCatalog.currency,
                            )}
                          </Text>
                        )}
                      </View>
                    ) : (
                      <FormField
                        accessibilityLabel={c.item + " " + (index + 1)}
                        placeholder={c.item}
                        editable={!busy}
                        maxLength={200}
                        {...fields.field("name" + index)}
                        value={item.name}
                        onChangeText={(name) => lineChange(item.key, { name })}
                      />
                    )}
                    {product && !frozen && item.size_id && sizes.length > 1 && (
                      <Segments
                        testID="bill-line-size"
                        options={sizes}
                        value={item.size_id}
                        disabled={busy}
                        onChange={(sizeId) => {
                          if (latest.current)
                            update(changeSize(latest.current, item.key, product, sizeId).sale);
                        }}
                      />
                    )}
                    <View style={[s.row, row]}>
                      <View style={s.flex}>
                        <FormField
                          label={c.quantity + (item.size ? " · " + bidiIsolate(item.size) : "")}
                          style={LTR_INPUT}
                          keyboardType="decimal-pad"
                          calculatorPrecision={item.size_id ? 0 : 3}
                          editable={!busy && !frozen}
                          {...fields.field("quantity" + index)}
                          value={item.quantity}
                          maxLength={16}
                          selectTextOnFocus
                          onChangeText={(quantity) => lineChange(item.key, { quantity })}
                        />
                      </View>
                      <View style={s.price}>
                        <FormField
                          label={amountLabelWithCurrency(c.price, draft.currency)}
                          style={LTR_INPUT}
                          keyboardType="decimal-pad"
                          calculatorAccessory={currencySelector}
                          editable={!busy && !frozen}
                          ref={fields.anchor("price" + index)}
                          value={item.price}
                          maxLength={24}
                          placeholder="0"
                          error={
                            fields.field("price" + index).error ??
                            (quote && parseExchangeRate(quote) && !item.price && !item.priceOverride
                              ? stock.rateOutOfRange
                              : null)
                          }
                          onChangeText={(price) =>
                            lineChange(item.key, {
                              price,
                              ...(item.catalog ? { priceOverride: !!price.trim() } : {}),
                            })
                          }
                        />
                      </View>
                    </View>
                    {showsCosts && !item.productId && (
                      <FormField
                        label={amountLabelWithCurrency(
                          stock.costPrice,
                          item.costCurrency ?? draft.currency,
                        )}
                        hint={
                          item.costCurrency && item.costCurrency !== draft.currency && line.unit_cost_minor
                            ? ltrIsolate("≈ " + money(line.unit_cost_minor) + " " + draft.currency) + " · " + c.costHint
                            : c.costHint
                        }
                        style={LTR_INPUT}
                        keyboardType="decimal-pad"
                        editable={!busy}
                        {...fields.field("cost" + index)}
                        value={item.cost ?? ""}
                        maxLength={24}
                        placeholder="0"
                        onChangeText={(cost) => lineChange(item.key, typeCost(item, cost))}
                      />
                    )}
                  </View>
                );
              })}
              {draft.items.length < BILL_ITEM_LIMIT && (
                <View style={[s.actions, row]}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={
                      stockNeedsRole ? stock.readOnly : c.addStock + " · " + proCopy().title
                    }
                    disabled={busy || stockNeedsRole || (gold && !stockReady)}
                    style={[
                      s.addStock,
                      row,
                      (stockNeedsRole || (gold && !stockReady)) && s.waiting,
                    ]}
                    onPress={() => {
                      Keyboard.dismiss();
                      if (stockReady) setPicker("product");
                      else if (!gold) setUpgrade(true);
                    }}
                  >
                    <Ionicons name="cube-outline" size={18} color={colors.gold} />
                    <Text style={[s.title, s.goldAction, dir]}>{c.addItem}</Text>
                    {!stockNeedsRole && <Text style={[s.gold, dir]}>{c.gold}</Text>}
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={c.manual}
                    disabled={busy}
                    style={[s.manual, row]}
                    onPress={() => {
                      const current = latest.current?.items;
                      if (!current) return;
                      const item = blankLine(nextKey.current++);
                      // Expand an amount to a named line without losing its price.
                      update({
                        items: current[0]?.amountOnly
                          ? [{ ...item, price: current[0].price }]
                          : [...current, item],
                      });
                    }}
                  >
                    <Ionicons name="add" size={18} color={colors.textDefault} />
                    <Text style={[s.label, dir]}>{c.manual}</Text>
                  </Pressable>
                </View>
              )}
              {quick ? (
                <View style={s.tight}>
                  <FormField
                    label={moneyLabel(c.amount)}
                    placeholder="0"
                    keyboardType="decimal-pad"
                    style={[LTR_INPUT, s.invoice]}
                    maxLength={24}
                    editable={!busy}
                    {...fields.field("price0")}
                    value={draft.items[0].price}
                    onChangeText={(price) => lineChange(draft.items[0].key, { price })}
                    trailing={currencySelector}
                    calculatorAccessory={currencySelector}
                  />
                </View>
              ) : (
                <View>
                  <Text style={[s.hint, dir]}>{moneyLabel(c.subtotal)}</Text>
                  <Text style={[s.amount, dir]}>
                    {Number.isFinite(values.subtotal) ? money(values.subtotal) : "—"}
                  </Text>
                </View>
              )}
              <Pressable
                style={[s.row, row, s.disclosure]}
                accessibilityRole="button"
                accessibilityLabel={c.discount}
                accessibilityState={{ expanded: showDiscount }}
                disabled={busy}
                onPress={() => {
                  Keyboard.dismiss();
                  setShowDiscount(!showDiscount);
                }}
              >
                <Ionicons name="pricetag-outline" size={18} color={colors.textSubtle} />
                <Text style={[s.label, s.flex, dir]}>{c.discount}</Text>
                <Text style={[s.label, dir]}>
                  {draft.percent && draft.discount ? ltrIsolate(draft.discount + "%") + " · " : ""}
                  {values.discount == null
                    ? "—"
                    : ltrIsolate(money(values.discount) + " " + draft.currency)}
                </Text>
                <Ionicons
                  name={showDiscount ? "chevron-up" : "chevron-down"}
                  size={17}
                  color={colors.textSubtle}
                />
              </Pressable>
              {showDiscount && (
                <>
                  <View style={[s.row, row]}>
                    <View style={[s.flex, s.tight]}>
                      <FormField
                        accessibilityLabel={draft.percent ? c.percentage : c.fixed}
                        placeholder="0"
                        keyboardType="decimal-pad"
                        style={LTR_INPUT}
                        selectTextOnFocus
                        maxLength={24}
                        editable={!busy}
                        {...fields.field("discount")}
                        value={draft.discount}
                        onChangeText={(discount) => update({ discount })}
                      />
                    </View>
                    <View style={[s.price, s.switcher, row]}>
                      {[false, true].map((percent) => (
                        <Pressable
                          key={String(percent)}
                          style={[s.choice, draft.percent === percent && s.selected]}
                          accessibilityRole="radio"
                          accessibilityLabel={percent ? c.percentage : c.fixed}
                          accessibilityState={{ checked: draft.percent === percent }}
                          disabled={busy}
                          onPress={() => update({ percent })}
                        >
                          <Text style={s.title}>{percent ? "%" : draft.currency}</Text>
                        </Pressable>
                      ))}
                    </View>
                  </View>
                  <View style={[s.presets, row]}>
                    {[5, 10, 15, 16].map((rate) => (
                      <Pressable
                        key={rate}
                        style={s.rate}
                        accessibilityRole="button"
                        accessibilityLabel={rate + "%"}
                        disabled={busy}
                        onPress={() => {
                          Keyboard.dismiss();
                          update({ percent: true, discount: String(rate) });
                        }}
                      >
                        <Text style={s.label}>{rate}%</Text>
                      </Pressable>
                    ))}
                  </View>
                </>
              )}
              {wrongDiscount(values) && (
                <Text style={[s.problem, dir]}>{c.invalidDiscount}</Text>
              )}
              <View style={s.tight}>
                <FormField
                  placeholder={c.note}
                  accessibilityLabel={c.note}
                  editable={!busy}
                  multiline
                  maxLength={500}
                  value={draft.note}
                  onChangeText={(note) => update({ note })}
                />
              </View>
              {!replacing && <BillAttachments media={media} disabled={saving} />}
              {values.total !== null && (
                <>
                  <View
                    style={[s.switcher, row]}
                    accessibilityRole="radiogroup"
                    accessibilityLabel={c.payment}
                  >
                    {(["unpaid", "cash", "bank"] as const).map((method) => {
                      const active = payment === method;
                      const label =
                        method === "unpaid" ? c.unpaid : method === "cash" ? c.cash : c.online;
                      return (
                        <Pressable
                          key={method}
                          style={[s.choice, active && s.selected]}
                          accessibilityRole="radio"
                          accessibilityLabel={label}
                          accessibilityState={{ checked: active }}
                          disabled={busy}
                          onPress={() => {
                            Keyboard.dismiss();
                            if (method === payment) return;
                            if (method === "unpaid") lastPayment.current = draft.paid;
                            update({
                              payment: method,
                              paid:
                                method === "unpaid"
                                  ? "0"
                                  : payment === "unpaid"
                                    ? lastPayment.current
                                    : draft.paid,
                            });
                          }}
                        >
                          <Text style={[active ? s.title : s.label, dir]}>{label}</Text>
                        </Pressable>
                      );
                    })}
                  </View>
                  {payment !== "unpaid" && (
                    <View style={s.tight}>
                      <FormField
                        label={moneyLabel(c.advance)}
                        style={LTR_INPUT}
                        keyboardType="decimal-pad"
                        selectTextOnFocus
                        maxLength={24}
                        editable={!busy}
                        {...fields.field("paid")}
                        value={draft.paid ?? String(fromMinorUnits(values.total))}
                        onChangeText={(paid) => update({ paid })}
                        trailing={
                          <Pressable
                            style={s.full}
                            accessibilityRole="button"
                            accessibilityLabel={c.full}
                            disabled={busy || draft.paid === null}
                            onPress={() => {
                              Keyboard.dismiss();
                              update({ paid: null });
                            }}
                          >
                            <Text style={[s.label, dir]}>{c.full}</Text>
                          </Pressable>
                        }
                      />
                    </View>
                  )}
                  {values.due === null && <Text style={[s.problem, dir]}>{c.invalidPaid}</Text>}
                </>
              )}
              {values.total != null &&
                values.paid !== 0 &&
                (editing || draft.date !== transactionDay(Date.now())) && (
                  <Text style={[s.hint, dir]}>{editing ? c.originalDate : c.paidDate}</Text>
                )}
              {values.due != null && values.due > 0 && (
                <View style={s.notice}>
                  <View style={[s.row, row]}>
                    <Text style={[s.title, s.flex, dir]}>
                      {c.due}
                      {!needsAccount ? " · " + bidiIsolate(draft.customer) : ""}
                    </Text>
                    <Text style={s.amount}>
                      {ltrIsolate(money(values.due) + " " + draft.currency)}
                    </Text>
                  </View>
                  <Text style={[s.hint, dir]}>
                    {needsAccount
                      ? sameCustomer
                        ? c.otherCustomer
                        : selected?.shared
                          ? c.sharedHint
                          : c.choosePrivate
                      : locked
                        ? c.willCorrect
                        : c.willPost}
                  </Text>
                </View>
              )}
              {locked && values.due === 0 && <Text style={[s.hint, dir]}>{c.willClear}</Text>}
            </SheetScrollView>
            <EntrySaveBar>
              <View style={[s.row, row]}>
                <View style={s.flex}>
                  <Text style={[s.hint, dir]}>{c.total}</Text>
                  <Text style={[s.amount, dir]} adjustsFontSizeToFit numberOfLines={1}>
                    {ltrIsolate(
                      (values.total == null ? "—" : money(values.total)) + " " + draft.currency,
                    )}
                  </Text>
                  {values.due != null && values.due > 0 && (
                    <Text style={[s.hint, dir]}>
                      {c.due} {ltrIsolate(money(values.due))}
                    </Text>
                  )}
                </View>
              </View>
              {changed ? (
                <>
                  <Text accessibilityLiveRegion="polite" style={[s.hint, s.failed, dir]}>
                    {c.changedMeanwhile
                      .replace("{number}", ltrIsolate(billNumber(changed.id, changed.bill)))
                      .replace(
                        "{amount}",
                        ltrIsolate(money(changed.amount_minor) + " " + changed.currency),
                      )}
                  </Text>
                  <Button
                    fullWidth
                    label={c.fromCurrent}
                    disabled={busy}
                    onPress={() => goOn("current")}
                  />
                  <Button
                    fullWidth
                    variant="secondary"
                    label={c.fromTyped}
                    disabled={busy}
                    onPress={() => goOn("typed")}
                  />
                </>
              ) : replacing && blockingNumber ? (
                <>
                  <Text accessibilityLiveRegion="polite" style={[s.hint, s.failed, dir]}>
                    {billReasonText("replacement_source_alive", blockingNumber)}
                  </Text>
                  <Button
                    fullWidth
                    label={editText("openBill", { number: blockingNumber })}
                    disabled={busy}
                    onPress={openEarlier}
                  />
                </>
              ) : (
                <>
                  {(!!error || !!editing) && (
                    // An edit keeps this line, so nothing moves with the first letter.
                    <Text
                      accessibilityLiveRegion="polite"
                      style={[s.hint, !!error && s.failed, dir]}
                    >
                      {error || (unchanged ? editText("unchanged") : " ")}
                    </Text>
                  )}
                  {replacing && source && (
                    <Text style={[s.hint, dir]}>
                      {c.againHow.replace(
                        "{number}",
                        ltrIsolate(billNumber(source.id, source.bill)),
                      )}
                    </Text>
                  )}
                  {(replacing || !!again) && photos && (
                    <Text style={[s.hint, dir]}>{editText("againPhotos")}</Text>
                  )}
                  <Button {...saveAction} fullWidth />
                </>
              )}
            </EntrySaveBar>
          </SheetKeyboardAvoidingView>
        )}
        {picker === "customer" && customers && !locked && (
          <BillPicker
            mode="customer"
            vault={vault}
            initialCustomerName={draft?.customerId ? undefined : draft?.customer}
            customers={customers}
            balanceCurrency={
              directory?.revision === revision &&
              book.ready &&
              book.vaultId === vault &&
              book.canAccessTransactions &&
              !book.loadingError &&
              !book.refreshing &&
              !book.syncFailed
                ? draft?.currency
                : undefined
            }
            due={owing}
            close={() => setPicker(null)}
            select={(person) => {
              if (owing && person.shared) return;
              if (!draft?.customerId) walkIn.current = draft?.customer ?? "";
              update({ customer: person.name, customerId: person.id });
              setPicker(null);
            }}
          />
        )}
        {picker === "product" && stockReady && draft && (
          <BillPicker
            mode="product"
            vault={vault}
            inventory={inventory}
            currency={draft.currency}
            products={availableBillProducts(inventory.products, draft.items)}
            close={() => setPicker(null)}
            select={(product) => {
              if (!latest.current || !stockReady) return;
              update({ items: addBillProduct(latest.current, product, nextKey.current++) });
              setPicker(null);
            }}
          />
        )}
        <ConfirmDialog
          visible={confirmLeave}
          title={trans.draftTitle}
          emphasizeCancel
          destructive
          confirmLabel={c.discard}
          onCancel={() => setConfirmLeave(false)}
          onConfirm={() => {
            forget();
            close();
          }}
        />
        {upgrade && (
          <ConfirmDialog
            visible
            stacked
            title={proCopy().title}
            description={c.inventoryGold}
            confirmLabel={inventoryPreviewCopy[locale].upgrade}
            onCancel={() => setUpgrade(false)}
            onConfirm={() => {
              setUpgrade(false);
              if (focused && !gold && !writing.current) router.push(goldCheckoutRoute());
            }}
          />
        )}
      </SheetSurface>
    </ProtectedModal>
  );
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bgDefault },
  flex: { flex: 1 },
  price: { flex: 1.45 },
  row: { alignItems: "center", gap: space.md },
  meta: { alignItems: "flex-start", marginBottom: -space.md },
  caption: {
    fontSize: 13,
    fontFamily: typography.label.fontFamily,
    color: colors.textDefault,
    marginBottom: space.sm,
  },
  date: {
    minHeight: TOUCH_MIN,
    borderWidth: 1,
    borderColor: colors.borderDefault,
    borderRadius: radius.md,
    paddingHorizontal: space.md,
    gap: space.sm,
  },
  person: { minHeight: TOUCH_MIN, alignItems: "center", gap: space.sm },
  customer: {
    borderWidth: 1,
    borderColor: colors.borderDefault,
    borderRadius: radius.md,
    paddingHorizontal: space.md,
    paddingVertical: space.xs,
  },
  walkIn: { minHeight: TOUCH_MIN, alignItems: "center", gap: space.xs },
  disclosure: { minHeight: TOUCH_MIN, gap: space.sm },
  tight: { marginBottom: -space.md },
  invoice: { ...typography.numRow, lineHeight: undefined },
  number: { paddingVertical: 0 },
  rate: {
    backgroundColor: colors.bgMuted,
    borderRadius: radius.md,
    flex: 1,
    minHeight: TOUCH_MIN,
    alignItems: "center",
    justifyContent: "center",
  },
  full: {
    minHeight: TOUCH_MIN,
    paddingHorizontal: space.md,
    justifyContent: "center",
    backgroundColor: colors.bgMuted,
    borderRadius: radius.md,
  },
  problem: { ...typography.bodySm, color: colors.danger },
  failed: { color: colors.payText },
  lock: { gap: space.sm },
  switcher: {
    backgroundColor: colors.bgMuted,
    borderRadius: radius.lg,
    padding: space.xs,
  },
  choice: {
    flex: 1,
    minHeight: TOUCH_MIN,
    borderRadius: radius.md,
    gap: space.sm,
    alignItems: "center",
    justifyContent: "center",
  },
  selected: {
    backgroundColor: colors.bgDefault,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderDefault,
  },
  actions: { gap: space.sm, flexWrap: "wrap" },
  addStock: {
    flexGrow: 1,
    minHeight: TOUCH_MIN,
    paddingHorizontal: space.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.gold + "55",
    backgroundColor: colors.gold + "0B",
    gap: space.xs,
    alignItems: "center",
    justifyContent: "center",
  },
  manual: {
    flexGrow: 1,
    minHeight: TOUCH_MIN,
    backgroundColor: colors.bgMuted,
    borderRadius: radius.md,
    paddingHorizontal: space.sm,
    gap: space.xs,
    alignItems: "center",
    justifyContent: "center",
  },
  waiting: { opacity: 0.5 },
  goldAction: { color: colors.gold },
  gold: {
    ...typography.caption,
    color: colors.gold,
    backgroundColor: colors.gold + "19",
    overflow: "hidden",
    borderRadius: radius.pill,
    paddingHorizontal: space.sm,
    paddingVertical: 2,
  },
  message: { ...typography.body, color: colors.textDefault, padding: space.xl },
  label: { ...typography.label, color: colors.textDefault, flexShrink: 1 },
  title: { ...typography.labelBold, color: colors.textEmphasis },
  hint: { ...typography.bodySm, color: colors.textSubtle },
  amount: { ...typography.numRow, color: colors.textEmphasis },
  body: {
    paddingHorizontal: space.lg,
    paddingTop: space.sm,
    paddingBottom: space.lg,
    gap: space.sm,
  },
  itemHeader: { marginBottom: space.sm },
  card: {
    borderWidth: 1,
    borderColor: colors.borderDefault,
    borderRadius: radius.lg,
    padding: space.md,
    paddingBottom: 0,
  },
  remove: {
    minWidth: TOUCH_MIN,
    minHeight: TOUCH_MIN,
    alignItems: "center",
    justifyContent: "center",
  },

  presets: { gap: space.sm, flexWrap: "wrap", maxWidth: "100%" },
  notice: {
    gap: space.xs,
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.bgMuted,
  },
});
