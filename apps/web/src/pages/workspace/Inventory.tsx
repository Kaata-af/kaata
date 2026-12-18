import { useMemo, useState } from "react";
import { useI18n } from "../../lib/i18n";
import { useToast } from "../../components/Toast";
import { formatQuantity, type InventoryRecord, type Product } from "../../lib/mobile-domain";
import type { WebLedger } from "../../lib/web-ledger";
import { limitedWebBook } from "../../lib/web-visibility";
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
  return (
    <section className="inventory" aria-labelledby="inventory-heading">
      <header className="inventory-heading">
        <div>
          <h2 id="inventory-heading">{t.title}</h2>
          <p>
            {inventory.manageRequiresGold
              ? t.goldReadOnly
              : inventory.canManage
                ? t.hint
                : t.readOnly}
          </p>
        </div>
        {inventory.canManage && (
          <button
            type="button"
            className="workspace-button primary"
            disabled={!canManage}
            onClick={() => setEditor({ action: "create", product: null })}
          >
            <Icon name="plus" />
            {t.add}
          </button>
        )}
      </header>
      {inventory.failed && (
        <Notice error>
          {inventory.accessDenied ? t.accessDenied : t.error}{" "}
          <button className="workspace-button" onClick={inventory.refresh}>
            {c.retry}
          </button>
        </Notice>
      )}
      {!inventory.view ? (
        online && !inventory.failed && <p role="status">{t.loading}</p>
      ) : !products.length ? (
        <Empty title={t.empty} body={canManage ? t.emptyHint : t.readOnly} icon="inventory">
          {inventory.manageRequiresGold && <GoldLink />}
        </Empty>
      ) : (
        <>
          <div className="inventory-summary" role="group" aria-label={t.title}>
            {(["active", "low", "out", "archived"] as const).map((key) => (
              <button
                key={key}
                type="button"
                aria-pressed={filter === key}
                data-filter={key}
                onClick={() => {
                  setFilter(key);
                  setLimit(50);
                }}
              >
                <span>{t[key]}</span>
                <strong>{filterStock(products, "", key).length}</strong>
              </button>
            ))}
          </div>
          <div className="inventory-heading">
            <input
              aria-label={t.search}
              className="inventory-search"
              type="search"
              dir="auto"
              placeholder={t.search}
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setLimit(50);
              }}
            />
            <button
              type="button"
              onClick={download}
              className="workspace-button"
              disabled={!visible.length || inventory.failed}
            >
              {c.export}
            </button>
          </div>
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
            <ul className="inventory-list">
              {displayed.map((p) => {
                const state = stockState(p);
                return (
                  <li key={p.id}>
                    <div className="inventory-item">
                      {inventory.session && (
                        <ProductPhoto
                          thumbnail
                          vaultID={ledger.vault_id}
                          session={inventory.session}
                          item={photos.rows?.get(p.id)?.items[0]}
                        />
                      )}
                      <div className="inventory-identity">
                        <strong dir="auto">{p.name}</strong>
                        <span>
                          {p.sku && <bdi>{p.sku}</bdi>} {p.category && <bdi>{p.category}</bdi>}
                        </span>
                      </div>
                    </div>
                    <div className="inventory-balance" data-state={state}>
                      <strong>
                        <bdi dir="ltr">{formatQuantity(p.on_hand_milli)}</bdi> <bdi>{p.unit}</bdi>
                      </strong>
                      <span>{t[state]}</span>
                    </div>
                    <div className="inventory-prices">
                      <span>
                        {t.price}{" "}
                        <bdi dir="ltr">
                          {money(BigInt(p.price_minor))} {p.currency}
                        </bdi>
                      </span>
                      <span>
                        {t.cost}{" "}
                        <bdi dir="ltr">
                          {money(BigInt(p.cost_minor))} {p.currency}
                        </bdi>
                      </span>
                    </div>
                    <div className="inventory-actions">
                      <button
                        type="button"
                        className="workspace-button"
                        onClick={() => open("history", p)}
                      >
                        {t.history}
                      </button>
                      {inventory.canManage && !p.archived && (
                        <button
                          type="button"
                          className="workspace-button"
                          disabled={!canManage}
                          onClick={() => open("adjust", p)}
                        >
                          {t.adjust}
                        </button>
                      )}
                      {inventory.canManage && (
                        <button
                          type="button"
                          className="workspace-icon-button"
                          aria-label={c.edit + " · " + p.name}
                          disabled={!canManage}
                          onClick={() => open("edit", p)}
                        >
                          <Icon name="edit" />
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          {visible.length > limit && (
            <button
              className="workspace-button inventory-more"
              type="button"
              onClick={() => setLimit((n) => n + 50)}
            >
              {transactions.more}
            </button>
          )}
        </>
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
    </section>
  );
}
