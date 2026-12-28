import { WorkspaceHeader } from "./WorkspaceHeader";
import { EllipsisVertical, History, Pin, PinOff } from "lucide-react";
import { useContext, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useI18n } from "../../lib/i18n";
import { useToast } from "../../components/Toast";
import {
  metalUnitLabel,
  type InventoryRecord,
  type Product,
} from "../../lib/mobile-domain";
import { useBrowserIdSet } from "../../lib/use-browser-id-set";
import { getWebSession, isSameWebSession } from "../../lib/web-auth";
import { inventoryChange } from "../../lib/web-inventory";
import { saveStock } from "../../lib/web-record-saves";
import type { OpenTally } from "./Transactions";
import { useTallyWords } from "./tally-words";
import type { WebLedger } from "../../lib/web-ledger";
import { WORKSPACE_PATHS } from "../../lib/web-routes";
import { bookToolAccess } from "../../lib/web-transactions";
import { limitedWebBook } from "../../lib/web-visibility";
import { ListFooter, listCopy, SearchField } from "./ListToolbar";
import { ActionMenu } from "./MenuSheet";
import { ReportLoading } from "./ReportControls";
import { workspaceCopy } from "./copy";
import { inventoryCopy } from "./inventory-copy";
import { transactionsCopy } from "./transactions-copy";
import { localDateValue, money } from "./model";
import {
  filterStock,
  inventoryCSV,
  prioritizePinnedStock,
  stockState,
  type Filter,
} from "./inventory-list";
import { InventoryTransactionAccess, useInventory } from "./use-inventory";
import { InventoryDialog, type ProductEditor } from "./InventoryDialog";
import { InventoryPOS } from "./InventoryPOS";
import { posCopy } from "./inventory-pos-copy";
import { inventorySections, type InventorySection } from "./workspace-navigation";
import { ProductPhoto, useProductPhotos } from "./ProductPhoto";
import { unsentCopy } from "./unsent-copy";
import { UnsentMark, UnsentRows, useOutbox } from "./UnsentWork";
import { GoldLink } from "./WebPro";
import { StockCount } from "./StockCount";
import { Empty, Icon, Notice } from "./WorkspaceUI";
import "./Inventory.css";

// Products and the point of sale work from the same loaded stock.
export function Inventory({
  page,
  ledger,
  refreshVersion,
  online,
  canWrite,
  onCheckout,
  onOpenTally,
  onOpenTransaction,
  onDenied,
}: {
  page: InventorySection;
  ledger: WebLedger;
  refreshVersion: number;
  online: boolean;
  canWrite: boolean;
  onCheckout: () => Promise<void>;
  onOpenTally?: OpenTally;
  onOpenTransaction?: (id: string) => void;
  onDenied: () => void;
}) {
  const { lang } = useI18n();
  const c = workspaceCopy[lang],
    t = inventoryCopy[lang],
    transactions = transactionsCopy[lang];
  const toast = useToast();
  const words = useTallyWords();
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("active");
  const [limit, setLimit] = useState(50);
  const [editor, setEditor] = useState<ProductEditor | null>(null);
  const [tiles, setTiles] = useState<string[]>([]);
  const selling = page === "pos";
  const allowed = ledger.archived_at_ms == null && !limitedWebBook(ledger);
  // This browser can keep changes until the server gets them.
  const connected = useOutbox().enabled || online;
  const inventory = useInventory(ledger.vault_id, allowed && connected, online, refreshVersion);
  const pinScope = !selling && allowed && inventory.access.read ? inventory.session : null;
  const { ids: pinnedProducts, setIncluded: setPinnedProduct } = useBrowserIdSet(
    pinScope ? `kaata_inventory_pins:${pinScope.account_id}:${ledger.vault_id}` : null,
  );
  const writable = canWrite && connected && !inventory.failed;
  const canManage = inventory.canManage && writable;
  const saleAccess = bookToolAccess(
    ledger,
    inventory.permissions,
    !!useContext(InventoryTransactionAccess),
  );
  const canSell = saleAccess.create && inventory.canUse && writable;
  const products = useMemo(
    () =>
      [...(inventory.view?.products ?? [])].sort(
        (a, b) => a.name.localeCompare(b.name, lang) || a.sku.localeCompare(b.sku, lang),
      ),
    [inventory.view, lang],
  );
  const latest = useRef(products);
  latest.current = products;
  const visible = useMemo(() => filterStock(products, query, filter), [products, query, filter]);
  const displayed = prioritizePinnedStock(visible, pinnedProducts).slice(0, limit);
  const product = editor?.product ? products.find((p) => p.id === editor.product!.id) : undefined;
  const unsent = useContext(UnsentRows);
  const shown = selling ? tiles : displayed.map((row) => row.id).concat(product?.id ?? []);
  const photos = useProductPhotos(
    ledger.vault_id,
    allowed && online && inventory.access.read && inventory.view ? inventory.session : null,
    shown.filter((id) => !unsent.has(id)),
    refreshVersion,
  );
  const open = (action: "history" | "adjust" | "edit", product: Product) =>
    setEditor({ action, product });
  function pinProduct(productID: string, pinned: boolean) {
    if (!pinScope || !isSameWebSession(getWebSession(), pinScope)) return;
    try {
      setPinnedProduct(productID, pinned);
      toast.push(pinned ? t.pinned : t.unpinned, "success");
    } catch {
      toast.push(t.pinFailed, "error");
    }
  }
  function saved(record: InventoryRecord, photoPending = false, sent = true) {
    inventory.apply(record);
    if (record.kind === "product") {
      photos.refresh();
      if (photoPending) return;
      if (!record.archived) {
        setFilter("active");
        setQuery("");
      }
    }
    inventory.refresh();
    setEditor(null);
    const session = inventory.session;
    if (session && record.kind === "product" && record.archived && !editor?.product?.archived) {
      toast.push(sent ? words.edit("removed", { name: record.name }) : words.edit("savedLater"), "success", {
        label: words.edit("undo"),
        run: async () => {
          if (!isSameWebSession(getWebSession(), session)) return;
          const current = latest.current.find((p) => p.id === record.id);
          if (current && current.mutation_id !== record.mutation_id) {
            toast.push(words.edit("changedSince"), "error");
            return;
          }
          const before = current ?? record;
          try {
            const change = inventoryChange({ ...before, archived: false }, before.id, before.revision);
            const result = await saveStock({ session, ledger, signal: new AbortController().signal },
              change, before, before.name);
            inventory.apply(result);
            toast.push(result.revision > before.revision ? c.saved : words.edit("savedLater"), "success");
          } catch {
            toast.push(words.edit("restoreFailed"), "error");
          }
          inventory.refresh();
        },
      });
    } else toast.push(sent ? c.saved : words.edit("savedLater"), "success");
  }
  function download() {
    const href = URL.createObjectURL(
      new Blob([inventoryCSV(visible, lang)], { type: "text/csv;charset=utf-8" }),
    );
    const anchor = document.createElement("a");
    anchor.href = href;
    anchor.download = "kaata-inventory-" + localDateValue() + ".csv";
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(href), 1000);
  }
  if (!allowed || !inventory.access.read) return null;
  // The sidebar lists both pages on wide screens. Phones keep them in reach.
  const tabs = (
    <nav className="workspace-segments small-screens" aria-label={t.title}>
      {inventorySections.map((section) => (
        <Link
          key={section}
          to={WORKSPACE_PATHS[section]}
          aria-current={section === page ? "page" : undefined}
        >
          {posCopy[lang][section === "pos" ? "pos" : "products"]}
        </Link>
      ))}
    </nav>
  );
  const failure = inventory.failed && (
    <Notice error>
      {inventory.accessDenied ? t.accessDenied : t.error}{" "}
      <button className="workspace-button" onClick={inventory.refresh}>
        {c.retry}
      </button>
    </Notice>
  );
  const create = inventory.canManage && (
    <button
      type="button"
      className="workspace-button primary"
      disabled={!canManage}
      onClick={() => {
        if (selling) navigate(WORKSPACE_PATHS.inventory);
        setEditor({ action: "create", product: null });
      }}
    >
      <Icon name="plus" />
      {t.add}
    </button>
  );
  if (selling && inventory.view && inventory.session)
    return (
      <>
        <InventoryPOS
          ledger={ledger}
          session={inventory.session}
          products={products}
          records={inventory.transactions}
          canSell={canSell}
          canWrite={canWrite && connected}
          upgrade={saleAccess.create && inventory.useRequiresGold}
          tabs={
            <>
              {tabs}
              {failure}
            </>
          }
          start={create}
          photo={(id) => {
            const item = photos.rows?.get(id)?.items[0];
            return (
              item && (
                <ProductPhoto
                  thumbnail
                  vaultID={ledger.vault_id}
                  session={inventory.session!}
                  item={item}
                />
              )
            );
          }}
          onShown={setTiles}
          onSaved={(rows) => {
            inventory.applySales(rows);
            inventory.refresh();
            toast.push(posCopy[lang].complete, "success");
            if (rows.some((row) => row.bill?.entry_id)) void onCheckout();
          }}
          onDenied={onDenied}
          onRefresh={inventory.refresh}
          onRefreshLedger={onCheckout}
        />
      </>
    );
  return (
    <>
      <WorkspaceHeader
        id="inventory-heading"
        title={selling ? posCopy[lang].pos : t.title}
        hint={
          selling
            ? undefined
            : inventory.manageRequiresGold
              ? t.goldReadOnly
              : inventory.canManage
                ? t.hint
                : inventory.view || inventory.failed
                  ? t.readOnly
                  : undefined
        }
        action={!selling && products.length > 0 && create}
      >
        {!selling && products.length > 0 && (
          <button
            type="button"
            className="workspace-button collapsible"
            title={c.export}
            disabled={!visible.length || inventory.failed}
            onClick={download}
          >
            <Icon name="download" />
            <span className="workspace-button-text">{c.export}</span>
          </button>
        )}
      </WorkspaceHeader>
      {inventory.view && failure}
      {!inventory.view ? (
        failure ? (
          <section className="workspace-report" aria-labelledby="inventory-heading">
            {tabs}
            {failure}
          </section>
        ) : inventory.missing ? (
          <section className="workspace-report" aria-labelledby="inventory-heading">
            {tabs}
            <Notice>{unsentCopy[lang].missing}</Notice>
          </section>
        ) : (
          online && <ReportLoading label={t.loading} />
        )
      ) : !products.length ? (
        <Empty title={t.empty} body={canManage ? t.emptyHint : t.readOnly} icon="inventory">
          {inventory.manageRequiresGold ? <GoldLink /> : create}
        </Empty>
      ) : (
        <section className="workspace-report" aria-labelledby="inventory-heading">
          {tabs}
          <header className="workspace-toolbar plain">
            <div
              className="workspace-segments inventory-filters"
              role="group"
              aria-label={t.balance}
            >
              {(["active", "low", "out", "archived"] as const).map((key) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={filter === key}
                  onClick={() => {
                    setFilter(key);
                    setLimit(50);
                  }}
                >
                  <span>{t[key]}</span>
                  <small>{filterStock(products, "", key).length}</small>
                </button>
              ))}
            </div>
            <SearchField
              label={t.search}
              value={query}
              onChange={(value) => {
                setQuery(value);
                setLimit(50);
              }}
            />
          </header>
          <div className="workspace-list inventory-list">
            {!visible.length ? (
              <Empty title={t.noResults} body="" icon="search">
                <button
                  type="button"
                  className="workspace-button"
                  onClick={() => {
                    setQuery("");
                    setFilter("active");
                  }}
                >
                  {transactions.clear}
                </button>
              </Empty>
            ) : (
              <>
                <ul className="workspace-rows" role="list" aria-labelledby="inventory-heading">
                  <li className="workspace-rows-head" aria-hidden="true">
                    <span>{t.product}</span>
                    <span>{t.balance}</span>
                    <span>{t.price}</span>
                    <span>{t.cost}</span>
                  </li>
                  {displayed.map((p) => {
                    const state = stockState(p);
                    const pinned = pinnedProducts.has(p.id);
                    const canPin = !!pinScope && (!p.archived || pinned);
                    return (
                      <li className="workspace-row" key={p.id}>
                        {inventory.session && (
                          <ProductPhoto
                            thumbnail
                            vaultID={ledger.vault_id}
                            session={inventory.session}
                            item={photos.rows?.get(p.id)?.items[0]}
                          />
                        )}
                        <div className="inventory-name">
                          <button
                            type="button"
                            className="workspace-row-open"
                            aria-label={[p.name, pinned && t.pinned, t.history]
                              .filter(Boolean)
                              .join(" · ")}
                            onClick={() => open("history", p)}
                          >
                            {pinned && <Pin className="inventory-pin" aria-hidden="true" />}
                            <bdi>{p.name}</bdi>
                            <UnsentMark id={p.id} />
                          </button>
                          {(p.sku || p.category) && (
                            <small>
                              {p.sku && <bdi>{p.sku}</bdi>}
                              {p.sku && p.category ? " · " : ""}
                              {p.category && <bdi>{p.category}</bdi>}
                            </small>
                          )}
                        </div>
                        <div className="inventory-stock" data-state={state}>
                          <span>
                            <StockCount product={p} milli={p.on_hand_milli} />
                          </span>
                          <small>{t[state]}</small>
                        </div>
                        <div className="inventory-prices">
                          {(["price", "cost"] as const).map((key) => (
                            <div key={key} className={"inventory-" + key}>
                              <span>
                                <bdi dir="ltr">
                                  {money(BigInt(key === "price" ? p.price_minor : p.cost_minor))}{" "}
                                  {metalUnitLabel(p.currency, lang)}
                                </bdi>
                                {p.sizes && (
                                  <>
                                    {" "}
                                    / <bdi>{p.unit}</bdi>
                                  </>
                                )}
                              </span>
                              <small>{t[key]}</small>
                            </div>
                          ))}
                        </div>
                        {(canPin || inventory.canManage) && (
                          <div className="workspace-row-tools">
                            {inventory.canManage && !p.archived && (
                              <button
                                type="button"
                                className="workspace-button small"
                                disabled={!canManage}
                                aria-label={t.adjust + " · " + p.name}
                                onClick={() => open("adjust", p)}
                              >
                                {t.adjust}
                              </button>
                            )}
                            {inventory.canManage && (
                              <button type="button" className="workspace-button small"
                                aria-label={words.about(words.edit("edit"), p.name)}
                                disabled={!canManage} onClick={() => open("edit", p)}>
                                <Icon name="edit" />{words.edit("edit")}
                              </button>
                            )}
                            <ActionMenu
                              className="ghost"
                              label={listCopy[lang].more + " · " + p.name}
                              icon={<EllipsisVertical aria-hidden="true" />}
                            >
                              {(close) => (
                                <>
                                  {canPin && (
                                    <button
                                      type="button"
                                      className="nav-menu-row"
                                      onClick={() => {
                                        close();
                                        pinProduct(p.id, !pinned);
                                      }}
                                    >
                                      {pinned ? <PinOff /> : <Pin />}
                                      <span className="nav-menu-text">
                                        {pinned ? t.unpin : t.pin}
                                      </span>
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    className="nav-menu-row"
                                    onClick={() => {
                                      close();
                                      open("history", p);
                                    }}
                                  >
                                    <History />
                                    <span className="nav-menu-text">{t.history}</span>
                                  </button>
                                </>
                              )}
                            </ActionMenu>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
                <ListFooter
                  shown={displayed.length}
                  total={visible.length}
                  onMore={() => setLimit((n) => n + 50)}
                />
              </>
            )}
          </div>
        </section>
      )}
      {editor && inventory.session && inventory.view && (
        <InventoryDialog
          key={ledger.vault_id + editor.action + editor.product?.id}
          editor={editor}
          current={product}
          ledger={ledger}
          session={inventory.session}
          photoRow={product ? photos.rows?.get(product.id) : undefined}
          photosFailed={photos.failed}
          retryPhotos={photos.refresh}
          online={online}
          canWrite={canManage}
          enabled={[...new Set([ledger.default_entry_currency, ...ledger.enabled_currencies])]}
          movements={inventory.view.movements.filter((m) => m.product_id === editor.product?.id)}
          onOpenTally={onOpenTally}
          onOpenTransaction={onOpenTransaction}
          onAdjust={product && !product.archived && inventory.canManage
            ? () => open("adjust", product) : undefined}
          stock={inventory.records}
          supportsUndo={inventory.supportsAdjustmentUndo}
          permissions={inventory.permissions}
          onClose={() => setEditor(null)}
          onSaved={saved}
          onRefresh={inventory.refresh}
        />
      )}
    </>
  );
}
