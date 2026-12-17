import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ActivityIndicator,
  FlatList,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { BalanceCardGlass } from "./BalanceCardGlass";
import { Button } from "./Button";
import { ConfirmDialog } from "./ConfirmDialog";
import { EmptyState } from "./EmptyState";
import { FormField, LTR_INPUT } from "./FormField";
import {
  inventoryStyles as s,
  ProductEditor,
  ProductLabel,
  ProductSearch,
  units,
  type Inventory,
} from "./InventoryControls";
import { FLOATING_ADD_CLEARANCE, FloatingAddButton } from "./NewBillButton";
import { ProtectedModal } from "./ProtectedModal";
import { SearchKeyboardFrame } from "./SearchKeyboardMotion";
import { ScreenHeader } from "./SettingsScreen";
import { useSheetMotionPreference } from "./SheetBackdrop";
import { SheetSurface } from "./SheetSurface";
import { billNumber } from "../lib/bill-book";
import { billBookCopy } from "../lib/bill-book-copy";
import { colors } from "../lib/colors";
import { ltrIsolate, rowDir, textDir, useIsRTL } from "../lib/direction";
import { formatDate } from "../lib/format";
import { getLocale, t } from "../lib/i18n";
import { useInventory } from "../lib/inventory";
import { usePro } from "../lib/pro";
import { inventoryCopy, inventoryPreviewCopy } from "../lib/inventory-copy";
import { inventoryPreview } from "../lib/inventory-preview";
import {
  formatQuantity,
  parseQuantity,
  type InventoryRecord,
  type InventoryRow,
  type Movement,
  type Product,
} from "../lib/inventory-model";
import { productSearch, stockLevel, stockProblem } from "../lib/inventory-view";
import { radius, space, TOUCH_MIN, typography } from "../lib/tokens";
import { transactionCopy } from "../lib/transaction-copy";
import { formatTransactionAmount, transactionDay, transactionTime } from "../lib/transaction-view";

type Filter = "active" | "low" | "out" | "archived";

function statusText(status: InventoryRow["status"], online: boolean) {
  const tx = transactionCopy[getLocale()];
  if (status === "saved") return null;
  return status === "pending" && !online ? tx.local : tx[status];
}

type InventoryPageProps = { header: ReactNode; bottomClearance: number };

export function InventoryPage(props: InventoryPageProps) {
  const gold = usePro();
  if (!gold.ready)
    return (
      <View style={s.page}>
        {props.header}
        <ActivityIndicator style={s.grow} color={colors.textDefault} />
      </View>
    );
  // Only the paid branch mounts the live data hook. Changing membership
  // unmounts any open editor, product sheet or sample prompt with its source.
  return gold.active ? (
    <LiveInventory key={gold.account} {...props} />
  ) : (
    <InventoryBook key={gold.account} {...props} />
  );
}

function LiveInventory(props: InventoryPageProps) {
  const inventory = useInventory();
  return <InventoryBook {...props} inventory={inventory} />;
}

function InventoryBook({
  header,
  bottomClearance,
  inventory,
}: InventoryPageProps & { inventory?: Inventory }) {
  const rtl = useIsRTL();
  const copy = inventoryCopy[getLocale()];
  return (
    <View style={s.page}>
      {header}
      {inventory && (inventory.unavailable || (inventory.failed && !inventory.ready)) ? (
        <View style={[s.grow, { paddingBottom: bottomClearance }]}>
          <EmptyState
            title={inventory.unavailable ? copy.unavailable : copy.failed}
            isRTL={rtl}
            action={
              <Button
                label={t("common.retry")}
                loading={inventory.refreshing}
                onPress={inventory.refresh}
              />
            }
          />
        </View>
      ) : !inventory || (inventory.ready && inventory.vaultId) ? (
        <SearchKeyboardFrame style={s.grow} avoidAndroidKeyboard>
          <View style={s.grow}>
            <Catalog
              key={inventory?.vaultId ?? "preview"}
              inventory={inventory}
              bottomClearance={bottomClearance}
            />
          </View>
        </SearchKeyboardFrame>
      ) : (
        <ActivityIndicator style={s.grow} color={colors.textDefault} />
      )}
    </View>
  );
}

function Catalog({
  inventory,
  bottomClearance,
}: {
  inventory?: Inventory;
  bottomClearance: number;
}) {
  const locale = getLocale();
  const preview = inventoryPreviewCopy[locale];
  const { products, movements } = useMemo(
    () => inventory ?? inventoryPreview(locale),
    [inventory, locale],
  );
  const records = inventory?.records ?? [];
  const canManage = inventory?.canManage ?? false;
  const showAdd = !inventory || canManage;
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
  const [review, setReview] = useState(false);
  const { fontScale } = useWindowDimensions();
  const list = useRef<FlatList<Product>>(null);
  const focusList = () => list.current?.scrollToOffset({ offset: 0, animated: false });
  const select = (value: Filter) => {
    setFilter(value);
    focusList();
  };
  const active = products.find((p) => p.id === open);
  const groups = useMemo(() => {
    const rows: Record<Filter, Product[]> = { active: [], low: [], out: [], archived: [] };
    for (const item of [...products].sort((a, b) => a.name.localeCompare(b.name))) {
      if (item.archived) rows.archived.push(item);
      else {
        rows.active.push(item);
        if (item.on_hand_milli <= 0) rows.out.push(item);
        else if (item.on_hand_milli <= item.low_milli) rows.low.push(item);
      }
    }
    return rows;
  }, [products]);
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
  // Present inside the current native sheet when a product is open. Cancel
  // leaves the selected filter, search and product exactly as they were.
  const prompt = !inventory && (
    <ConfirmDialog
      visible={upgrade}
      title={preview.title}
      description={preview.message}
      confirmLabel={preview.upgrade}
      cancelLabel={preview.cancel}
      stacked
      onCancel={() => setUpgrade(false)}
      onConfirm={() => {
        setUpgrade(false);
        setOpen(null);
        router.push("/pro");
      }}
    />
  );
  const header = (
    <View style={local.stack}>
      {!inventory && (
        <View testID="inventory-preview" style={[local.preview, rowDir(rtl)]}>
          <Ionicons name="cube-outline" size={22} color={colors.textSubtle} />
          <View style={s.grow}>
            <Text style={[s.title, dir]}>{preview.preview}</Text>
            <Text style={[s.hint, dir]}>{preview.hint}</Text>
          </View>
        </View>
      )}
      {waiting && (
        <Text style={[s.hint, dir, local.center]}>
          {inventory?.onlineAccount ? tx.pending : tx.local}
        </Text>
      )}
      {inventory?.failed && <Text style={[s.warn, dir]}>{tx.syncFailed}</Text>}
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
          <View style={[local.card, rowDir(rtl), fontScale > 1.3 && local.vertical]}>
            <BalanceCardGlass />
            {(["active", "low", "out"] as const).map((key) => (
              <Pressable
                key={key}
                accessibilityRole="button"
                accessibilityState={{ selected: key === filter }}
                onPress={() => select(key)}
                style={({ pressed }) => [
                  local.summary,
                  fontScale > 1.3 ? [local.wide, rowDir(rtl)] : s.grow,
                  filter === key && local.highlight,
                  pressed && s.pressed,
                ]}
              >
                <Text
                  style={[local.number, key !== "active" && groups[key].length > 0 && local.red]}
                >
                  {groups[key].length}
                </Text>
                <Text style={[s.body, local.center, filter === key && local.chosen]}>
                  {copy[key]}
                </Text>
              </Pressable>
            ))}
          </View>
          <ProductSearch
            value={query}
            set={(value) => {
              setQuery(value);
              focusList();
            }}
          />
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
                  {copy.archived} · {groups.archived.length}
                </Text>
              </Pressable>
            </View>
          )}
        </>
      )}
    </View>
  );
  const listClearance = bottomClearance + (showAdd ? FLOATING_ADD_CLEARANCE : 0);
  return (
    <>
      <FlatList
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
              subtitle={canManage ? copy.intro : copy.readOnly}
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
            onPress={() => {
              Keyboard.dismiss();
              setOpen(item.id);
            }}
            style={({ pressed }) => [s.row, rowDir(rtl), pressed && s.pressed]}
          >
            <ProductLabel product={item} online={inventory?.onlineAccount ?? false} />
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
          bottomClearance={bottomClearance}
          onPress={() => {
            Keyboard.dismiss();
            if (inventory) setCreate(true);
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
          movements={movements}
          requestUpgrade={() => setUpgrade(true)}
          close={() => setOpen(null)}
        >
          {prompt}
        </ProductDetails>
      ) : (
        prompt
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
  movements,
  requestUpgrade,
  children,
  close,
}: {
  product: Product;
  inventory?: Inventory;
  movements: Movement[];
  requestUpgrade: () => void;
  children: ReactNode;
  close: () => void;
}) {
  const router = useRouter();
  const copy = inventoryCopy[getLocale()];
  const rtl = useIsRTL(),
    dir = textDir(rtl);
  const reduced = useSheetMotionPreference();
  const [editor, setEditor] = useState<Product | null>(null);
  const [adjust, setAdjust] = useState(false);
  const [archive, setArchive] = useState<Product | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const history = useMemo(
    () => movements.filter((m) => m.product_id === product.id),
    [movements, product.id],
  );
  const current = useRef(inventory);
  current.current = inventory;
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
  const action = product.archived ? copy.restore : copy.archive;
  const archiveAction = async () => {
    if (!inventory || !archive || saving.current || !manage) return;
    saving.current = true;
    setBusy(true);
    setArchive(null);
    setFailed(false);
    try {
      await inventory.saveProduct({ ...archive, archived: !archive.archived }, archive);
      close();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
      saving.current = false;
    }
  };
  const sync = statusText(product.status, inventory?.onlineAccount ?? false);
  const header = (
    <View style={local.stack}>
      <View style={[local.card, local.hero]}>
        <BalanceCardGlass tone={product.on_hand_milli <= 0 ? "pay" : "collect"} />
        <Text style={[s.title, dir]}>
          {inventory ? product.name : inventoryPreviewCopy[getLocale()].preview}
        </Text>
        <Text
          style={[typography.display, dir, product.on_hand_milli <= 0 ? local.red : local.green]}
        >
          {units(product)}
        </Text>
        <Text style={[s.body, dir]}>{copy[level]}</Text>
        {!!(product.sku || product.category) && (
          <Text style={[s.hint, dir]}>
            {[product.sku, product.category].filter(Boolean).join(" · ")}
          </Text>
        )}
      </View>
      <Text style={[s.body, dir]}>{copy.lowLevel + "  " + units(product, product.low_milli)}</Text>
      <PriceLabels product={product} />
      {!!sync && <Text style={[s.hint, dir, stockProblem(product) && local.red]}>{sync}</Text>}
      {manage && (
        <View style={[local.actions, rowDir(rtl)]}>
          {!product.archived && (
            <View style={local.action}>
              <Button
                label={copy.adjust}
                disabled={busy}
                onPress={inventory ? () => setAdjust(true) : requestUpgrade}
              />
            </View>
          )}
          <View style={local.action}>
            <Button
              label={copy.edit}
              disabled={busy}
              variant="secondary"
              onPress={inventory ? () => setEditor(product) : requestUpgrade}
            />
          </View>
        </View>
      )}
      {failed && <Text style={[s.warn, dir]}>{copy.saveFailed}</Text>}
      {manage && (
        <Button
          variant="muted"
          label={action}
          disabled={busy}
          icon={product.archived ? "refresh-outline" : "archive-outline"}
          onPress={inventory ? () => setArchive(product) : requestUpgrade}
        />
      )}
      <Text style={[s.title, dir]}>{copy.history}</Text>
    </View>
  );
  return (
    <ProtectedModal
      visible
      animationType={reduced ? "none" : "slide"}
      onRequestClose={() => {
        if (!saving.current) close();
      }}
    >
      <SheetSurface fullScreen style={s.page}>
        <ScreenHeader title={product.name} isRTL={rtl} onBack={close} backDisabled={busy} />
        <FlatList
          data={history}
          keyExtractor={(m) => m.kind + ":" + m.id}
          ListHeaderComponent={header}
          contentContainerStyle={s.form}
          onRefresh={inventory?.refresh}
          refreshing={inventory?.refreshing}
          ListEmptyComponent={
            <Text style={[s.hint, dir]}>{copy.opening + "  " + units(product, 0)}</Text>
          }
          renderItem={({ item }) => (
            <MovementRow
              movement={item}
              product={product}
              online={inventory?.onlineAccount ?? false}
              openBill={
                item.bill && inventory?.canAccessTransactions && !busy
                  ? () => openBill(item)
                  : undefined
              }
            />
          )}
        />
        {inventory && editor && (
          <ProductEditor inventory={inventory} original={editor} close={() => setEditor(null)} />
        )}
        {inventory && adjust && (
          <Adjust inventory={inventory} product={product} close={() => setAdjust(false)} />
        )}
        {inventory ? (
          <ConfirmDialog
            visible={!!archive}
            title={action}
            description={product.archived ? product.name : copy.archiveHint}
            confirmLabel={action}
            destructive={!product.archived}
            onCancel={() => setArchive(null)}
            onConfirm={archiveAction}
          />
        ) : (
          children
        )}
      </SheetSurface>
    </ProtectedModal>
  );
}

function PriceLabels({ product }: { product: Extract<InventoryRecord, { kind: "product" }> }) {
  const dir = textDir(useIsRTL());
  const copy = inventoryCopy[getLocale()];
  const label = (value: number) =>
    value ? ltrIsolate(formatTransactionAmount(value) + " " + product.currency) : "—";
  return (
    <>
      <Text style={[s.body, dir]}>{copy.salePrice + "  " + label(product.price_minor)}</Text>
      <Text style={[s.body, dir]}>{copy.costPrice + "  " + label(product.cost_minor)}</Text>
    </>
  );
}

function MovementRow({
  movement: m,
  product,
  online,
  openBill,
}: {
  movement: Movement;
  product: Product;
  online: boolean;
  openBill?: () => void;
}) {
  const copy = inventoryCopy[getLocale()],
    tx = transactionCopy[getLocale()];
  const rtl = useIsRTL(),
    dir = textDir(rtl);
  const desc = m.kind === "sale" || m.kind === "purchase" ? tx[m.kind] : copy[m.kind];
  const incoming = m.delta_milli > 0;
  const status = statusText(m.status, online);
  const content = (
    <View style={[s.row, rowDir(rtl)]}>
      <Ionicons
        name={incoming ? "arrow-down-circle-outline" : "arrow-up-circle-outline"}
        size={22}
        color={incoming ? colors.collectText : colors.payText}
      />
      <View style={s.grow}>
        <Text style={[s.title, dir]}>
          {openBill
            ? billBookCopy[getLocale()].bill + " " + ltrIsolate("#" + billNumber(m.id))
            : desc}
        </Text>
        {m.date !== "" && <Text style={[s.hint, dir]}>{formatDate(transactionTime(m.date))}</Text>}
        {!!m.note && <Text style={[s.body, dir]}>{m.note}</Text>}
        {!!status && <Text style={[s.hint, dir]}>{status}</Text>}
      </View>
      <Text style={[s.title, local.delta, textDir(!rtl), incoming ? local.green : local.red]}>
        {ltrIsolate((incoming ? "+" : "") + formatQuantity(m.delta_milli)) + " " + product.unit}
      </Text>
      {openBill && (
        <Ionicons
          name={rtl ? "chevron-back" : "chevron-forward"}
          size={17}
          color={colors.textSubtle}
        />
      )}
    </View>
  );
  return openBill ? (
    <Pressable
      accessibilityRole="button"
      onPress={openBill}
      style={({ pressed }) => pressed && s.pressed}
    >
      {content}
    </Pressable>
  ) : (
    content
  );
}

function Adjust({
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
  const [quantity, setQuantity] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false),
    saving = useRef(false);
  const [error, setError] = useState("");
  const qty = parseQuantity(quantity);
  const delta = (qty ?? 0) * (incoming ? 1 : -1);
  const after = product.on_hand_milli + delta;
  const save = async () => {
    if (!inventory.canManage || saving.current || product.archived) return;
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
        date: transactionDay(Date.now()),
      });
      close();
    } catch {
      setError(copy.saveFailed);
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };
  return (
    <ProtectedModal
      visible
      animationType={reduced ? "none" : "slide"}
      onRequestClose={() => {
        if (!saving.current) close();
      }}
    >
      <SheetSurface fullScreen style={s.page}>
        <ScreenHeader title={copy.adjust} isRTL={rtl} onBack={close} backDisabled={busy} />
        <KeyboardAvoidingView
          style={s.grow}
          behavior={Platform.OS === "ios" ? "padding" : "height"}
        >
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.form}>
            <View style={[local.stack, s.gap]}>
              <ProductLabel product={product} online={inventory.onlineAccount} />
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
          </ScrollView>
          <View style={s.footer}>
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
            <Button
              loading={busy}
              disabled={product.archived || !inventory.canManage}
              fullWidth
              size="hero"
              onPress={save}
              label={t("entry.save")}
            />
          </View>
        </KeyboardAvoidingView>
      </SheetSurface>
    </ProtectedModal>
  );
}

function Review({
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
        <FlatList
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
          {[row.name, row.sku, row.category, row.archived ? copy.archived : null]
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
  stack: { gap: space.md },
  preview: { alignItems: "center", gap: space.md, paddingHorizontal: space.xs },
  card: {
    borderWidth: 1,
    borderColor: colors.borderBalanceGlass,
    borderRadius: radius.lg,
    overflow: "hidden",
    backgroundColor: colors.bgBalanceGlass,
    padding: space.sm,
  },
  hero: { padding: space.lg, gap: space.xs },
  vertical: { flexDirection: "column" },
  wide: { justifyContent: "space-between", gap: space.md },
  summary: {
    minHeight: TOUCH_MIN,
    paddingHorizontal: space.xs,
    paddingVertical: space.sm,
    alignItems: "center",
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: "transparent",
  },
  highlight: { backgroundColor: colors.bgDefault, borderColor: colors.borderDefault },
  chosen: { ...typography.labelBold },
  number: { ...typography.heading, color: colors.textEmphasis },
  center: { textAlign: "center" },
  archived: { minHeight: TOUCH_MIN, alignItems: "center", gap: space.sm },
  delta: { maxWidth: "43%" },
  green: { color: colors.collectText },
  red: { color: colors.payText },
  actions: { gap: space.sm, flexWrap: "wrap" },
  action: { flex: 1, minWidth: 125 },
  reviews: { padding: space.lg, gap: space.lg },
});
