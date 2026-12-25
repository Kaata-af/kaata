import { useMemo, useState } from "react";
import { useI18n } from "../../lib/i18n";
import { formatQuantity, parseQuantity, stockTotal, type StockLine } from "../../lib/mobile-domain";
import type { TallyStock } from "../../lib/web-inventory";
import { unitPrice, priceText, filterStock } from "./inventory-list";
import { inventoryCopy } from "./inventory-copy";
import { workspaceCopy } from "./copy";
import { useInventory } from "./use-inventory";
import { ProductPhoto, useProductPhotos } from "./ProductPhoto";
import { GoldLink } from "./WebPro";
import { Icon } from "./WorkspaceUI";
import "./Inventory.css";

type Draft = { id: string; quantity: string; price: string };
type Source =
  | { kind: "transaction"; original?: StockLine[]; previous: "in" | "out" }
  | { kind: "private"; entryID?: string }
  | { kind: "shared"; entryID?: string };

function parseDrafts(drafts: Draft[]) {
  const lines: StockLine[] = [];
  for (const { id, quantity, price } of drafts) {
    const qty_milli = parseQuantity(quantity),
      unit_minor = unitPrice(price);
    if (!qty_milli || unit_minor === null) return null;
    lines.push({ product_id: id, qty_milli, unit_minor });
  }
  return lines;
}
function amountFor(lines: StockLine[] | null) {
  if (!lines?.length) return null;
  const amount = stockTotal(lines);
  return amount > 0 && amount <= 999999999999 ? amount : null;
}

// Forms keep raw decimal text until save so an intermediate decimal point
// and an invalid quantity cannot turn into a different, valid stock change.
export function useStockPicker({
  vaultID,
  source,
  direction,
  currency,
  amount,
  setAmount,
  disabled,
}: {
  vaultID: string;
  source: Source;
  direction: "in" | "out" | null;
  currency: string;
  amount: string;
  setAmount: (amount: string) => void;
  disabled: boolean;
}) {
  const { lang } = useI18n();
  const c = workspaceCopy[lang],
    t = inventoryCopy[lang];
  const [selecting, setSelecting] = useState(false);
  const [query, setQuery] = useState("");
  const [edited, setEdited] = useState<Draft[] | null>(null);
  const entryID = source.kind !== "transaction" ? source.entryID : undefined;
  const txLines = source.kind === "transaction" ? source.original : undefined;
  const active = !!vaultID && !!(selecting || entryID || txLines?.length || edited);
  const inventory = useInventory(vaultID, active);
  const saved = entryID ? inventory.records?.get(source.kind + ":" + entryID) : null;
  const linked =
    (saved?.kind === "private" || saved?.kind === "shared") && !saved.voided ? saved : null;
  const original = txLines ?? linked?.stock ?? [];
  const originals = new Map(original.map((line) => [line.product_id, line.qty_milli]));
  const drafts =
    edited ??
    original.map((line) => ({
      id: line.product_id,
      quantity: formatQuantity(line.qty_milli),
      price: priceText(line.unit_minor),
    }));
  const lines = parseDrafts(drafts);
  const [manual, setManual] = useState(false);
  const total = amountFor(lines);
  const items = useMemo(
    () => new Map(inventory.view?.products.map((p) => [p.id, p])),
    [inventory.view],
  );
  const choices = useMemo(
    () =>
      filterStock(inventory.view?.products ?? [], query, "active")
        .sort((a, b) => a.name.localeCompare(b.name, lang))
        .slice(0, 100),
    [inventory.view, lang, query],
  );
  const hasLines = drafts.length > 0;
  const allowed =
    inventory.access.use &&
    !inventory.accessDenied &&
    (!inventory.view ||
      (inventory.canUse &&
        (inventory.permissions.includes("entry.amend") ||
          (!entryID && inventory.permissions.includes("entry.create")))));
  const invalid =
    (!allowed && edited !== null) ||
    !lines ||
    (allowed &&
      hasLines &&
      (!direction ||
        !inventory.view ||
        !allowed ||
        inventory.failed ||
        drafts.some((d) => !items.has(d.id))));
  const canChoose = !!direction && !!vaultID;
  const photoSession =
    selecting && canChoose && allowed && !disabled && inventory.view && !inventory.failed
      ? inventory.session
      : null;
  const photos = useProductPhotos(
    vaultID,
    photoSession,
    photoSession ? choices.map((p) => p.id) : [],
    0,
  );
  const checkingLink = !!(
    inventory.access.read &&
    entryID &&
    vaultID &&
    !inventory.view &&
    !inventory.failed
  );
  const before = source.kind === "transaction" ? source.previous : linked?.direction;
  const nextQty = (id: string, qty: number) =>
    (items.get(id)?.on_hand_milli ?? 0) -
    (before === "out" ? -1 : 1) * (originals.get(id) ?? 0) +
    (direction === "out" ? -1 : 1) * qty;
  const negative =
    lines &&
    [...new Set([...originals.keys(), ...lines.map((l) => l.product_id)])].some(
      (id) => nextQty(id, lines.find((l) => l.product_id === id)?.qty_milli ?? 0) < 0,
    );
  function change(next: Draft[]) {
    const previous = amountFor(parseDrafts(drafts));
    const updated = amountFor(parseDrafts(next));
    const automatic =
      !(source.kind === "shared" && source.entryID) &&
      !manual &&
      (!amount.trim() || (previous !== null && unitPrice(amount) === previous));
    // Unlinking an existing movement doesn't erase the agreed cash amount.
    if (automatic && (next.length || !original.length))
      setAmount(updated ? priceText(updated) : "");
    setEdited(next);
  }
  function manualAmount(value: string) {
    setManual(!!value);
    setAmount(value);
  }
  function link(date: string, preserveDate = false): TallyStock | undefined {
    if (
      !allowed ||
      source.kind === "transaction" ||
      !direction ||
      !lines ||
      (!lines.length && !original.length)
    )
      return;
    // Editing a note from another time zone must not move the stock date.
    if (linked && (preserveDate || source.kind === "shared")) date = linked.date;
    if (
      linked &&
      linked.direction === direction &&
      linked.date === date &&
      JSON.stringify(linked.stock) === JSON.stringify(lines)
    )
      return;
    return {
      kind: source.kind,
      stock: lines,
      direction,
      date,
      base_revision: linked?.revision ?? 0,
      voided: false,
    };
  }
  const warning = hasLines && total !== unitPrice(amount) && amount.trim();
  const picker = !inventory.access.read ? (
    edited ? (
      <GoldLink />
    ) : null
  ) : canChoose ? (
    <div className="stock-picker">
      {checkingLink && !selecting && <small role="status">{t.loading}</small>}
      {drafts.map((d) => {
        const p = items.get(d.id);
        const qty = parseQuantity(d.quantity);
        return (
          <div className="stock-line" key={d.id}>
            <div className="stock-line-heading">
              <strong>
                <bdi>{p?.name ?? t.product}</bdi>
                {p?.sku && (
                  <>
                    {" "}
                    · <bdi>{p.sku}</bdi>
                  </>
                )}
              </strong>
              <button
                type="button"
                className="workspace-icon-button"
                aria-label={t.unlink + " · " + p?.name}
                disabled={disabled || !allowed}
                onClick={() => change(drafts.filter((l) => l.id !== d.id))}
              >
                <Icon name="close" />
              </button>
            </div>
            <div className="inventory-pair">
              <label>
                {t.qty} · {p?.unit}
                <input
                  dir="ltr"
                  required
                  inputMode="decimal"
                  maxLength={16}
                  value={d.quantity}
                  aria-invalid={!qty}
                  disabled={disabled || !allowed || p?.archived}
                  onChange={(e) =>
                    change(
                      drafts.map((l) => (l.id === d.id ? { ...l, quantity: e.target.value } : l)),
                    )
                  }
                />
              </label>
              <label>
                {t.priceEach} · {currency}
                <input
                  dir="ltr"
                  required
                  inputMode="decimal"
                  maxLength={20}
                  value={d.price}
                  aria-invalid={unitPrice(d.price) === null}
                  disabled={disabled || !allowed}
                  onChange={(e) =>
                    change(drafts.map((l) => (l.id === d.id ? { ...l, price: e.target.value } : l)))
                  }
                />
              </label>
            </div>
            {p && p.currency !== currency && !d.price && <small>{t.different}</small>}
            {p?.archived && <small>{t.archived}</small>}
            {p && !!qty && (
              <small>
                {t.balance} <bdi dir="ltr">{formatQuantity(p.on_hand_milli)}</bdi> · {t.after}{" "}
                <bdi dir="ltr">{formatQuantity(nextQty(p.id, qty))}</bdi> <bdi>{p.unit}</bdi>
              </small>
            )}
          </div>
        );
      })}
      {hasLines && !!total && (
        <div className="stock-line-heading">
          <span>
            {t.lineTotal}{" "}
            <strong>
              <bdi dir="ltr">
                {priceText(total)} {currency}
              </bdi>
            </strong>
          </span>
          {!(source.kind === "shared" && source.entryID) && unitPrice(amount) !== total && (
            <button
              type="button"
              disabled={disabled || !allowed}
              className="workspace-button"
              onClick={() => {
                setManual(false);
                setAmount(priceText(total));
              }}
            >
              {t.useTotal}
            </button>
          )}
        </div>
      )}
      {warning && !(source.kind === "shared" && source.entryID) && <small>{t.priceMismatch}</small>}
      {negative && (
        <p role="status" className="inventory-result" data-negative>
          {t.negativeHint}
        </p>
      )}
      {hasLines && !lines && (
        <p className="inventory-error" role="alert">
          {t.invalid}
        </p>
      )}
      {drafts.length < 50 && allowed && (
        <button
          type="button"
          className="workspace-button"
          aria-expanded={selecting}
          disabled={disabled}
          onClick={() => {
            setQuery("");
            setSelecting((value) => !value);
          }}
        >
          <Icon name={selecting ? "close" : "inventory"} />
          {selecting ? c.close : t.select}
        </button>
      )}
      {!allowed && (inventory.useRequiresGold ? <GoldLink /> : <small>{t.readOnly}</small>)}
      {selecting && allowed && (
        <div className="stock-options">
          {source.kind !== "transaction" && <small>{t.tallyHint}</small>}
          {inventory.view ? (
            <>
              <input
                type="search"
                dir="auto"
                disabled={disabled}
                className="inventory-search"
                placeholder={t.search}
                aria-label={t.search}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              <ul>
                {choices.map((p) => {
                  const price = direction === "out" ? p.price_minor : p.cost_minor;
                  return (
                    <li key={p.id}>
                      {photoSession && (
                        <ProductPhoto
                          thumbnail
                          vaultID={vaultID}
                          session={photoSession}
                          item={photos.rows?.get(p.id)?.items[0]}
                        />
                      )}
                      <button
                        type="button"
                        disabled={disabled || drafts.some((d) => d.id === p.id)}
                        onClick={() => {
                          change([
                            ...drafts,
                            {
                              id: p.id,
                              quantity: "1",
                              price: p.currency === currency ? priceText(price) : "",
                            },
                          ]);
                          setSelecting(false);
                        }}
                      >
                        <span>
                          <bdi>{p.name}</bdi>{" "}
                          {p.sku && (
                            <small>
                              <bdi>{p.sku}</bdi>
                            </small>
                          )}
                        </span>
                        <span>
                          <bdi dir="ltr">{formatQuantity(p.on_hand_milli)}</bdi> <bdi>{p.unit}</bdi>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
              {!choices.length && <small>{query ? t.noResults : t.noChoices}</small>}
            </>
          ) : (
            !inventory.failed && <small>{t.loading}</small>
          )}
        </div>
      )}
      {inventory.failed && (
        <div className="inventory-error">
          {inventory.accessDenied ? t.accessDenied : t.error}{" "}
          <button
            type="button"
            className="workspace-button"
            disabled={disabled}
            onClick={inventory.refresh}
          >
            {c.retry}
          </button>
        </div>
      )}
      {hasLines && source.kind !== "shared" && <small>{t.linked}</small>}
    </div>
  ) : null;
  // A new sale keeps what each product cost that day, so a later catalog edit
  // cannot change its profit. The server keeps the cost of earlier lines.
  const costed = (lines ?? []).map((line) => {
    const product = items.get(line.product_id);
    return source.kind === "transaction" &&
      direction === "out" &&
      !originals.has(line.product_id) &&
      product?.currency === currency &&
      product.cost_minor > 0
      ? { ...line, unit_cost_minor: product.cost_minor }
      : line;
  });
  return {
    picker,
    lines: costed,
    link,
    manualAmount,
    locked: hasLines || !!linked?.stock.length || checkingLink,
    checkingLink,
    invalid,
    changed: edited !== null,
  };
}
