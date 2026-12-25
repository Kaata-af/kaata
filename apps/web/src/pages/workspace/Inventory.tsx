import { WorkspaceHeader } from "./WorkspaceHeader";
import { EllipsisVertical, History } from "lucide-react";
import { useMemo, useState } from "react";
import { useI18n } from "../../lib/i18n";
import { useToast } from "../../components/Toast";
import { formatQuantity, type InventoryRecord, type Product } from "../../lib/mobile-domain";
import type { WebLedger } from "../../lib/web-ledger";
import { limitedWebBook } from "../../lib/web-visibility";
import { ListFooter, listCopy, SearchField } from "./ListToolbar";
import { ActionMenu } from "./MenuSheet";
import { ReportLoading } from "./ReportControls";
import { workspaceCopy } from "./copy";
import { inventoryCopy } from "./inventory-copy";
import { transactionsCopy } from "./transactions-copy";
import { localDateValue, money } from "./model";
import { filterStock, inventoryCSV, stockState, type Filter } from "./inventory-list";
import { useInventory } from "./use-inventory";
import { InventoryDialog, type ProductEditor } from "./InventoryDialog";
import { ProductPhoto, useProductPhotos } from "./ProductPhoto";
import { GoldLink } from "./WebPro";
import { Empty, Icon, Notice } from "./WorkspaceUI";
import "./Inventory.css";

export function Inventory({
  ledger,
  refreshVersion,
  online,
  canWrite,
}: {
  ledger: WebLedger;
  refreshVersion: number;
  online: boolean;
  canWrite: boolean;
}) {
  const { lang } = useI18n();
  const c = workspaceCopy[lang],
    t = inventoryCopy[lang],
    transactions = transactionsCopy[lang];
  const toast = useToast();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("active");
  const [limit, setLimit] = useState(50);
  const [editor, setEditor] = useState<ProductEditor | null>(null);
  const allowed = ledger.archived_at_ms == null && !limitedWebBook(ledger);
  const inventory = useInventory(ledger.vault_id, allowed && online, refreshVersion);
  const canManage = inventory.canManage && canWrite && !inventory.failed && online;
  const products = useMemo(
    () =>
      [...(inventory.view?.products ?? [])].sort(
        (a, b) => a.name.localeCompare(b.name, lang) || a.sku.localeCompare(b.sku, lang),
      ),
    [inventory.view, lang],
  );
  const visible = useMemo(() => filterStock(products, query, filter), [products, query, filter]);
  const displayed = visible.slice(0, limit);
  const product = editor?.product ? products.find((p) => p.id === editor.product!.id) : undefined;
  const photos = useProductPhotos(
    ledger.vault_id,
    allowed && inventory.access.read && inventory.view ? inventory.session : null,
    displayed.map((row) => row.id).concat(product ? [product.id] : []),
    refreshVersion,
  );
  const open = (action: "history" | "adjust" | "edit", product: Product) =>
    setEditor({ action, product });
  function saved(record: InventoryRecord, photoPending = false) {
    inventory.apply(record);
    if (record.kind === "product") {
      photos.refresh();
      if (photoPending) return;
      setFilter(record.archived ? "archived" : "active");
      setQuery("");
    }
    inventory.refresh();
    setEditor(null);
    toast.push(c.saved, "success");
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
  const create = inventory.canManage && (
    <button
      type="button"
      className="workspace-button primary"
      disabled={!canManage}
      onClick={() => setEditor({ action: "create", product: null })}
    >
      <Icon name="plus" />
      {t.add}
    </button>
  );
  return (
    <>
      <WorkspaceHeader
        id="inventory-heading"
        title={t.title}
        hint={
          inventory.manageRequiresGold
            ? t.goldReadOnly
            : inventory.canManage
              ? t.hint
              : inventory.view || inventory.failed
                ? t.readOnly
                : undefined
        }
        action={products.length > 0 && create}
      >
        {products.length > 0 && (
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
      {inventory.failed && (
        <Notice error>
          {inventory.accessDenied ? t.accessDenied : t.error}{" "}
          <button className="workspace-button" onClick={inventory.refresh}>
            {c.retry}
          </button>
        </Notice>
      )}
      {!inventory.view ? (
        online && !inventory.failed && <ReportLoading label={t.loading} />
      ) : !products.length ? (
        <Empty title={t.empty} body={canManage ? t.emptyHint : t.readOnly} icon="inventory">
          {inventory.manageRequiresGold ? <GoldLink /> : create}
        </Empty>
      ) : (
        <section className="workspace-report" aria-labelledby="inventory-heading">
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
                            aria-label={p.name + " · " + t.history}
                            onClick={() => open("history", p)}
                          >
                            <bdi>{p.name}</bdi>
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
                            <bdi dir="ltr">{formatQuantity(p.on_hand_milli)}</bdi>{" "}
                            <bdi>{p.unit}</bdi>
                          </span>
                          <small>{t[state]}</small>
                        </div>
                        <div className="inventory-prices">
                          {(["price", "cost"] as const).map((key) => (
                            <div key={key} className={"inventory-" + key}>
                              <bdi dir="ltr">
                                {money(BigInt(key === "price" ? p.price_minor : p.cost_minor))}{" "}
                                {p.currency}
                              </bdi>
                              <small>{t[key]}</small>
                            </div>
                          ))}
                        </div>
                        {inventory.canManage && (
                          <div className="workspace-row-tools">
                            {!p.archived && (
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
                            <ActionMenu
                              className="ghost"
                              label={listCopy[lang].more + " · " + p.name}
                              icon={<EllipsisVertical aria-hidden="true" />}
                            >
                              {(close) => (
                                <>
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
                                  <button
                                    type="button"
                                    className="nav-menu-row"
                                    disabled={!canManage}
                                    onClick={() => {
                                      close();
                                      open("edit", p);
                                    }}
                                  >
                                    <Icon name="edit" />
                                    <span className="nav-menu-text">{t.edit}</span>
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
          vaultID={ledger.vault_id}
          session={inventory.session}
          photoRow={product ? photos.rows?.get(product.id) : undefined}
          photosFailed={photos.failed}
          retryPhotos={photos.refresh}
          canWrite={canManage}
          enabled={[...new Set([ledger.default_entry_currency, ...ledger.enabled_currencies])]}
          movements={inventory.view.movements.filter((m) => m.product_id === editor.product?.id)}
          onClose={() => setEditor(null)}
          onSaved={saved}
          onRefresh={inventory.refresh}
        />
      )}
    </>
  );
}
