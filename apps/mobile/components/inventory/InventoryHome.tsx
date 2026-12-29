// The Inventory tab: selling and the goods. Which sheet is open is decided here and
// nowhere else, because a product can be sold, bought, corrected and changed from both
// lists, from the menu that holding opens, and from its own page.
import { useIsFocused, useRouter } from "expo-router";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Keyboard, ScrollView, StyleSheet, View } from "react-native";
import { billBookCopy } from "../../lib/bill-book-copy";
import { removeProductQuestion } from "../../lib/book-questions";
import { sayDeleted } from "../../lib/deletions";
import { bidiIsolate } from "../../lib/direction";
import { editText } from "../../lib/edit-text";
import { goldCheckoutRoute } from "../../lib/gold-checkout-intent";
import { t } from "../../lib/i18n";
import { useInventory } from "../../lib/inventory";
import { inventoryCopy, inventoryPreviewCopy } from "../../lib/inventory-copy";
import type { Product } from "../../lib/inventory-model";
import { outputInventoryReport } from "../../lib/inventory-output";
import { inventoryPreview } from "../../lib/inventory-preview";
import type { InventoryReportDocument, InventoryReportKind } from "../../lib/inventory-report";
import { stockProblem } from "../../lib/inventory-view";
import { getAccountIdSync, isSessionEnded, onAccountIdentityChanged } from "../../lib/db-tx";
import { usePro } from "../../lib/pro";
import { bringProductBack } from "../../lib/product-list";
import { productRights } from "../../lib/product-rights";
import { isMetal } from "../../lib/receipt-method";
import { stockCopy } from "../../lib/stock-copy";
import { say } from "../../lib/stock-text";
import { space } from "../../lib/tokens";
import { useInventoryTab } from "../../lib/use-inventory-tab";
import { useSale } from "../../lib/use-sale";
import { useStockPins } from "../../lib/use-stock-pins";
import { Button } from "../Button";
import { ConfirmDialog } from "../ConfirmDialog";
import { EmptyState } from "../EmptyState";
import type { DockScroll } from "../HomeTabBar";
import type { Inventory } from "../InventoryControls";
import { KeptTab } from "../KeptTab";
import { LoadingSkeleton } from "../LoadingSkeleton";
import { RecordQuestion } from "../RecordQuestion";
import { SearchKeyboardFrame } from "../SearchKeyboardMotion";
import { queuePendingToast } from "../Toast";
import { BillSheet } from "./BillSheet";
import { CorrectSheet } from "./CorrectSheet";
import { GoodsPane } from "./GoodsPane";
import { HistorySheet } from "./HistorySheet";
import { InventoryTabsBar } from "./InventoryTabsBar";
import { livePictures } from "./LivePicture";
import { p, useLocaleText, type Verb } from "./parts";
import { ProductForm } from "./ProductForm";
import { ProductMenu } from "./ProductMenu";
import { ProductSheet } from "./ProductSheet";
import { ReportSheet } from "./ReportSheet";
import { ReviewSheet } from "./ReviewSheet";
import { SellPane } from "./SellPane";
import { SizesSheet } from "./SizesSheet";
import { TradeSheet } from "./TradeSheet";

type PageProps = { header: ReactNode; bottomClearance: number; dockScroll?: DockScroll };

export function InventoryHome(props: PageProps) {
  const gold = usePro();
  // The session can end a render before the local book binding is cleared.
  const cached = useSyncExternalStore(onAccountIdentityChanged, getAccountIdSync);
  if (!gold.ready)
    return (
      <View style={p.page}>
        {props.header}
        <LoadingSkeleton variant="books" style={p.grow} />
      </View>
    );
  // Sign-out leaves the owner's book on this phone. Only a new local
  // installation should go straight to the example shop.
  return gold.account || isSessionEnded() ? (
    <LiveInventory
      key={gold.account ?? `signed-out:${cached}`}
      {...props}
      account={gold.account}
      offerGold={!!gold.account && !gold.active && (!gold.unavailable || !!gold.status)}
    />
  ) : (
    <Book {...props} account={null} />
  );
}

type BookProps = PageProps & { account: string | null; offerGold?: boolean };

function LiveInventory(props: BookProps) {
  const inventory = useInventory();
  const preview =
    props.offerGold && inventory.ready && !inventory.products.length && inventory.roleCanUse;
  return <Book {...props} inventory={preview ? undefined : inventory} vault={inventory.vaultId} />;
}

function Book({
  header,
  bottomClearance,
  dockScroll,
  inventory,
  offerGold,
  account,
  vault,
}: BookProps & { inventory?: Inventory; vault?: string | null }) {
  const { rtl, locale } = useLocaleText();
  const copy = inventoryCopy[locale];
  const problem =
    inventory &&
    !inventory.ready &&
    (!inventory.checking || inventory.offline) &&
    (inventory.offline || inventory.failed || inventory.unavailable);
  const offline = inventory?.offline;
  const denied = inventory?.unavailable && !inventory.failed;
  const scope = JSON.stringify([account, vault ?? null]);
  return (
    <View style={p.page}>
      {header}
      {problem ? (
        <ScrollView
          style={p.grow}
          contentContainerStyle={[s.state, { paddingBottom: bottomClearance + space.lg }]}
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
        <SearchKeyboardFrame style={p.grow} avoidAndroidKeyboard>
          <Shop
            key={scope}
            scope={scope}
            account={account}
            inventory={inventory}
            offerGold={offerGold}
            bottomClearance={bottomClearance}
            dockScroll={dockScroll}
          />
        </SearchKeyboardFrame>
      ) : (
        <LoadingSkeleton variant="books" style={p.grow} />
      )}
    </View>
  );
}

/** One thing at a time stands over the lists or over a product's page. */
type Task =
  | { kind: "add"; name?: string; sku?: string }
  | { kind: "review" | "bill" }
  | { kind: "sellOne" | "buy" | "correct" | "sizes" | "remove"; id: string }
  | { kind: "edit"; id: string; start?: "cost" };

const reports: readonly InventoryReportKind[] = ["value", "prices", "in", "out"];

/** Two native windows must not change places in one frame. */
const SHEET_GONE_MS = 280;

function Shop({
  scope,
  account,
  inventory,
  offerGold,
  bottomClearance,
  dockScroll,
}: {
  scope: string;
  account: string | null;
  inventory?: Inventory;
  offerGold?: boolean;
  bottomClearance: number;
  dockScroll?: DockScroll;
}) {
  const router = useRouter();
  const { rtl, locale } = useLocaleText();
  const copy = inventoryCopy[locale];
  const preview = inventoryPreviewCopy[locale];
  const { products, movements } = useMemo(
    () => inventory ?? inventoryPreview(locale),
    [inventory, locale],
  );
  const [tab, setTab] = useInventoryTab(scope);
  const { pins, toggle: togglePin } = useStockPins(account, inventory);
  const sale = useSale(inventory, account);

  const [open, setOpen] = useState<string | null>(null);
  const [history, setHistory] = useState<{ start?: string } | null>(null);
  const [held, setHeld] = useState<string | null>(null);
  const [task, setTask] = useState<Task | null>(null);
  const [added, setAdded] = useState<string>();
  const [report, setReport] = useState<InventoryReportKind | null>(null);
  const [upgrade, setUpgrade] = useState(false);

  // Gold is over or was never there: the buttons keep their place and lead to it.
  const manageLocked = !inventory || !!(offerGold && inventory.roleCanManage);
  const tradeLocked =
    !inventory ||
    !!(
      offerGold &&
      inventory.roleCanUse &&
      inventory.canAccessTransactions &&
      inventory.book.canCreate
    );
  /** This person's role doesn't sell, and Gold would not change that. */
  const noSelling =
    !!inventory && !tradeLocked && !(inventory.canAccessTransactions && inventory.canCreate);
  /** Every sale is written in the Daybook. Whoever may use the goods but doesn't have it
   *  is told that, not that they can only look. */
  const daybookMissing =
    !!inventory &&
    inventory.roleCanUse &&
    inventory.book.canCreate &&
    !inventory.canAccessTransactions;
  const signIn = isSessionEnded() ? () => router.push("/sign-in") : undefined;
  const rightsOf = (product: Product) =>
    productRights(product, {
      locked: { manage: manageLocked, trade: tradeLocked },
      canManage: inventory?.canManage ?? false,
      canCreate: inventory?.canCreate ?? false,
      canAccessTransactions: !inventory || inventory.canAccessTransactions,
    });
  const locked = (verb: Verb) => (verb === "correct" ? manageLocked : tradeLocked);
  const find = (id: string | null) =>
    id ? products.find((product) => product.id === id) : undefined;
  const active = find(open);
  const holding = find(held);
  const about = task && "id" in task ? find(task.id) : undefined;
  const pictureOf = useMemo(() => livePictures(inventory), [inventory]);
  const largePicture = useMemo(() => livePictures(inventory, true), [inventory]);

  // What is open must not outlive the product, the role or Gold.
  const allowed = !task
    ? true
    : task.kind === "add"
      ? !!inventory?.canManage
      : task.kind === "review" || task.kind === "bill"
        ? !!inventory && (task.kind === "review" || !(tradeLocked || noSelling))
        : !!about &&
          (task.kind === "buy" || task.kind === "sellOne"
            ? rightsOf(about).canTrade
            : rightsOf(about).canManage && (task.kind !== "correct" || !about.archived));
  const canUpgrade = manageLocked || tradeLocked;
  const seesHistory = !inventory || inventory.canAccessTransactions;
  const reportAllowed =
    !!report && (seesHistory || (report !== "in" && report !== "out")) && (!open || !!active);
  useEffect(() => {
    if (!allowed) setTask(null);
    if (!canUpgrade) setUpgrade(false);
    if (!reportAllowed) setReport(null);
    if (open && !active) {
      setOpen(null);
      setHistory(null);
    }
  }, [allowed, canUpgrade, reportAllowed, open, active]);

  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const later = (go: () => void) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(go, SHEET_GONE_MS);
  };
  const closeProduct = () => {
    setHistory(null);
    setOpen(null);
    setTask(null);
    setReport(null);
  };
  const show = (product: Product) => {
    Keyboard.dismiss();
    setOpen(product.id);
  };
  const begin = (kind: "buy" | "correct" | "edit" | "sizes" | "sellOne", product: Product) => {
    Keyboard.dismiss();
    const rights = rightsOf(product);
    const mine = kind === "buy" || kind === "sellOne" ? rights.canTrade : rights.canManage;
    if (mine) setTask({ kind, id: product.id });
    else setUpgrade(true);
  };
  // A new product goes on to its sizes as soon as the list knows it.
  const [sizesOf, setSizesOf] = useState<string | null>(null);
  const arrived = !!sizesOf && !task && !!find(sizesOf);
  useEffect(() => {
    if (!arrived || !sizesOf) return;
    const wait = setTimeout(() => {
      setSizesOf(null);
      setTask({ kind: "sizes", id: sizesOf });
    }, SHEET_GONE_MS);
    return () => clearTimeout(wait);
  }, [arrived, sizesOf]);
  const openBill = () => setTask({ kind: "bill" });
  /** Selling from the menu or the product's page puts it on the running bill. */
  const sell = (product: Product) => {
    // Gold and silver have a price of the day and are sold on their own.
    if (isMetal(product.currency)) return begin("sellOne", product);
    if (!rightsOf(product).canTrade) return setUpgrade(true);
    if (!sale.begin(product)) return queuePendingToast(copy.limit);
    setTab("sell");
    if (!open) return openBill();
    closeProduct();
    later(openBill);
  };
  const verb = (product: Product, name: Verb) =>
    name === "sell" ? sell(product) : begin(name, product);
  const emptyBill = () => {
    const back = sale.empty();
    setTask(null);
    queuePendingToast(stockCopy[locale].billEmptied, "info", {
      label: editText("undo"),
      run: back,
    });
  };

  // Taking a product off the list and putting it back.
  const listing = useRef(false);
  const [listingBusy, setListingBusy] = useState(false);
  async function setListed(product: Product, listed: boolean) {
    const vault = inventory?.vaultId;
    if (!inventory || !vault || listing.current || !rightsOf(product).canManage) return;
    listing.current = true;
    setListingBusy(true);
    const restored = t("peopleRemoved.restoredToast", { name: bidiIsolate(product.name) });
    try {
      await inventory.saveProduct({ ...product, archived: !listed }, product);
      if (listed) queuePendingToast(restored, "success");
      else {
        closeProduct();
        sayDeleted({
          text: editText("removed", { name: product.name }),
          undo: { run: bringProductBack(vault, product.id) },
          restored,
        });
      }
    } catch (error) {
      queuePendingToast(
        (error as { code?: string } | null)?.code === "changed"
          ? editText("changedSince")
          : copy.saveFailed,
        "error",
      );
    } finally {
      listing.current = false;
      setListingBusy(false);
    }
  }
  const askListed = (product: Product, listed: boolean) => {
    if (!rightsOf(product).canManage) setUpgrade(true);
    else if (listed) void setListed(product, true);
    else setTask({ kind: "remove", id: product.id });
  };

  // A native print or share sheet must not outlive this book, screen or grant.
  const focused = useIsFocused();
  const output = useRef({ inventory, report, open, live: true });
  useEffect(() => {
    output.current = { inventory, report, open, live: focused && reportAllowed };
    return () => {
      output.current.live = false;
    };
  }, [inventory, report, open, focused, reportAllowed]);
  const exportReport = (document: InventoryReportDocument, action: "print" | "pdf") => {
    if (!inventory) return setUpgrade(true);
    return outputInventoryReport(document, action, () => {
      const now = output.current;
      if (
        !now.live ||
        now.report !== document.kind ||
        now.open !== open ||
        !inventory.isCurrent() ||
        !now.inventory?.isCurrent() ||
        now.inventory.vaultId !== inventory.vaultId ||
        ((document.kind === "in" || document.kind === "out") &&
          !now.inventory.canAccessTransactions)
      )
        throw new Error("Inventory report no longer available");
    });
  };
  const openReport = (kind: InventoryReportKind) => {
    Keyboard.dismiss();
    setReport(kind);
  };

  const problems = useMemo(() => inventory?.records.filter(stockProblem) ?? [], [inventory]);
  const closeTask = () => setTask(null);
  const reportProducts = useMemo(() => (active ? [active] : products), [products, active]);
  const prompt = canUpgrade && (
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
        closeProduct();
        router.push(goldCheckoutRoute());
      }}
    />
  );
  // Whatever is topmost holds what opens next, so two windows never compete.
  const tasks = (
    <>
      {inventory && allowed && task?.kind === "add" && (
        <ProductForm
          inventory={inventory}
          initialName={task.name}
          initialSku={task.sku}
          offerSizes
          close={(saved, id, sizes) => {
            closeTask();
            if (!saved) return;
            setAdded(id);
            if (sizes && id) setSizesOf(id);
            else
              queuePendingToast(
                say(locale, "productSaved", { name: bidiIsolate(saved.name) }),
                "success",
              );
          }}
        />
      )}
      {inventory && allowed && task?.kind === "edit" && about && (
        <ProductForm
          key={"edit:" + about.id}
          inventory={inventory}
          original={about}
          start={task.start}
          close={closeTask}
        />
      )}
      {inventory && allowed && task?.kind === "sizes" && about && (
        <SizesSheet
          key={"sizes:" + about.id}
          inventory={inventory}
          product={about}
          pictureOf={pictureOf}
          close={closeTask}
        />
      )}
      {inventory && allowed && (task?.kind === "buy" || task?.kind === "sellOne") && about && (
        <TradeSheet
          key={task.kind + about.id}
          kind={task.kind === "buy" ? "purchase" : "sale"}
          product={about}
          inventory={inventory}
          pictureOf={pictureOf}
          close={closeTask}
        />
      )}
      {inventory && allowed && task?.kind === "correct" && about && (
        <CorrectSheet
          key={"correct:" + about.id}
          inventory={inventory}
          product={about}
          pictureOf={pictureOf}
          close={closeTask}
        />
      )}
      {inventory && allowed && task?.kind === "bill" && (
        <BillSheet
          sale={sale}
          inventory={inventory}
          onAnother={closeTask}
          onEmpty={emptyBill}
          onSaved={(id) => {
            closeTask();
            if (inventory.isCurrent()) router.push({ pathname: "/bill-book", params: { id } });
          }}
          close={closeTask}
        />
      )}
      {inventory && task?.kind === "review" && (
        <ReviewSheet inventory={inventory} rows={problems} close={closeTask} />
      )}
      <RecordQuestion
        question={allowed && task?.kind === "remove" && about ? removeProductQuestion(about) : null}
        onKeep={closeTask}
        onConfirm={() => {
          closeTask();
          if (about) void setListed(about, false);
        }}
      />
      {prompt}
    </>
  );
  const over =
    report && reportAllowed ? (
      <ReportSheet
        kind={report}
        kinds={active ? undefined : seesHistory ? reports : reports.slice(0, 2)}
        onKind={setReport}
        singleProduct={!!active}
        products={reportProducts}
        movements={movements}
        close={() => setReport(null)}
        onExport={exportReport}
        onMissing={
          inventory && !inventory.canManage && !manageLocked
            ? undefined
            : (product, what) =>
                // Nothing can be written on it before its last change is settled.
                stockProblem(product)
                  ? setTask({ kind: "review" })
                  : what === "stock"
                    ? begin("correct", product)
                    : rightsOf(product).canManage
                      ? setTask({ kind: "edit", id: product.id, start: "cost" })
                      : setUpgrade(true)
        }
      >
        {tasks}
      </ReportSheet>
    ) : (
      tasks
    );
  const moved = useMemo(
    () =>
      movements.filter(
        (m) =>
          m.product_id === active?.id &&
          (seesHistory || (m.kind !== "sale" && m.kind !== "purchase")),
      ),
    [movements, active?.id, seesHistory],
  );
  const add =
    !inventory || inventory.canManage || manageLocked
      ? {
          locked: manageLocked,
          run: (sought?: { name?: string; sku?: string }) => {
            Keyboard.dismiss();
            if (inventory?.canManage) setTask({ kind: "add", ...sought });
            else setUpgrade(true);
          },
        }
      : undefined;
  const hold = (product: Product) => {
    Keyboard.dismiss();
    setHeld(product.id);
  };

  return (
    <>
      <InventoryTabsBar
        value={tab}
        onChange={(next) => {
          Keyboard.dismiss();
          setTab(next);
        }}
      />
      <KeptTab active={tab === "goods"}>
        <GoodsPane
          inventory={inventory}
          products={products}
          movements={movements}
          pins={pins}
          problems={problems.length}
          pictureOf={pictureOf}
          bottomClearance={bottomClearance}
          dockScroll={dockScroll}
          add={add}
          added={added}
          onOpen={show}
          onMenu={hold}
          onValue={() => openReport("value")}
          onReview={() => setTask({ kind: "review" })}
          onTransactions={() => router.push("/transactions")}
        />
      </KeptTab>
      <KeptTab active={tab === "sell"}>
        {noSelling ? (
          <EmptyState
            size="inline"
            icon="lock-closed-outline"
            title={
              signIn ? editText("signedOut")
                : daybookMissing
                  ? say(locale, "noDaybook", { owner: editText("ownerWord") })
                  : editText("whyView", { owner: editText("ownerWord") })
            }
            action={signIn && <Button label={editText("signIn")} onPress={signIn} />}
            isRTL={rtl}
          />
        ) : (
          <SellPane
            inventory={inventory}
            products={products}
            movements={movements}
            pins={pins}
            problems={problems.length}
            sale={sale}
            locked={tradeLocked}
            pictureOf={pictureOf}
            bottomClearance={bottomClearance}
            dockScroll={dockScroll}
            onBill={openBill}
            onAdd={add?.run}
            added={added}
            onOpen={show}
            // An amount alone needs no stock and no Gold: that is an ordinary new bill.
            onAmountOnly={() => {
              if (tradeLocked || !inventory)
                return router.push({ pathname: "/bill-book", params: { new: "1" } });
              sale.amount(billBookCopy[locale].amount);
              openBill();
            }}
            onMenu={hold}
            onLocked={() => setUpgrade(true)}
            onReview={() => setTask({ kind: "review" })}
            onTransactions={() => router.push("/transactions")}
          />
        )}
      </KeptTab>
      <ProductMenu
        product={holding ?? null}
        pictureOf={pictureOf}
        pinned={!!holding && pins.has(holding.id)}
        verbs={holding ? rightsOf(holding).verbs : []}
        locked={locked}
        manageLocked={manageLocked}
        onVerb={(name) => {
          setHeld(null);
          if (holding) later(() => verb(holding, name));
        }}
        onOpen={() => holding && show(holding)}
        onPin={togglePin && holding && !holding.archived ? () => togglePin(holding.id) : undefined}
        onEdit={holding && rightsOf(holding).manage ? () => begin("edit", holding) : undefined}
        onRemove={
          holding && rightsOf(holding).manage && !holding.archived
            ? () => askListed(holding, false)
            : undefined
        }
        onDismiss={() => setHeld(null)}
      />
      {active ? (
        <ProductSheet
          key={active.id}
          product={active}
          inventory={inventory}
          history={moved}
          rights={rightsOf(active)}
          locked={locked}
          manageLocked={manageLocked}
          busy={listingBusy}
          pinned={!active.archived && pins.has(active.id)}
          pictureOf={largePicture}
          onPin={togglePin && !active.archived ? () => togglePin(active.id) : undefined}
          onVerb={(name) => verb(active, name)}
          onSizes={() => begin("sizes", active)}
          onHistory={(start) => setHistory({ start })}
          onEdit={() => begin("edit", active)}
          onListed={(listed) => askListed(active, listed)}
          onReview={() => setTask({ kind: "review" })}
          onSignIn={signIn}
          close={closeProduct}
        >
          {history ? (
            <HistorySheet
              product={active}
              inventory={inventory}
              history={moved}
              start={history.start}
              manageLocked={manageLocked}
              onCorrect={() => begin("correct", active)}
              onReview={() => setTask({ kind: "review" })}
              onUpgrade={() => setUpgrade(true)}
              onReport={openReport}
              onLeave={(go) => {
                closeProduct();
                go();
              }}
              close={() => setHistory(null)}
            >
              {over}
            </HistorySheet>
          ) : (
            over
          )}
        </ProductSheet>
      ) : (
        over
      )}
    </>
  );
}

const s = StyleSheet.create({
  state: { flexGrow: 1, justifyContent: "center", paddingTop: space.lg },
});
