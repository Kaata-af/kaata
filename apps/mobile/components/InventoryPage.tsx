import { Ionicons } from "@expo/vector-icons";
import { useIsFocused, useRouter } from "expo-router";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  FlatList,
  Keyboard,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { BillEditor } from "./BillEditor";
import { CalendarDayPicker } from "./CalendarDayPicker";
import { Button } from "./Button";
import { ConfirmDialog } from "./ConfirmDialog";
import { EmptyState } from "./EmptyState";
import { FormField, LTR_INPUT } from "./FormField";
import { EntrySaveBar } from "./EntrySaveBar";
import type { DockScroll } from "./HomeTabBar";
import { SamplePack, StockArtwork } from "./InventoryArtwork";
import { ProductThumbnail } from "./ProductPhoto";
import { InventoryReport } from "./InventoryReport";
import { InventoryPOS } from "./InventoryPOS";
import { InventoryTabs } from "./InventoryTabs";
import { InventoryTrade } from "./InventoryTrade";
import {
  inventoryStyles as s,
  ProductEditor,
  ProductLabel,
  ProductSearch,
  units,
  type Inventory,
} from "./InventoryControls";
import { LoadingSkeleton } from "./LoadingSkeleton";
import { LoadingIndicator } from "./LoadingIndicator";
import { FLOATING_ADD_CLEARANCE, FloatingAddButton } from "./NewBillButton";
import { SheetFlatList, SheetKeyboardAvoidingView, SheetScrollView } from "./PageSheet";
import { useDraftDismissal } from "./useDraftDismissal";
import { ProtectedModal } from "./ProtectedModal";
import { SearchKeyboardFrame } from "./SearchKeyboardMotion";
import { ScreenHeader } from "./SettingsScreen";
import { useSheetMotionPreference } from "./SheetBackdrop";
import { RecordActions, recordBarButton, type BarButton } from "./RecordActions";
import { RecordQuestion } from "./RecordQuestion";
import { SheetSurface } from "./SheetSurface";
import {
  changeText,
  StockLine,
  StockLineDetails,
  type StockLineActions,
  type UndoOutcome,
} from "./StockLine";
import { queuePendingToast, ToastHost } from "./Toast";
import { TransactionEditor } from "./TransactionEditor";
import { captureCurrentSession } from "../lib/auth";
import { billBookCopy } from "../lib/bill-book-copy";
import { removeProductQuestion, undoAdjustQuestion } from "../lib/book-questions";
import { useCalendar } from "../lib/calendar";
import { colors } from "../lib/colors";
import { usePrimary } from "../lib/primary-theme";
import { getCurrencyLabel } from "../lib/currency";
import { unarchivePerson } from "../lib/db";
import { sayDeleted } from "../lib/deletions";
import { bidiIsolate, ltrIsolate, rowDir, textDir, useIsRTL } from "../lib/direction";
import { actionAbout, amountText, editText } from "../lib/edit-text";
import { formatDate } from "../lib/format";
import { getLocale, t } from "../lib/i18n";
import { useInventory } from "../lib/inventory";
import { usePro } from "../lib/pro";
import { goldCheckoutRoute } from "../lib/gold-checkout-intent";
import { inventoryCopy, inventoryPreviewCopy } from "../lib/inventory-copy";
import {
  inventoryPinsKey,
  loadInventoryPins,
  peekInventoryPins,
  setInventoryPin,
} from "../lib/inventory-pins";
import { inventoryPreview } from "../lib/inventory-preview";
import {
  inventoryValues,
  type InventoryReportKind,
  type InventoryReportDocument,
} from "../lib/inventory-report";
import { inventoryReportCopy } from "../lib/inventory-report-copy";
import { outputInventoryReport } from "../lib/inventory-output";
import { undoInventoryAdjustment } from "../lib/inventory-undo";
import { sameProductCode } from "../lib/product-barcode";
import { bringProductBack, sayStockUndo } from "../lib/product-list";
import { isMetal } from "../lib/receipt-method";
import type { RecordQuestion as Question } from "../lib/record-view";
import { seenCurrencies } from "../lib/seen-before";
import {
  formatQuantity,
  parseQuantity,
  type InventoryRecord,
  type InventoryRow,
  type Movement,
  type Product,
} from "../lib/inventory-model";
import {
  catalogOrders,
  closingQuantities,
  orderCatalog,
  productSearch,
  stockLevel,
  stockProblem,
  type CatalogOrder,
} from "../lib/inventory-view";
import { radius, space, TOUCH_MIN, typography } from "../lib/tokens";
import { transactionCopy } from "../lib/transaction-copy";
import { formatTransactionAmount, transactionDay, transactionTime } from "../lib/transaction-view";
import type { BookTransaction } from "../lib/transactions";
import { useOpenedLines } from "../lib/use-opened-lines";

type Filter = "active" | "low" | "out" | "archived";

function statusText(status: InventoryRow["status"], online: boolean) {
  const tx = transactionCopy[getLocale()];
  if (status === "saved") return null;
  return status === "pending" && !online ? tx.local : tx[status];
}

type InventoryPageProps = { header: ReactNode; bottomClearance: number; dockScroll?: DockScroll };

export function InventoryPage(props: InventoryPageProps) {
  const gold = usePro();
  if (!gold.ready)
    return (
      <View style={s.page}>
        {props.header}
        <LoadingSkeleton variant="books" style={s.grow} />
      </View>
    );
  // Signed-in Free owners can still open real inventory their team has saved.
  return gold.account ? (
    <LiveInventory
      key={gold.account}
      {...props}
      account={gold.account}
      offerGold={!gold.active && (!gold.unavailable || !!gold.status)}
    />
  ) : (
    <InventoryBook key={gold.account} {...props} account={null} />
  );
}

function LiveInventory({
  offerGold,
  ...props
}: InventoryPageProps & { account: string; offerGold: boolean }) {
  const inventory = useInventory();
  const preview =
    offerGold && inventory.ready && !inventory.products.length && inventory.roleCanUse;
  return (
    <InventoryBook
      {...props}
      inventory={preview ? undefined : inventory}
      vaultId={inventory.vaultId}
      offerGold={offerGold}
    />
  );
}

function InventoryBook({
  header,
  bottomClearance,
  dockScroll,
  inventory,
  offerGold,
  account,
  vaultId,
}: InventoryPageProps & {
  inventory?: Inventory;
  offerGold?: boolean;
  account: string | null;
  vaultId?: string | null;
}) {
  const rtl = useIsRTL();
  const copy = inventoryCopy[getLocale()];
  const problem =
    inventory &&
    !inventory.ready &&
    (!inventory.checking || inventory.offline) &&
    (inventory.offline || inventory.failed || inventory.unavailable);
  const offline = inventory?.offline;
  const denied = inventory?.unavailable && !inventory.failed;
  const scope = JSON.stringify([account, vaultId ?? null]);
  return (
    <View style={s.page}>
      {header}
      {problem ? (
        <ScrollView
          style={s.grow}
          contentContainerStyle={[
            local.statusContent,
            { paddingBottom: bottomClearance + space.lg },
          ]}
          showsVerticalScrollIndicator={false}
        >
          <EmptyState
            size="inline"
            icon={offline ? "cloud-offline-outline" : denied ? "lock-closed-outline" : undefined}
            title={offline ? copy.offline : denied ? copy.unavailable : copy.failed}
            subtitle={offline ? copy.offlineHint : denied ? copy.accessHint : undefined}
            isRTL={rtl}
            action={
              <Button
                label={t("common.retry")}
                loading={inventory.refreshing}
                onPress={inventory.refresh}
              />
            }
          />
        </ScrollView>
      ) : !inventory || (inventory.ready && inventory.vaultId) ? (
        <SearchKeyboardFrame style={s.grow} avoidAndroidKeyboard>
          <InventoryTabs
            key={scope}
            scope={scope}
            products={
              <Catalog
                key={inventory?.vaultId ?? "preview"}
                account={account}
                inventory={inventory}
                offerGold={offerGold}
                bottomClearance={bottomClearance}
                dockScroll={dockScroll}
              />
            }
            pos={
              <InventoryPOS
                inventory={inventory}
                offerGold={offerGold}
                bottomClearance={bottomClearance}
                dockScroll={dockScroll}
              />
            }
          />
        </SearchKeyboardFrame>
      ) : (
        <LoadingSkeleton variant="books" style={s.grow} />
      )}
    </View>
  );
}

function Catalog({
  account,
  inventory,
  offerGold,
  bottomClearance,
  dockScroll,
}: {
  account: string | null;
  inventory?: Inventory;
  offerGold?: boolean;
  bottomClearance: number;
  dockScroll?: DockScroll;
}) {
  const locale = getLocale();
  const primary = usePrimary();
  const preview = inventoryPreviewCopy[locale];
  const { products, movements } = useMemo(
    () => inventory ?? inventoryPreview(locale),
    [inventory, locale],
  );
  const records = inventory?.records ?? [];
  const canManage = inventory?.canManage ?? false;
  const manageLocked = !!(offerGold && inventory?.roleCanManage);
  const tradeLocked = !!(
    offerGold &&
    inventory?.roleCanUse &&
    inventory.canAccessTransactions &&
    inventory.book.canCreate
  );
  const showAdd = !inventory || canManage || manageLocked;
  const canRequestUpgrade = !inventory || manageLocked || tradeLocked;
  const router = useRouter();
  const rtl = useIsRTL(),
    dir = textDir(rtl);
  const copy = inventoryCopy[getLocale()];
  const tx = transactionCopy[getLocale()];
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("active");
  const [create, setCreate] = useState(false);
  useEffect(() => {
    if (!canManage) setCreate(false);
  }, [canManage]);
  const [open, setOpen] = useState<string | null>(null);
  const [upgrade, setUpgrade] = useState(false);
  useEffect(() => {
    if (!canRequestUpgrade) setUpgrade(false);
  }, [canRequestUpgrade]);
  const [review, setReview] = useState(false);
  const { fontScale, width } = useWindowDimensions();
  const [order, setOrder] = useState<CatalogOrder>("nameAsc");
  const [sorting, setSorting] = useState(false);
  const [report, setReport] = useState<InventoryReportKind | null>(null);
  const canSeeHistory = !inventory || inventory.canAccessTransactions;
  const reports = inventoryReportCopy[locale];
  const totals = useMemo(() => inventoryValues(products), [products]);
  const focused = useIsFocused();
  const list = useRef<FlatList<Product>>(null);
  const focusList = () => list.current?.scrollToOffset({ offset: 0, animated: false });
  const select = (value: Filter) => {
    setFilter(value);
    focusList();
  };
  const active = products.find((p) => p.id === open);
  const pinsKey = inventory?.vaultId ? inventoryPinsKey(account, inventory.vaultId) : null;
  const [pins, setPins] = useState<ReadonlySet<string> | null>(() =>
    pinsKey ? peekInventoryPins(pinsKey) : null,
  );
  const [pinBusy, setPinBusy] = useState(false);
  const [pinFailed, setPinFailed] = useState(false);
  const savingPin = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const pinView = useRef({ inventory, focused, active });
  pinView.current = { inventory, focused, active };
  useEffect(() => {
    if (!pinsKey || !focused) return;
    let live = true;
    void loadInventoryPins(pinsKey)
      .then((stored) => {
        const same = (old: ReadonlySet<string> | null) =>
          old?.size === stored.size && [...stored].every((id) => old.has(id));
        if (live) setPins((old) => (same(old) ? old : stored));
      })
      .catch(() => {
        if (live) setPins(null);
      });
    return () => {
      live = false;
    };
  }, [pinsKey, focused]);

  async function changePin(product: string, pin: boolean) {
    if (!pinsKey || savingPin.current) return;
    const current = () => {
      const view = pinView.current;
      return (
        mounted.current &&
        view.focused &&
        view.inventory?.isCurrent() === true &&
        view.active?.id === product &&
        (!pin || !view.active.archived)
      );
    };
    if (!current()) return;
    savingPin.current = true;
    setPinBusy(true);
    setPinFailed(false);
    try {
      const next = await setInventoryPin(pinsKey, product, pin, current);
      if (next && mounted.current && pinView.current.inventory?.isCurrent()) {
        setPins(next);
        if (pin && current()) focusList();
      }
    } catch {
      if (current()) setPinFailed(true);
    } finally {
      savingPin.current = false;
      if (mounted.current) setPinBusy(false);
    }
  }

  const groups = useMemo(() => {
    const rows: Record<Filter, Product[]> = { active: [], low: [], out: [], archived: [] };
    for (const item of orderCatalog(products, movements, order, pins ?? undefined)) {
      if (item.archived) rows.archived.push(item);
      else {
        rows.active.push(item);
        if (item.on_hand_milli <= 0) rows.out.push(item);
        else if (item.on_hand_milli <= item.low_milli) rows.low.push(item);
      }
    }
    return rows;
  }, [products, movements, order, pins]);
  const visible = useMemo(() => productSearch(groups[filter], query), [groups, filter, query]);
  const problems = records.filter(stockProblem);
  const transactionIssue = movements.some(
    (m) =>
      (m.kind === "sale" || m.kind === "purchase") &&
      (m.status === "blocked" || m.status === "conflict"),
  );
  const waiting =
    records.some((row) => row.status === "pending") ||
    movements.some((m) => m.status === "pending");
  const moving = report === "in" || report === "out";
  const reportAvailable = !!report && (!moving || canSeeHistory) && (!open || !!active);
  useEffect(() => {
    if (!reportAvailable) setReport(null);
  }, [reportAvailable]);
  const openReport = (kind: InventoryReportKind) => {
    Keyboard.dismiss();
    setReport(kind);
  };
  // A native print or share sheet must not outlive this book, screen or grant.
  const outputScope = useRef({ inventory, report, open, focused });
  useEffect(() => {
    outputScope.current = { inventory, report, open, focused: focused && reportAvailable };
    return () => {
      outputScope.current.focused = false;
    };
  }, [inventory, report, open, focused, reportAvailable]);
  const exportReport = (document: InventoryReportDocument, action: "print" | "pdf") => {
    if (!inventory) {
      setUpgrade(true);
      return;
    }
    return outputInventoryReport(document, action, () => {
      const current = outputScope.current;
      if (
        !current.focused ||
        current.report !== document.kind ||
        current.open !== open ||
        !inventory.isCurrent() ||
        !current.inventory?.isCurrent() ||
        current.inventory.vaultId !== inventory.vaultId ||
        ((document.kind === "in" || document.kind === "out") &&
          !current.inventory.canAccessTransactions)
      )
        throw new Error("Inventory report no longer available");
    });
  };
  // Present inside the current native sheet when a product is open. Cancel
  // leaves the selected filter, search and product exactly as they were.
  const prompt = canRequestUpgrade && (
    <ConfirmDialog
      visible={upgrade}
      title={inventory ? copy.goldInventory : preview.title}
      description={
        inventory ? copy.goldInventoryHint : report || active ? copy.sampleAction : preview.message
      }
      confirmLabel={preview.upgrade}
      cancelLabel={preview.cancel}
      stacked
      onCancel={() => setUpgrade(false)}
      onConfirm={() => {
        setUpgrade(false);
        setOpen(null);
        setReport(null);
        router.push(goldCheckoutRoute());
      }}
    />
  );
  const reportProducts = useMemo(() => (active ? [active] : products), [products, active]);
  const overlay =
    report && reportAvailable ? (
      <InventoryReport
        key={report}
        kind={report}
        singleProduct={!!active}
        products={reportProducts}
        movements={movements}
        close={() => setReport(null)}
        onExport={exportReport}
      >
        {prompt}
      </InventoryReport>
    ) : (
      prompt
    );
  const header = (
    <View style={local.stack}>
      {waiting && (
        <Text style={[s.hint, dir, local.center]}>
          {inventory?.onlineAccount ? tx.pending : tx.local}
        </Text>
      )}
      {inventory?.loadingError ? (
        <Text style={[s.warn, dir]}>{copy.failed}</Text>
      ) : inventory?.syncWarning ? (
        <Text style={[s.warn, dir]}>{tx.syncFailed}</Text>
      ) : null}
      {!!problems.length && (
        <Pressable
          style={s.banner}
          accessibilityRole="button"
          onPress={() => {
            Keyboard.dismiss();
            setReview(true);
          }}
        >
          <Text style={[s.title, dir, local.red]}>
            {copy.review} · {problems.length}
          </Text>
          <Text style={[s.hint, dir]}>{copy.reviewHint}</Text>
        </Pressable>
      )}
      {inventory?.canAccessTransactions && transactionIssue && (
        <Button
          variant="secondary"
          label={tx.title + " · " + tx.review}
          onPress={() => router.push("/transactions")}
        />
      )}
      {!!products.length && (
        <>
          {totals.length > 0 && (
            <Pressable
              accessibilityRole="button"
              testID="inventory-value"
              onPress={() => openReport("value")}
              style={({ pressed }) => [local.valuation, rowDir(rtl), pressed && s.pressed]}
            >
              <View style={[s.grow, local.amounts]}>
                <View style={[local.valueHeading, rowDir(rtl)]}>
                  <Text style={[local.valueTitle, dir]}>{reports.value}</Text>
                  <Ionicons
                    name={rtl ? "chevron-back" : "chevron-forward"}
                    size={16}
                    color="#E4E4E7"
                  />
                </View>
                {totals.map((total) => (
                  <View key={total.currency}>
                    <Text
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      style={[local.valueNumber, totals.length > 1 && local.smallerAmount, dir]}
                    >
                      {ltrIsolate(
                        (total.valueMinor == null
                          ? "—"
                          : formatTransactionAmount(total.valueMinor)) +
                          " " +
                          getCurrencyLabel(total.currency),
                      )}
                    </Text>
                    {total.incomplete && (
                      <Text style={[local.valueTitle, dir]}>{copy.partial}</Text>
                    )}
                  </View>
                ))}
                {inventory ? (
                  <Text style={[local.valueHint, dir]}>{copy.atCost}</Text>
                ) : (
                  <View style={[local.preview, rowDir(rtl)]} testID="inventory-preview">
                    <Ionicons name="sparkles" size={13} color={colors.goldLight} />
                    <Text style={[local.previewLabel, dir]}>{preview.preview}</Text>
                  </View>
                )}
              </View>
              {width >= 355 && fontScale <= 1.25 && totals.length < 3 && <StockArtwork />}
            </Pressable>
          )}
          <View style={[rowDir(rtl), local.links, fontScale > 1.35 && local.vertical]}>
            {(["prices", "in", "out"] as const).map((kind) => {
              if (kind !== "prices" && !canSeeHistory) return null;
              const glyph =
                kind === "prices"
                  ? "pricetags-outline"
                  : kind === "in"
                    ? "arrow-down-circle-outline"
                    : "arrow-up-circle-outline";
              return (
                <Pressable
                  key={kind}
                  accessibilityRole="button"
                  testID={"inventory-report-" + kind}
                  onPress={() => openReport(kind)}
                  style={({ pressed }) => [
                    local.link,
                    fontScale > 1.35 ? rowDir(rtl) : s.grow,
                    pressed && s.pressed,
                  ]}
                >
                  <Ionicons
                    name={glyph}
                    size={22}
                    color={
                      kind === "prices"
                        ? colors.textDefault
                        : kind === "in"
                          ? colors.collectText
                          : colors.payText
                    }
                  />
                  <Text style={local.linkTitle}>{reports[kind]}</Text>
                </Pressable>
              );
            })}
          </View>
          <View style={[local.filterBar, rowDir(rtl), fontScale > 1.3 && local.vertical]}>
            {(["active", "low", "out"] as const).map((key) => (
              <Pressable
                key={key}
                accessibilityRole="button"
                accessibilityState={{ selected: key === filter }}
                onPress={() => select(key)}
                style={({ pressed }) => [
                  local.summary,
                  rowDir(rtl),
                  fontScale > 1.3 ? local.wide : s.grow,
                  filter === key && primary.fill,
                  pressed && s.pressed,
                ]}
              >
                <Text style={[local.filterText, local.center, filter === key && local.chosen]}>
                  {copy[key]}
                </Text>
                <Text style={[local.count, filter === key && local.chosen]}>
                  {groups[key].length}
                </Text>
              </Pressable>
            ))}
          </View>
          <View style={[local.links, rowDir(rtl)]}>
            <View style={s.grow}>
              <ProductSearch
                value={query}
                set={(value) => {
                  setQuery(value);
                  focusList();
                }}
                scan={(code) => {
                  const match =
                    products.find((p) => p.sku === code) ??
                    products.find((p) => sameProductCode(p.sku, code));
                  setQuery(match?.sku ?? code);
                  select(match?.archived ? "archived" : "active");
                  if (match) setOpen(match.id);
                }}
              />
            </View>
            <Pressable
              testID="inventory-sort"
              accessibilityRole="button"
              accessibilityLabel={copy.order}
              accessibilityValue={{ text: copy[order] }}
              accessibilityState={{ expanded: sorting }}
              onPress={() => {
                Keyboard.dismiss();
                setSorting(!sorting);
              }}
              style={[local.sort, (sorting || order !== "nameAsc") && primary.fill]}
            >
              <Ionicons
                name="swap-vertical"
                size={20}
                color={sorting || order !== "nameAsc" ? colors.textInverted : colors.textDefault}
              />
            </Pressable>
          </View>
          {sorting && (
            <View style={[local.orders, rowDir(rtl)]}>
              {catalogOrders.map((key) => (
                <Pressable
                  key={key}
                  accessibilityRole="button"
                  accessibilityState={{ selected: key === order }}
                  onPress={() => {
                    setOrder(key);
                    setSorting(false);
                    focusList();
                  }}
                  style={[local.order, order === key && primary.fill]}
                >
                  <Text style={[local.filterText, order === key && local.chosen]}>{copy[key]}</Text>
                </Pressable>
              ))}
            </View>
          )}
          {(groups.archived.length > 0 || filter === "archived") && (
            <View style={[s.line, rowDir(rtl)]}>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected: filter === "archived" }}
                onPress={() => select(filter === "archived" ? "active" : "archived")}
                style={({ pressed }) => [local.archived, rowDir(rtl), pressed && s.pressed]}
              >
                <Ionicons
                  name={filter === "archived" ? "checkbox" : "square-outline"}
                  size={20}
                  color={colors.textSubtle}
                />
                <Text style={[s.body, dir]}>
                  {editText("removedList")} · {groups.archived.length}
                </Text>
              </Pressable>
            </View>
          )}
        </>
      )}
    </View>
  );
  const listClearance = bottomClearance + (showAdd ? FLOATING_ADD_CLEARANCE : 0);
  const activePinned = !!active && pins?.has(active.id) === true;
  const rowIsPinned = (item: Product) => !item.archived && pins?.has(item.id) === true;
  return (
    <>
      <FlatList
        {...dockScroll}
        ref={list}
        data={visible}
        keyExtractor={(item) => item.id}
        ListHeaderComponent={header}
        refreshing={inventory?.refreshing}
        onRefresh={inventory?.refresh}
        contentContainerStyle={[s.form, { paddingBottom: listClearance + space.lg }]}
        scrollIndicatorInsets={{ bottom: listClearance }}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        ListEmptyComponent={
          products.length === 0 ? (
            <EmptyState
              icon="cube-outline"
              isRTL={rtl}
              title={copy.empty}
              subtitle={canManage ? copy.intro : undefined}
            />
          ) : (
            <EmptyState
              title={copy.noResults}
              size="inline"
              isRTL={rtl}
              action={
                <Button
                  variant="secondary"
                  label={tx.reset}
                  onPress={() => {
                    setQuery("");
                    select("active");
                  }}
                />
              }
            />
          )
        }
        renderItem={({ item }) => (
          <Pressable
            accessibilityRole="button"
            accessibilityHint={rowIsPinned(item) ? copy.pinned : undefined}
            onPress={() => {
              Keyboard.dismiss();
              setOpen(item.id);
            }}
            style={({ pressed }) => [s.row, rowDir(rtl), pressed && s.pressed]}
          >
            {!inventory && <SamplePack sku={item.sku} />}
            <ProductLabel product={item} inventory={inventory} />
            {rowIsPinned(item) && (
              <Ionicons name="pin" size={15} color={colors.textSubtle} accessible={false} />
            )}
            <Ionicons
              name={rtl ? "chevron-back" : "chevron-forward"}
              size={18}
              color={colors.textSubtle}
            />
          </Pressable>
        )}
      />
      {showAdd && (
        <FloatingAddButton
          testID="inventory-add-product"
          label={copy.create}
          accessibilityLabel={manageLocked ? copy.create + " · " + preview.upgrade : undefined}
          iconName={manageLocked ? "lock-closed-outline" : undefined}
          bottomClearance={bottomClearance}
          onPress={() => {
            Keyboard.dismiss();
            if (canManage) setCreate(true);
            else setUpgrade(true);
          }}
        />
      )}
      {inventory && canManage && create && (
        <ProductEditor
          inventory={inventory}
          close={(saved) => {
            setCreate(false);
            if (saved) {
              setQuery("");
              select("active");
            }
          }}
        />
      )}
      {active ? (
        <ProductDetails
          key={active.id}
          product={active}
          inventory={inventory}
          pinAction={
            pins && (!active.archived || activePinned)
              ? {
                  pinned: activePinned,
                  busy: pinBusy,
                  failed: pinFailed,
                  run: () => changePin(active.id, !activePinned),
                }
              : undefined
          }
          manageLocked={manageLocked}
          tradeLocked={tradeLocked}
          movements={movements}
          openReport={openReport}
          requestUpgrade={() => setUpgrade(true)}
          close={() => {
            setPinFailed(false);
            setOpen(null);
          }}
        >
          {overlay}
        </ProductDetails>
      ) : (
        overlay
      )}
      {inventory && review && (
        <Review inventory={inventory} rows={problems} close={() => setReview(false)} />
      )}
    </>
  );
}

function ProductDetails({
  product,
  inventory,
  pinAction,
  manageLocked,
  tradeLocked,
  movements,
  openReport,
  requestUpgrade,
  children,
  close,
}: {
  product: Product;
  inventory?: Inventory;
  pinAction?: { pinned: boolean; busy: boolean; failed: boolean; run: () => Promise<void> };
  manageLocked: boolean;
  tradeLocked: boolean;
  movements: Movement[];
  openReport: (kind: InventoryReportKind) => void;
  requestUpgrade: () => void;
  children: ReactNode;
  close: () => void;
}) {
  const router = useRouter();
  const copy = inventoryCopy[getLocale()];
  const primary = usePrimary();
  const rtl = useIsRTL(),
    dir = textDir(rtl);
  const reduced = useSheetMotionPreference();
  const [editor, setEditor] = useState<Product | null>(null);
  const [trade, setTrade] = useState<"purchase" | "sale" | null>(null);
  const [billProduct, setBillProduct] = useState<Product | null>(null);
  const [adjust, setAdjust] = useState(false);
  const [review, setReview] = useState(false);
  const [transaction, setTransaction] = useState<BookTransaction | null>(null);
  // Asked about the product or the change as it stood on the page then.
  const [question, setQuestion] = useState<
    { asked: Question } & ({ remove: Product } | { undo: Movement }) | null
  >(null);
  const [failed, setFailed] = useState("");
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  // What one line is doing. The page stays usable: undoing needs the network.
  const [acting, setActing] = useState<string | null>(null);
  // `stock` only where the answer was about the stock as it stood then.
  const [outcomes, setOutcomes] = useState<
    ReadonlyMap<string, { outcome: UndoOutcome; stock: string | null }>
  >(new Map());
  const working = useRef(false);
  const shown = useRef(true);
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
    };
  }, []);
  const lines = useOpenedLines<Movement>({ scope: product.id });
  const dismiss = () => {
    if (!saving.current) close();
  };
  const hasHistory = !inventory || inventory.canAccessTransactions;
  const history = useMemo(
    () =>
      movements.filter(
        (m) =>
          m.product_id === product.id &&
          (hasHistory || (m.kind !== "sale" && m.kind !== "purchase")),
      ),
    [movements, product.id, hasHistory],
  );
  const current = useRef(inventory);
  current.current = inventory;
  const stockNow = () =>
    JSON.stringify([
      product.on_hand_milli,
      history.map(({ kind, id, delta_milli, date, status }) => [kind, id, delta_milli, date, status]),
    ]);
  const readStock = useRef(stockNow);
  readStock.current = stockNow;
  const aboutStock = [...outcomes.values()].some(({ stock }) => stock !== null);
  const stock = useMemo(
    () => (aboutStock ? stockNow() : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [aboutStock, product.on_hand_milli, history],
  );
  /** "Not enough left" is true until something is added or taken out. */
  const outcomeOf = (id: string) => {
    const last = outcomes.get(id);
    return last && (last.stock === null || last.stock === stock) ? last.outcome : undefined;
  };
  const tradable = !product.archived && !stockProblem(product) && hasHistory;
  const canTrade =
    tradable && (!inventory || (inventory.canAccessTransactions && inventory.canCreate));
  const canBill = canTrade && !isMetal(product.currency);
  const showTrade = canTrade || (tradable && tradeLocked);
  const showBill = showTrade && !isMetal(product.currency);
  const balances = useMemo(
    () => (hasHistory ? closingQuantities(product, history) : []),
    [product, history, hasHistory],
  );
  const value = inventoryValues([product])[0];
  const reports = inventoryReportCopy[getLocale()];
  useEffect(() => {
    if (!canTrade) setTrade(null);
    if (!canBill) setBillProduct(null);
  }, [canTrade, canBill]);
  useEffect(() => {
    if (!hasHistory) setTransaction(null);
  }, [hasHistory]);
  const openBill = (movement: Movement) => {
    if (
      saving.current ||
      !current.current?.canAccessTransactions ||
      !current.current.movements.some(
        (row) => row.bill && row.id === movement.id && row.product_id === product.id,
      )
    )
      return;
    close();
    router.push({ pathname: "/bill-book", params: { id: movement.id } });
  };
  const level = stockLevel(product);
  const manage = !inventory || (inventory.canManage && !stockProblem(product));
  const showManage = manage || (manageLocked && !stockProblem(product));
  const lockedLabel = (label: string, locked: boolean) =>
    locked ? label + " · " + inventoryPreviewCopy[getLocale()].upgrade : undefined;
  useEffect(() => {
    if (!manage) {
      setEditor(null);
      setQuestion(null);
    }
    if (!manage || product.archived) setAdjust(false);
  }, [manage, product.archived]);
  const problem = stockProblem(product);
  const name = bidiIsolate(product.name);
  const setListed = async (original: Product, listed: boolean) => {
    const vault = inventory?.vaultId;
    if (!inventory || !vault || saving.current || !manage) return;
    saving.current = true;
    setBusy(true);
    setFailed("");
    try {
      await inventory.saveProduct({ ...original, archived: !listed }, original);
      const restored = t("peopleRemoved.restoredToast", { name });
      if (listed) queuePendingToast(restored, "success");
      else {
        close();
        sayDeleted({
          text: editText("removed", { name: product.name }),
          undo: { run: bringProductBack(vault, original.id) },
          restored,
        });
      }
    } catch (error) {
      setFailed(
        (error as { code?: string } | null)?.code === "changed"
          ? editText("changedSince")
          : copy.saveFailed,
      );
    } finally {
      setBusy(false);
      saving.current = false;
    }
  };
  /** Undoing a change that brought goods in takes them out again, on every day since. */
  const tooLittle = (m: Movement) =>
    m.delta_milli > 0 &&
    (product.on_hand_milli < m.delta_milli ||
      history.some((row, at) => {
        const closing = balances[at];
        return closing != null && row.date >= m.date && closing < m.delta_milli;
      }));
  const undo = async (m: Movement) => {
    const vault = inventory?.vaultId;
    const record = inventory?.records.find((row) => row.kind === "adjustment" && row.id === m.id);
    if (!vault || !record || working.current || !manage) return;
    working.current = true;
    setActing(m.id);
    const sayLater = sayStockUndo(vault, product.name);
    // A refresh may arrive while the server is deciding about the old stock.
    const requestedStock = readStock.current();
    let outcome: UndoOutcome;
    try {
      const session = await captureCurrentSession();
      const result = await undoInventoryAdjustment(session, vault, m.id, record.revision);
      outcome = result.ok || result.reason === "already_undone" ? "done" : result.reason;
    } catch {
      outcome = "unavailable";
    }
    working.current = false;
    if (!shown.current) return sayLater(outcome);
    setActing(null);
    const seen =
      outcome === "negative_stock" || outcome === "not_available_yet" ? requestedStock : null;
    setOutcomes((old) => new Map(old).set(m.id, { outcome, stock: seen }));
    if (outcome === "pro_required") requestUpgrade();
  };
  const leaveFor = (go: () => void) => {
    if (saving.current) return;
    close();
    go();
  };
  const lineActions: StockLineActions = {
    openBill,
    openTransaction: (m) => {
      const row = current.current?.book.rows.find((item) => item.id === m.id);
      if (row && !busy) setTransaction(row);
    },
    openTally: ({ personId, currency }, m) =>
      leaveFor(() =>
        router.push({ pathname: "/person/[id]", params: { id: personId, entry: m.id, currency } }),
      ),
    bringCustomerBack: async (tally, m, read) => {
      const vault = inventory?.vaultId;
      if (!vault || working.current || !inventory.isCurrent()) return;
      working.current = true;
      setActing(m.id);
      try {
        const before = read();
        if (!before?.removed || before.personId !== tally.personId) {
          queuePendingToast(editText("changedSince"), "error");
          return;
        }
        await unarchivePerson(tally.personId, vault);
        // It answers nothing, also where another phone was faster or the link is gone.
        if (!inventory.isCurrent()) return;
        const now = read();
        if (!now || now.personId !== tally.personId) {
          queuePendingToast(editText("changedSince"), "error");
        } else if (!now.removed) {
          const customer = bidiIsolate(now.name);
          queuePendingToast(t("peopleRemoved.restoredToast", { name: customer }), "success");
        } else queuePendingToast(t("peopleRemoved.restoreFailed"), "error");
      } catch {
        if (inventory.isCurrent()) queuePendingToast(t("peopleRemoved.restoreFailed"), "error");
      } finally {
        working.current = false;
        if (shown.current) setActing(null);
      }
    },
    adjust: () => setAdjust(true),
    undo: (m) =>
      setQuestion({
        asked: undoAdjustQuestion(
          changeText(m, product.unit),
          units(product, product.on_hand_milli - m.delta_milli),
          m.date,
          m.note,
        ),
        undo: m,
      }),
    review: () => setReview(true),
    upgrade: requestUpgrade,
    signIn: () => leaveFor(() => router.push("/sign-in")),
  };
  // The bar. A locked one keeps its words and its place and leads to Gold.
  const barButton = (label: string, icon: BarButton["icon"], press: () => void): BarButton => ({
    label,
    icon: manageLocked ? "lock-closed-outline" : icon,
    accessibilityLabel: lockedLabel(label, manageLocked) ?? actionAbout(label, product.name),
    onPress: inventory && manage ? press : requestUpgrade,
    disabled: busy,
  });
  const listButton: BarButton = product.archived
    ? { ...barButton(editText("bringBack"), "arrow-undo-outline", () => void setListed(product, true)), busy }
    : {
        ...barButton(editText("removeFromList"), "archive-outline", () =>
          setQuestion({ asked: removeProductQuestion(product), remove: product }),
        ),
        busy,
      };
  const showAdjust = showManage && !product.archived;
  const onlyLooking = !!inventory && !showManage && !problem && !showTrade;
  const sync = statusText(product.status, inventory?.onlineAccount ?? false);
  const header = (
    <View style={local.stack}>
      <View testID="product-stock-card" style={[local.hero, primary.solid]}>
        <View style={[s.line, rowDir(rtl)]}>
          {inventory ? (
            <ProductThumbnail
              inventory={inventory}
              id={product.id}
              detail
              onAdd={manage && !busy ? () => setEditor(product) : undefined}
            />
          ) : (
            <SamplePack sku={product.sku} />
          )}
          <View style={s.grow}>
            <Text style={[s.title, local.heroText, dir]}>
              {inventory ? copy[level] : inventoryPreviewCopy[getLocale()].preview}
            </Text>
            <Text
              style={[
                typography.display,
                local.heroText,
                dir,
                product.on_hand_milli <= 0 && local.heroShortage,
              ]}
            >
              {units(product)}
            </Text>
          </View>
        </View>
        {value && (
          <Text style={[s.body, local.heroText, dir]}>
            {reports.value +
              "  " +
              (value.valueMinor === null
                ? "—"
                : ltrIsolate(
                    formatTransactionAmount(value.valueMinor) +
                      " " +
                      getCurrencyLabel(value.currency),
                  ))}
          </Text>
        )}
        {!!(product.sku || product.category) && (
          <Text style={[s.hint, local.heroMetadata, dir]}>
            {[product.sku, product.category].filter(Boolean).join(" · ")}
          </Text>
        )}
      </View>
      {showTrade && (
        <View style={[local.actions, rowDir(rtl)]}>
          {(["purchase", "sale"] as const).map((kind) => {
            const label = kind === "purchase" ? copy.buy : copy.sell;
            const icon = kind === "purchase" ? "arrow-down" : "arrow-up";
            return (
              <View style={local.action} key={kind}>
                <Button
                  label={label}
                  accessibilityLabel={lockedLabel(label, tradeLocked)}
                  icon={tradeLocked ? "lock-closed-outline" : icon}
                  variant={kind === "purchase" ? "secondary" : "primary"}
                  disabled={busy}
                  onPress={inventory && canTrade ? () => setTrade(kind) : requestUpgrade}
                />
              </View>
            );
          })}
        </View>
      )}
      <Text style={[s.body, dir]}>{copy.lowLevel + "  " + units(product, product.low_milli)}</Text>
      <PriceLabels product={product} />
      {!!sync && <Text style={[s.hint, dir, problem && local.red]}>{sync}</Text>}
      <View style={[local.historyHeading, rowDir(rtl)]}>
        <Text style={[s.title, dir]}>{copy.history}</Text>
        {hasHistory && (
          <View style={[local.links, rowDir(rtl)]}>
            {(["in", "out"] as const).map((key) => (
              <Pressable
                accessibilityRole="button"
                onPress={() => openReport(key)}
                key={key}
                testID={"product-report-" + key}
                style={({ pressed }) => [local.detailLink, rowDir(rtl), pressed && s.pressed]}
              >
                <Ionicons
                  name={key === "in" ? "arrow-down" : "arrow-up"}
                  color={key === "in" ? colors.collectText : colors.payText}
                  size={15}
                />
                <Text style={s.hint}>{reports[key]}</Text>
              </Pressable>
            ))}
          </View>
        )}
      </View>
    </View>
  );
  return (
    <ProtectedModal
      sheet={busy || question ? "locked" : "dismissible"}
      visible
      animationType={reduced ? "none" : "slide"}
      onRequestClose={dismiss}
    >
      <SheetSurface fullScreen style={s.page}>
        <ScreenHeader
          title={product.name}
          isRTL={rtl}
          onBack={dismiss}
          backDisabled={busy}
          trailing={
            inventory ? (
              <View style={rowDir(rtl)}>
                {pinAction && (
                  <Pressable
                    testID="product-pin"
                    accessibilityRole="button"
                    accessibilityLabel={pinAction.pinned ? copy.unpin : copy.pin}
                    accessibilityState={{ disabled: busy || pinAction.busy, busy: pinAction.busy }}
                    disabled={busy || pinAction.busy}
                    onPress={pinAction.run}
                    style={({ pressed }) => [local.headerAction, pressed && s.pressed]}
                  >
                    <Ionicons
                      name={pinAction.pinned ? "pin" : "pin-outline"}
                      size={22}
                      color={busy || pinAction.busy ? colors.textSubtle : colors.textEmphasis}
                    />
                  </Pressable>
                )}
                <Pressable
                  testID="product-refresh"
                  accessibilityRole="button"
                  accessibilityLabel={t("diagnostics.refresh")}
                  accessibilityState={{
                    disabled: busy || inventory.refreshing,
                    busy: inventory.refreshing,
                  }}
                  disabled={busy || inventory.refreshing}
                  onPress={() => {
                    const latest = current.current;
                    if (!saving.current && latest?.isCurrent() && !latest.refreshing)
                      void latest.refresh();
                  }}
                  style={({ pressed }) => [local.headerAction, pressed && s.pressed]}
                >
                  {inventory.refreshing ? (
                    <LoadingIndicator size={18} decorative />
                  ) : (
                    <Ionicons
                      name="refresh-outline"
                      size={22}
                      color={busy ? colors.textSubtle : colors.textEmphasis}
                    />
                  )}
                </Pressable>
              </View>
            ) : undefined
          }
        />
        {pinAction?.failed && (
          <Text style={[s.warn, dir, local.pinError]} accessibilityLiveRegion="polite">
            {copy.pinFailed}
          </Text>
        )}
        <View style={s.grow}>
          <SheetFlatList
            {...lines.scroll}
            ref={lines.list}
            style={s.grow}
            data={history}
            keyExtractor={(m) => m.kind + ":" + m.id}
            ListHeaderComponent={header}
            contentContainerStyle={s.form}
            // Pulling down at the top dismisses this sheet. A native refresh
            // control would compete for that drag; refresh is in the header.
            ListEmptyComponent={
              <Text style={[s.hint, dir]}>{copy.opening + "  " + units(product, 0)}</Text>
            }
            renderItem={({ item, index }) => {
              const key = item.kind + ":" + item.id;
              const open = !!inventory && lines.opened.has(key);
              return (
                <StockLine
                  movement={item}
                  closing={balances[index]}
                  product={product}
                  status={statusText(item.status, inventory?.onlineAccount ?? false)}
                  opens={!!inventory}
                  open={open}
                  onPress={() => lines.toggle(key)}
                  onShown={(line) => lines.shown(key, index, line)}
                  details={
                    open && inventory ? (
                      <StockLineDetails
                        movement={item}
                        product={product}
                        inventory={inventory}
                        short={tooLittle(item)}
                        outcome={outcomeOf(item.id)}
                        busy={acting === item.id}
                        disabled={busy || !!acting}
                        manage={inventory.canManage}
                        manageLocked={manageLocked}
                        upgradeLabel={inventoryPreviewCopy[getLocale()].upgrade}
                        actions={lineActions}
                        isScrolling={lines.isScrolling}
                      />
                    ) : null
                  }
                />
              );
            }}
          />
          {/* A message of the page behind would lie under this sheet. */}
          <ToastHost bottom={space.md} />
        </View>
        {(showManage || showBill || problem || onlyLooking) && (
          <View style={local.footer} testID="product-footer">
            {!!failed && (
              <Text accessibilityLiveRegion="polite" style={[s.warn, dir]}>
                {failed}
              </Text>
            )}
            {onlyLooking && (
              <Text style={[s.hint, dir]}>
                {editText("whyView", { owner: editText("ownerWord") })}
              </Text>
            )}
            {problem && inventory?.canManage && (
              <Button
                variant="secondary"
                label={copy.review}
                icon="alert-circle-outline"
                fullWidth
                onPress={() => setReview(true)}
              />
            )}
            {(showAdjust || showBill) && (
              <View style={[local.actions, rowDir(rtl)]}>
                {showAdjust && (
                  <View style={local.action}>
                    <Button
                      label={copy.adjust}
                      accessibilityLabel={lockedLabel(copy.adjust, manageLocked)}
                      icon={manageLocked ? "lock-closed-outline" : "swap-vertical-outline"}
                      variant="secondary"
                      disabled={busy}
                      onPress={inventory && manage ? () => setAdjust(true) : requestUpgrade}
                    />
                  </View>
                )}
                {showBill && (
                  <View style={local.action}>
                    <Button
                      variant="secondary"
                      label={billBookCopy[getLocale()].create}
                      accessibilityLabel={lockedLabel(billBookCopy[getLocale()].create, tradeLocked)}
                      icon={tradeLocked ? "lock-closed-outline" : "receipt-outline"}
                      disabled={busy}
                      onPress={
                        inventory && canBill ? () => setBillProduct(product) : requestUpgrade
                      }
                    />
                  </View>
                )}
              </View>
            )}
            {showManage && (
              <RecordActions
                testID="product-actions"
                place="inside"
                start={barButton(editText("edit"), "create-outline", () => setEditor(product))}
                end={listButton}
              />
            )}
          </View>
        )}
        {trade && canTrade && inventory && (
          <InventoryTrade
            kind={trade}
            product={product}
            inventory={inventory}
            close={() => setTrade(null)}
          />
        )}
        {billProduct && canBill && inventory?.vaultId && (
          <BillEditor
            book={inventory.book}
            vault={inventory.vaultId}
            initialProduct={billProduct}
            close={(id) => {
              setBillProduct(null);
              if (id && current.current?.isCurrent() && current.current.canAccessTransactions) {
                close();
                router.push({ pathname: "/bill-book", params: { id } });
              }
            }}
          />
        )}
        {inventory && manage && editor && (
          <ProductEditor inventory={inventory} original={editor} close={() => setEditor(null)} />
        )}
        {inventory && manage && !product.archived && adjust && (
          <Adjust inventory={inventory} product={product} close={() => setAdjust(false)} />
        )}
        {inventory && transaction && (
          <TransactionEditor
            book={{
              ...inventory.book,
              // The line leaves the stock history, so a message says that it worked.
              remove: async (row: BookTransaction) => {
                const id = await inventory.book.remove(row);
                const amount = amountText(row.amount_minor, row.currency);
                sayDeleted({ text: editText("deleted", { amount }) });
                return id;
              },
            }}
            original={transaction}
            currency={transaction.currency}
            enabled={
              (inventory.vaultId && seenCurrencies(inventory.vaultId)) || [transaction.currency]
            }
            close={() => setTransaction(null)}
          />
        )}
        {inventory && review && (
          <Review
            inventory={inventory}
            rows={inventory.records.filter(stockProblem)}
            close={() => setReview(false)}
          />
        )}
        <RecordQuestion
          question={question?.asked ?? null}
          onKeep={() => setQuestion(null)}
          onConfirm={() => {
            setQuestion(null);
            if (!question) return;
            if ("remove" in question) void setListed(question.remove, false);
            else void undo(question.undo);
          }}
        />
        {children}
      </SheetSurface>
    </ProtectedModal>
  );
}

function PriceLabels({ product }: { product: Extract<InventoryRecord, { kind: "product" }> }) {
  const dir = textDir(useIsRTL());
  const copy = inventoryCopy[getLocale()];
  const label = (value: number) =>
    value
      ? ltrIsolate(formatTransactionAmount(value) + " " + getCurrencyLabel(product.currency))
      : "—";
  return (
    <>
      <Text style={[s.body, dir]}>{copy.salePrice + "  " + label(product.price_minor)}</Text>
      <Text style={[s.body, dir]}>{copy.costPrice + "  " + label(product.cost_minor)}</Text>
    </>
  );
}

export function Adjust({
  product,
  inventory,
  close,
}: {
  product: Product;
  inventory: Inventory;
  close: () => void;
}) {
  const copy = inventoryCopy[getLocale()];
  const rtl = useIsRTL(),
    dir = textDir(rtl);
  const reduced = useSheetMotionPreference();
  const [incoming, setIncoming] = useState(true);
  const calendar = useCalendar();
  const [initialDay] = useState(() => Date.now());
  const [day, setDay] = useState(initialDay);
  const [showCalendar, setShowCalendar] = useState(false);
  const typingDate = useRef(false);
  const [quantity, setQuantity] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false),
    saving = useRef(false);
  const [error, setError] = useState("");
  const { sheet, dismiss, dialog } = useDraftDismissal(
    !!quantity || !!reason || !incoming || transactionDay(day) !== transactionDay(initialDay),
    busy,
    close,
  );
  const leave = () => {
    if (!saving.current) dismiss();
  };
  const qty = parseQuantity(quantity);
  const delta = (qty ?? 0) * (incoming ? 1 : -1);
  const after = product.on_hand_milli + delta;
  const save = async () => {
    if (!inventory.canManage || saving.current || product.archived) return;
    if (typingDate.current) {
      Keyboard.dismiss();
      return setError(t("person.date.typeFinish"));
    }
    if (!qty) return setError(copy.invalidQty);
    if (!reason.trim() || Array.from(reason.trim()).length > 250) return setError(copy.needReason);
    saving.current = true;
    setBusy(true);
    Keyboard.dismiss();
    try {
      await inventory.adjust({
        product_id: product.id,
        delta_milli: delta,
        note: reason.trim(),
        date: transactionDay(day),
      });
      close();
    } catch {
      setError(copy.saveFailed);
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };
  const saveAction = {
    label: t("entry.save"),
    loading: busy,
    disabled: product.archived || !inventory.canManage,
    onPress: save,
  };
  return (
    <ProtectedModal
      sheet={sheet}
      visible
      animationType={reduced ? "none" : "slide"}
      onRequestClose={leave}
    >
      <SheetSurface fullScreen style={s.page}>
        <ScreenHeader title={copy.adjust} isRTL={rtl} onBack={leave} backDisabled={busy} />
        <SheetKeyboardAvoidingView
          style={s.grow}
          behavior={Platform.OS === "ios" ? "padding" : "height"}
          saveAction={saveAction}
        >
          <SheetScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.form}>
            <View style={[local.stack, s.gap]}>
              <ProductLabel product={product} inventory={inventory} />
              <Text style={[s.hint, dir]}>{copy.changeHint}</Text>
              <View style={[s.line, rowDir(rtl)]}>
                {[true, false].map((input) => (
                  <View key={String(input)} style={s.grow}>
                    <Button
                      variant={input === incoming ? "primary" : "secondary"}
                      disabled={busy}
                      label={input ? copy.stockIn : copy.stockOut}
                      icon={input ? "add" : "remove"}
                      onPress={() => setIncoming(input)}
                    />
                  </View>
                ))}
              </View>
            </View>
            <FormField
              required
              label={copy.qty + " · " + product.unit}
              value={quantity}
              editable={!busy}
              style={LTR_INPUT}
              placeholder="0"
              keyboardType="decimal-pad"
              calculatorPrecision={3}
              onChangeText={(value) => {
                setQuantity(value);
                setError("");
              }}
            />
            <FormField
              required
              label={copy.reason}
              value={reason}
              editable={!busy}
              maxLength={500}
              placeholder={copy.reasonHint}
              onChangeText={(value) => {
                setReason(value);
                setError("");
              }}
            />
            <Button
              label={transactionCopy[getLocale()].date + "  " + formatDate(day)}
              icon="calendar-outline"
              variant="muted"
              disabled={busy}
              onPress={() => {
                Keyboard.dismiss();
                setShowCalendar(!showCalendar);
              }}
            />
            {showCalendar && (
              <CalendarDayPicker
                value={day}
                calendar={calendar}
                isRTL={rtl}
                minimum={new Date(1900, 0, 1).getTime()}
                disabled={busy}
                onChange={(value) => {
                  setDay(value);
                  setShowCalendar(false);
                }}
                onTyping={(typing) => {
                  typingDate.current = typing;
                  if (!typing) setError("");
                }}
              />
            )}
          </SheetScrollView>
          <EntrySaveBar>
            {!!qty && (
              <Text style={[s.title, dir, after < 0 && local.red]}>
                {copy.after + "  " + units(product, after)}
              </Text>
            )}
            {after < 0 && !!qty && <Text style={[s.warn, dir]}>{copy.negative}</Text>}
            {!!error && (
              <Text style={[s.warn, dir]} accessibilityLiveRegion="polite">
                {error}
              </Text>
            )}
            <Button {...saveAction} fullWidth />
          </EntrySaveBar>
        </SheetKeyboardAvoidingView>
        {dialog}
      </SheetSurface>
    </ProtectedModal>
  );
}

export function Review({
  inventory,
  rows,
  close,
}: {
  inventory: Inventory;
  rows: InventoryRow[];
  close: () => void;
}) {
  const copy = inventoryCopy[getLocale()],
    tx = transactionCopy[getLocale()];
  const rtl = useIsRTL(),
    dir = textDir(rtl);
  const reduced = useSheetMotionPreference();
  const [discard, setDiscard] = useState<InventoryRow | null>(null);
  const [editor, setEditor] = useState<Product | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false),
    saving = useRef(false);
  const resolve = async (row: InventoryRow, remove: boolean) => {
    if (saving.current) return;
    setDiscard(null);
    setBusy(true);
    saving.current = true;
    setFailed(false);
    try {
      if (remove) await inventory.discard(row);
      else await inventory.retry(row);
      if (rows.length === 1) close();
    } catch {
      setFailed(true);
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };
  return (
    <ProtectedModal
      sheet={busy ? "locked" : "dismissible"}
      visible
      animationType={reduced ? "none" : "slide"}
      onRequestClose={() => {
        if (!saving.current) close();
      }}
    >
      <SheetSurface fullScreen style={s.page}>
        <ScreenHeader title={copy.review} isRTL={rtl} onBack={close} backDisabled={busy} />
        {failed && (
          <View style={s.form}>
            <Text style={[s.warn, dir]}>{copy.saveFailed}</Text>
          </View>
        )}
        <SheetFlatList
          data={rows}
          keyExtractor={(row) => row.kind + row.id}
          contentContainerStyle={local.reviews}
          ListEmptyComponent={<Button label={t("common.back")} onPress={close} />}
          renderItem={({ item }) => {
            const product =
              item.kind === "product"
                ? inventory.products.find((p) => p.id === item.id)
                : undefined;
            const retry =
              item.status === "blocked" &&
              (item.kind === "private" || item.kind === "shared"
                ? item.revision
                  ? inventory.canManage
                  : inventory.canCreate
                : inventory.canManage);
            return (
              <View style={s.surface}>
                <Text style={[s.title, dir, local.red]}>
                  {item.status === "conflict" ? tx.conflict : tx.blocked}
                </Text>
                {item.server && (
                  <>
                    <Text style={[s.hint, dir]}>{tx.server}</Text>
                    <RecordInfo row={item.server} inventory={inventory} />
                    <Text style={[s.hint, dir]}>{tx.onPhone}</Text>
                  </>
                )}
                <RecordInfo row={item} inventory={inventory} />
                {product && inventory.canManage && (
                  <Button label={copy.edit} onPress={() => setEditor(product)} disabled={busy} />
                )}
                {retry && (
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
                  disabled={busy}
                  onPress={() => setDiscard(item)}
                />
              </View>
            );
          }}
        />
        {editor && (
          <ProductEditor original={editor} inventory={inventory} close={() => setEditor(null)} />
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
      </SheetSurface>
    </ProtectedModal>
  );
}

function RecordInfo({ row, inventory }: { row: InventoryRecord; inventory: Inventory }) {
  const copy = inventoryCopy[getLocale()];
  const dir = textDir(useIsRTL());
  if (row.kind === "product")
    return (
      <>
        <Text style={[s.title, dir]}>
          {[row.name, row.sku, row.category, row.archived ? editText("removedList") : null]
            .filter(Boolean)
            .join(" · ")}
        </Text>
        <Text style={[s.body, dir]}>
          {copy.opening + " " + formatQuantity(row.opening_milli) + " " + row.unit}
        </Text>
        <Text style={[s.body, dir]}>
          {copy.lowLevel + " " + formatQuantity(row.low_milli) + " " + row.unit}
        </Text>
        <PriceLabels product={row} />
      </>
    );
  const lines =
    row.kind === "adjustment"
      ? [{ product_id: row.product_id, qty_milli: row.delta_milli }]
      : row.stock;
  return (
    <>
      <Text style={[s.title, dir]}>
        {copy[row.kind] + " · " + formatDate(transactionTime(row.date))}
      </Text>
      {row.kind === "adjustment" ? (
        <Text style={[s.body, dir]}>{row.note}</Text>
      ) : (
        <Text style={[s.hint, dir]}>
          {!lines.length ? copy.untracked : row.direction === "in" ? copy.stockIn : copy.stockOut}
        </Text>
      )}
      {lines.map((line) => {
        const item = inventory.products.find((p) => p.id === line.product_id);
        return (
          <Text key={line.product_id} style={[s.body, dir]}>
            {(item?.name ?? copy.missing) +
              " · " +
              (item ? units(item, line.qty_milli) : formatQuantity(line.qty_milli))}
          </Text>
        );
      })}
    </>
  );
}

const local = StyleSheet.create({
  statusContent: { flexGrow: 1, justifyContent: "center", paddingTop: space.lg },
  stack: { gap: space.md },
  valuation: {
    alignItems: "center",
    backgroundColor: colors.goldBlack,
    borderRadius: 20,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    gap: 4,
    minHeight: 118,
  },
  amounts: { gap: 5 },
  valueHeading: { alignItems: "center", gap: 4 },
  valueTitle: { ...typography.bodySm, flexShrink: 1, color: "#EBE9E4" },
  valueNumber: { ...typography.display, color: "#FFFFFF", fontVariant: ["tabular-nums"] },
  smallerAmount: { ...typography.heading },
  valueHint: { ...typography.bodySm, color: "#CBC7BD" },
  preview: { alignItems: "center", gap: 5 },
  previewLabel: { ...typography.bodySm, flexShrink: 1, color: colors.goldLight },
  links: { gap: space.sm, alignItems: "stretch" },
  link: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: space.sm,
    paddingHorizontal: space.xs,
    minHeight: TOUCH_MIN,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    borderRadius: radius.md,
    gap: 4,
  },
  linkTitle: { ...typography.bodySm, color: colors.textDefault, textAlign: "center" },
  sort: {
    width: TOUCH_MIN,
    minHeight: TOUCH_MIN,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radius.md,
    backgroundColor: colors.bgMuted,
  },
  orders: { flexWrap: "wrap", gap: 6 },
  order: {
    minHeight: TOUCH_MIN,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.bgMuted,
  },
  historyHeading: {
    alignItems: "center",
    justifyContent: "space-between",
    flexWrap: "wrap",
    paddingTop: space.sm,
  },
  detailLink: { minHeight: TOUCH_MIN, alignItems: "center", gap: 3 },
  headerAction: {
    width: TOUCH_MIN,
    height: TOUCH_MIN,
    alignItems: "center",
    justifyContent: "center",
  },
  pinError: { paddingHorizontal: space.lg, paddingTop: space.sm },
  hero: {
    borderWidth: 1,
    borderRadius: radius.lg,
    overflow: "hidden",
    padding: space.lg,
    gap: space.xs,
  },
  heroText: { color: colors.textInverted },
  heroMetadata: { color: "#D4D4D4" },
  heroShortage: { color: "#FF8580" },
  vertical: { flexDirection: "column" },
  wide: { justifyContent: "space-between", gap: space.md },
  filterBar: { gap: 2, backgroundColor: colors.bgMuted, borderRadius: radius.md, padding: 3 },
  summary: {
    minHeight: TOUCH_MIN - 4,
    paddingHorizontal: 3,
    paddingVertical: 5,
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    borderRadius: radius.md - 2,
  },
  filterText: { ...typography.bodySm, color: colors.textDefault, flexShrink: 1 },
  chosen: { color: colors.textInverted },
  count: { ...typography.caption, color: colors.textSubtle },
  center: { textAlign: "center" },
  archived: { minHeight: TOUCH_MIN, alignItems: "center", gap: space.sm },
  red: { color: colors.payText },
  footer: {
    paddingHorizontal: space.xl,
    paddingVertical: 10,
    gap: space.sm,
    backgroundColor: colors.bgDefault,
    borderTopWidth: 1,
    borderTopColor: colors.borderSubtle,
  },
  actions: { gap: space.sm, flexWrap: "wrap" },
  action: { flex: 1, minWidth: 125 },
  reviews: { padding: space.lg, gap: space.lg },
});
