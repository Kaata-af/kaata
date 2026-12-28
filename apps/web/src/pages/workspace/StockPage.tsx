import { ArrowUpDown } from "lucide-react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
} from "react";
import { Link, useNavigate } from "react-router-dom";
import { useToast } from "../../components/Toast";
import { useI18n } from "../../lib/i18n";
import {
  formatQuantity,
  type Movement,
  type Product,
  type RecordQuestion,
} from "../../lib/mobile-domain";
import { onBill } from "../../lib/mobile-sale";
import {
  catalogCopy,
  catalogOrders,
  changeText,
  productRights,
  stockCopy,
  stockText,
  type CatalogOrder,
  type InventoryReportKind,
  type ProductVerb,
} from "../../lib/mobile-stock";
import { getWebSession, isSameWebSession } from "../../lib/web-auth";
import { inventoryChange } from "../../lib/web-inventory";
import { undoInventoryAdjustment } from "../../lib/web-inventory-undo";
import { saveStock } from "../../lib/web-record-saves";
import { WEB_ROUTES, WORKSPACE_PATHS } from "../../lib/web-routes";
import type { WebVaultMember } from "../../lib/web-vault-settings";
import { PAGE_AGAIN, useBackLayer } from "./back-stack";
import { removeProductQuestion, undoAdjustQuestion } from "./book-questions";
import { workspaceCopy } from "./copy";
import { Inventory } from "./Inventory";
import { inventoryCopy } from "./inventory-copy";
import { ActionMenu, MenuChoices } from "./MenuSheet";
import { ReportLoading } from "./ReportControls";
import { saveFailure } from "./stock-save";
import { StockEditor, type StockTask } from "./StockEditor";
import { StockGoods } from "./StockGoods";
import { StockCorrect, StockTrade } from "./StockMove";
import { StockQuestion } from "./StockParts";
import { StockChanges, StockProduct } from "./StockProduct";
import { StockReports } from "./StockReports";
import { StockSell } from "./StockSell";
import { StockUnsure } from "./StockUnsure";
import { stockWebCopy } from "./stock-web-copy";
import { useTallyWords } from "./tally-words";
import { unsentCopy } from "./unsent-copy";
import { SMALL_SCREEN, useMedia } from "./use-media";
import { useStock, useStockPhotos } from "./use-stock";
import { GoldLink, refreshWebProDisplays } from "./WebPro";
import { WorkspaceHeader } from "./WorkspaceHeader";
import { inventorySections } from "./workspace-navigation";
import { Empty, Icon, Notice } from "./WorkspaceUI";

type Props = ComponentProps<typeof Inventory> & {
  /** Who else is in this kaata, for the phones that have to be ready for sizes. */
  members?: readonly WebVaultMember[] | null;
};
/** What one page asks of the other: sell this product, or open it. */
export type Handed = { sell: string } | { open: string };

/** The new Inventory: selling, and the shop's products. */
export function StockPage(props: Props) {
  const navigate = useNavigate();
  const [handed, setHanded] = useState<Handed>();
  const page = {
    ...props,
    handed,
    onTaken: useCallback(() => setHanded(undefined), []),
    onHand(next: Handed) {
      setHanded(next);
      navigate(WORKSPACE_PATHS["sell" in next ? "pos" : "inventory"]);
    },
  };
  return props.page === "pos" ? <StockSell {...page} /> : <Goods {...page} />;
}
export type StockPageProps = Props & {
  handed?: Handed;
  onTaken: () => void;
  onHand: (next: Handed) => void;
};

// One at a time: phones, small tablets, and laptops too narrow for the side list, the
// products and an open one next to each other. The ledger changes at the same widths.
const ONE_PANE = "(max-width: 940px), (min-width: 1025px) and (max-width: 1160px)";

/** Whatever scrolls: the card on a wide screen, the document on a small one. */
function pageTop(): number {
  return Math.max(document.getElementById("workspace-main")?.scrollTop ?? 0, window.scrollY);
}
function scrollPage(top: number) {
  document.getElementById("workspace-main")?.scrollTo({ top, behavior: "instant" });
  window.scrollTo({ top, behavior: "instant" });
}

type Question =
  | { ask: "remove"; product: Product }
  | { ask: "undo"; product: Product; movement: Movement; revision: number; after: number };

function Goods({
  ledger,
  members,
  refreshVersion,
  online,
  canWrite,
  onOpenTally,
  onOpenTransaction,
  handed,
  onTaken,
  onHand,
}: StockPageProps) {
  const { lang } = useI18n();
  const c = stockCopy[lang];
  const w = workspaceCopy[lang];
  const t = inventoryCopy[lang];
  const vaultID = ledger.vault_id;
  const toast = useToast();
  const words = useTallyWords();
  const navigate = useNavigate();
  const small = useMedia(SMALL_SCREEN);
  const single = useMedia(ONE_PANE);
  const [order, setOrder] = useState<CatalogOrder>("nameAsc");
  const [openID, setOpenID] = useState(handed && "open" in handed ? handed.open : undefined);
  const [rows, setRows] = useState<string[]>([]);
  const [chosen, setReport] = useState<InventoryReportKind>();
  const [valued, setValued] = useState<string[]>([]);
  const [task, setTask] = useState<StockTask>();
  useEffect(onTaken, [onTaken]);
  const [move, setMove] = useState<{ verb: ProductVerb; product: Product }>();
  const [question, setQuestion] = useState<Question>();
  const [undone, setUndone] = useState<ReadonlySet<string>>(new Set());

  const stock = useStock({ ledger, refreshVersion, online, canWrite });
  const { inventory, pinScope, pins, setPinned, sales, canManage, canTrade, locked } = stock;
  const { session, view } = inventory;

  const products = view?.products ?? [];
  const movements = view?.movements ?? [];
  const latest = useRef(products);
  latest.current = products;
  const product = openID ? products.find(({ id }) => id === openID) : undefined;
  const changes = useMemo(
    () => movements.filter(({ product_id }) => product_id === openID),
    [movements, openID],
  );
  const place = { ledger, refreshVersion, online };
  // What came in and went out also tells what was sold.
  const reports: InventoryReportKind[] = ["value", "prices"];
  if (sales.visible) reports.push("in", "out");
  const report = products.length && chosen && reports.includes(chosen) ? chosen : undefined;
  const { photos, photo } = useStockPhotos(
    stock,
    place,
    report ? valued : rows.concat(openID ?? []),
  );

  // On a small screen the product is a page of its own, and so are the reports everywhere.
  // The list waits where it was.
  const alone = single && !!product && !report;
  const away = alone || !!report;
  const left = useRef<{ top: number; row: Element | null } | null>(null);
  useLayoutEffect(() => {
    if (away) {
      scrollPage(0);
      if (alone) document.getElementById("stock-product-name")?.focus({ preventScroll: true });
      return;
    }
    // Only now the list is as long again as it was.
    const place = left.current;
    left.current = null;
    if (!place) return;
    scrollPage(place.top);
    if (place.row instanceof HTMLElement) place.row.focus({ preventScroll: true });
  }, [alone, away]);
  const close = useCallback(() => setOpenID(undefined), []);
  const closeReport = useCallback(() => setReport(undefined), []);
  useBackLayer(alone, close);
  useBackLayer(!!report, closeReport);
  useEffect(() => {
    // Back to the top of the list, from whatever covers it.
    const again = () => {
      left.current = null;
      closeReport();
      if (single) close();
    };
    window.addEventListener(PAGE_AGAIN, again);
    return () => window.removeEventListener(PAGE_AGAIN, again);
  }, [single, close, closeReport]);
  useEffect(() => setUndone(new Set()), [openID]);
  function leaveList() {
    left.current = { top: pageTop(), row: document.activeElement };
    // The browser would go back to where this step of the history was made: the top.
    window.history.scrollRestoration = "manual";
  }
  function open({ id }: Product) {
    if (single && !alone) leaveList();
    setOpenID(id);
  }

  function pin(id: string, pinned: boolean) {
    if (!pinScope || !isSameWebSession(getWebSession(), pinScope)) return;
    try {
      setPinned(id, pinned);
      toast.push(pinned ? t.pinned : t.unpinned, "success");
    } catch {
      toast.push(t.pinFailed, "error");
    }
  }
  /** Sends one change of a product as it stands on the page. */
  async function change(seen: Product, fields: { archived: boolean } | { cost_minor: number }) {
    if (!session || !isSameWebSession(getWebSession(), session)) return { refused: w.saveError };
    const now = latest.current.find(({ id }) => id === seen.id);
    if (!now || now.mutation_id !== seen.mutation_id)
      return { refused: words.edit("changedSince") };
    try {
      const { derivedCost, ...product } = now;
      if (derivedCost) product.cost_minor = 0;
      const next = inventoryChange({ ...product, ...fields }, now.id, now.revision);
      const place = { session, ledger, signal: new AbortController().signal };
      const saved = await saveStock(place, next, now, now.name);
      inventory.apply(saved);
      return { now, saved, sent: saved.revision > now.revision };
    } catch (cause) {
      return { refused: saveFailure(cause, lang).text };
    } finally {
      inventory.refresh();
    }
  }
  async function setCost(product: Product, cost_minor: number): Promise<string | undefined> {
    const { refused, sent } = await change(product, { cost_minor });
    if (!refused) toast.push(sent ? w.saved : words.edit("savedLater"), "success");
    return refused;
  }
  /** Off the list, or back on it. Gives the reason when that was not possible. */
  async function setListed(seen: Product, listed: boolean): Promise<string | undefined> {
    const { refused, now, saved, sent } = await change(seen, { archived: !listed });
    if (!saved) return refused;
    const after = { ...now, revision: saved.revision, mutation_id: saved.mutation_id };
    if (listed) toast.push(sent ? w.saved : words.edit("savedLater"), "success");
    else {
      setOpenID((id) => (id === now.id ? undefined : id));
      toast.push(
        sent ? words.edit("removed", { name: now.name }) : words.edit("savedLater"),
        "success",
        { label: words.edit("undo"), run: () => void bringBack({ ...after, archived: true }) },
      );
    }
  }
  async function bringBack(seen: Product) {
    const refused = await setListed(seen, true);
    if (refused) toast.push(refused, "error");
  }
  async function undo(asked: Question & { ask: "undo" }): Promise<string | undefined> {
    const { movement, revision, after } = asked;
    const now = latest.current.find(({ id }) => id === asked.product.id);
    if (!inventory.records || !now) return words.edit("failed");
    if (now.on_hand_milli - movement.delta_milli !== after) return words.edit("changedSince");
    if (!online) return words.edit("needsInternet");
    const result = await undoInventoryAdjustment(session, vaultID, movement.id, revision, {
      snapshot: {
        rows: inventory.records.values(),
        permissions: inventory.permissions,
        supportsAdjustmentUndo: inventory.supportsAdjustmentUndo,
      },
    });
    inventory.refresh();
    if (result.ok || result.reason === "already_undone") {
      setUndone((ids) => new Set(ids).add(movement.id));
      return;
    }
    if (result.reason === "pro_required") refreshWebProDisplays();
    return result.reason === "negative_stock"
      ? words.edit("undoAdjustShort")
      : result.reason === "pending"
        ? words.edit("undoAdjustLater")
        : result.reason === "forbidden"
          ? w.forbidden
          : result.reason === "pro_required"
            ? w.goldRequired
            : result.reason === "changed"
              ? words.edit("changedSince")
              : words.edit("failed");
  }

  if (!stock.visible) return null;
  const gold = () => navigate(WEB_ROUTES.subscription);
  const manage = (run: () => void) => (locked.manage ? gold : run);
  const rights =
    product &&
    productRights(product, {
      locked,
      canManage,
      canCreate: canTrade,
      canAccessTransactions: sales.visible,
    });
  const verbLocked = (verb: ProductVerb) =>
    verb === "correct" ? !canManage && locked.manage : !canTrade && locked.trade;
  function start(verb: ProductVerb, of = product!) {
    if (verbLocked(verb)) return gold();
    // Gold and silver have a price for every day, so they are sold on their own.
    if (verb === "sell" && onBill(of)) return onHand({ sell: of.id });
    setMove({ verb, product: of });
  }
  function moved(sent: boolean, text: string) {
    inventory.refresh();
    setMove(undefined);
    toast.push(sent ? text : words.edit("savedLater"), "success");
  }
  function movedBefore() {
    inventory.refresh();
    setMove(undefined);
    toast.push(stockWebCopy[lang].savedBefore, "success");
  }
  function closeForms() {
    setMove(undefined);
    setTask(undefined);
  }
  const asked = (): RecordQuestion => {
    if (question!.ask === "remove") return removeProductQuestion(question!.product);
    const { product: of, movement, after } = question!;
    return undoAdjustQuestion(
      changeText(lang, of, movement),
      of.sizes ? stockText(lang, of, after) : `${formatQuantity(after)} ${of.unit}`,
      movement.date,
      movement.note,
    );
  };

  const tabs = (
    <nav className="workspace-segments small-screens" aria-label={t.title}>
      {inventorySections.map((section) => (
        <Link
          key={section}
          to={WORKSPACE_PATHS[section]}
          aria-current={section === "inventory" ? "page" : undefined}
        >
          {section === "pos" ? c.sell : c.goods}
        </Link>
      ))}
    </nav>
  );
  const failure = inventory.failed && (
    <Notice error>
      {inventory.accessDenied ? t.accessDenied : t.error}{" "}
      <button className="workspace-button" onClick={inventory.refresh}>
        {w.retry}
      </button>
    </Notice>
  );
  const create = (inventory.canManage || locked.manage) && (
    <button
      type="button"
      className="workspace-button primary"
      disabled={!canManage && !locked.manage}
      onClick={manage(() => setTask({ kind: "add" }))}
    >
      <Icon name="plus" />
      {c.addProduct}
    </button>
  );
  const sort = (
    <ActionMenu
      className="stock-sort"
      label={c.sort}
      text={small ? undefined : c.sort}
      count={order === "nameAsc" ? 0 : 1}
      icon={<ArrowUpDown aria-hidden="true" />}
    >
      {(done) => (
        <MenuChoices
          title={c.sort}
          value={order}
          options={catalogOrders.map((value) => ({ value, label: catalogCopy[lang][value] }))}
          onChange={(value) => {
            done();
            setOrder(value as CatalogOrder);
          }}
        />
      )}
    </ActionMenu>
  );
  const hint = locked.manage
    ? t.goldReadOnly
    : !inventory.canManage && (view || inventory.failed)
      ? t.readOnly
      : undefined;
  const moving = move && (products.find(({ id }) => id === move.product.id) ?? move.product);

  return (
    <>
      {report ? (
        <StockReports
          kind={report}
          kinds={reports}
          onKind={setReport}
          {...{ ledger, products, movements, photo }}
          notice={failure}
          needsGold={!canManage && locked.manage}
          onShown={setValued}
          onCost={canManage ? setCost : undefined}
          onCorrect={canManage ? (of) => start("correct", of) : undefined}
          onClose={closeReport}
        />
      ) : (
        <WorkspaceHeader
          id="stock-heading"
          title={small ? t.title : c.goods}
          hint={hint}
          action={!alone && products.length > 0 && create}
        >
          {!small && products.length > 0 && sort}
        </WorkspaceHeader>
      )}
      {view && !report && failure}
      {!view ? (
        failure || inventory.missing ? (
          <section className="workspace-report" aria-labelledby="stock-heading">
            {tabs}
            {failure || <Notice>{unsentCopy[lang].missing}</Notice>}
          </section>
        ) : (
          online && <ReportLoading label={t.loading} />
        )
      ) : !products.length ? (
        <>
          {tabs}
          <Empty
            title={c.sellEmpty}
            body={inventory.canManage ? c.addHint : t.readOnly}
            icon="inventory"
          >
            {locked.manage ? <GoldLink /> : create}
          </Empty>
        </>
      ) : (
        <div
          className="stock-split"
          data-open={(!!product && !single) || undefined}
          hidden={!!report}
        >
          <section className="stock-goods" aria-labelledby="stock-heading" hidden={alone}>
            {tabs}
            <StockGoods
              products={products}
              movements={movements}
              pins={pins}
              order={order}
              openID={openID}
              photo={photo}
              tools={small && sort}
              onOpen={open}
              onShown={setRows}
              onValue={() => {
                leaveList();
                setReport("value");
              }}
            />
          </section>
          {product && rights && session && (
            <div className="stock-aside">
              {alone && (
                <button type="button" className="workspace-button ghost small" onClick={close}>
                  <Icon name="back" />
                  {c.goods}
                </button>
              )}
              <StockProduct
                key={product.id}
                product={product}
                photo={photo(product.id, true)}
                verbs={rights.verbs}
                locked={verbLocked}
                manageLocked={!canManage && locked.manage}
                pinned={pins.has(product.id)}
                notice={
                  photos.failed && (
                    <Notice>
                      {t.photoUnavailable}{" "}
                      <button className="workspace-button" type="button" onClick={photos.refresh}>
                        {w.retry}
                      </button>
                    </Notice>
                  )
                }
                history={
                  <StockChanges
                    ledger={ledger}
                    session={session}
                    product={product}
                    movements={changes}
                    canWrite={canManage}
                    undone={undone}
                    customerOf={({ id }) => inventory.transactions?.get(id)?.bill?.customer}
                    links={{
                      stock: inventory.records,
                      supportsUndo: inventory.supportsAdjustmentUndo,
                      permissions: inventory.permissions,
                      onOpenTransaction,
                      onOpenTally,
                      onAdjust:
                        rights.canManage && !product.archived ? () => start("correct") : undefined,
                    }}
                    onAsk={(movement, revision) =>
                      setQuestion({
                        ask: "undo",
                        product,
                        movement,
                        revision,
                        after: product.on_hand_milli - movement.delta_milli,
                      })
                    }
                  />
                }
                onVerb={start}
                onEdit={
                  rights.manage
                    ? manage(() => setTask({ kind: "edit", id: product.id }))
                    : undefined
                }
                onSizes={
                  rights.manage && !product.archived
                    ? manage(() => setTask({ kind: "sizes", id: product.id }))
                    : undefined
                }
                onPin={
                  pinScope && (!product.archived || pins.has(product.id))
                    ? () => pin(product.id, !pins.has(product.id))
                    : undefined
                }
                onRemove={
                  rights.manage && !product.archived
                    ? manage(() => setQuestion({ ask: "remove", product }))
                    : undefined
                }
                onBringBack={
                  rights.manage && product.archived
                    ? manage(() => void bringBack(product))
                    : undefined
                }
                onClose={close}
              />
            </div>
          )}
        </div>
      )}
      {question && (
        <StockQuestion
          question={asked()}
          disabled={!canManage}
          onAnswer={() =>
            question.ask === "remove" ? setListed(question.product, false) : undo(question)
          }
          onClose={() => setQuestion(undefined)}
        />
      )}
      <StockUnsure {...{ ledger, inventory, photo }} open={!!(move || task)} onClose={closeForms}>
        {move && moving && session && view && move.verb === "correct" && (
          <StockCorrect
            {...{ ledger, session, product: moving, photo: photo(moving.id) }}
            canWrite={canManage}
            records={inventory.records}
            onSaved={(record, sent) => {
              inventory.apply(record);
              moved(sent, c.corrected);
            }}
            onBefore={movedBefore}
            onRefresh={inventory.refresh}
            onClose={() => setMove(undefined)}
          />
        )}
        {move && moving && session && view && move.verb !== "correct" && (
          <StockTrade
            {...{ ledger, session, product: moving, photo: photo(moving.id) }}
            kind={move.verb === "sell" ? "sale" : "purchase"}
            canWrite={canTrade}
            transactions={inventory.transactions}
            onSaved={(row, sent) => {
              inventory.applySales([row]);
              moved(sent, move.verb === "sell" ? c.soldSaved : c.bought);
            }}
            onBefore={movedBefore}
            onRefresh={inventory.refresh}
            onClose={() => setMove(undefined)}
          />
        )}
        {task && (
          <StockEditor
            task={task}
            stock={stock}
            {...{ ledger, members, online, photo }}
            photoRow={"id" in task ? photos.rows?.get(task.id) : undefined}
            onTask={setTask}
            onSaved={(record, added) => {
              photos.refresh();
              if (added) setOpenID(record.id);
            }}
          />
        )}
      </StockUnsure>
    </>
  );
}
