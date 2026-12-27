import { useContext, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "../../lib/i18n";
import {
  formatQuantity,
  metalUnitLabel,
  parseExchangeRate,
  parseQuantity,
  type StockLine,
} from "../../lib/mobile-domain";
import type { TallyStock } from "../../lib/web-inventory";
import type { ExchangeRates } from "../../lib/web-rates";
import { badRate } from "./exchange-quote";
import { unitPrice, priceText, filterStock } from "./inventory-list";
import { inventoryCopy } from "./inventory-copy";
import { RateField } from "./RateField";
import { saleBoard, saleRateDefaults } from "./rates-model";
import {
  amountFor,
  parseDrafts,
  ratesFor,
  repriced,
  suggestedPrice,
  withCosts,
  type Direction,
  type Rates,
  type StockDraft,
} from "./stock-draft";
import { workspaceCopy } from "./copy";
import { useRates } from "./useExchangeRates";
import { useOnline } from "./use-feed";
import { InventoryModuleVisible, useInventory } from "./use-inventory";
import { ProductPhoto, useProductPhotos } from "./ProductPhoto";
import { GoldLink } from "./WebPro";
import { Icon } from "./WorkspaceUI";
import { unsentCopy } from "./unsent-copy";
import "./Inventory.css";

type Source =
  | { kind: "transaction"; original?: StockLine[]; previous: Direction }
  | { kind: "private"; entryID?: string }
  | { kind: "shared"; entryID?: string };

const noRates: Rates = {};

export function useStockPicker({
  vaultID,
  source,
  direction,
  currency,
  amount,
  setAmount,
  disabled,
  autoSaleRate = false,
}: {
  vaultID: string;
  source: Source;
  direction: Direction | null;
  currency: string;
  amount: string;
  setAmount: (amount: string) => void;
  disabled: boolean;
  autoSaleRate?: boolean;
}) {
  const { lang } = useI18n();
  const { rates: live } = useRates();
  const board = useRef<ExchangeRates | null>(null);
  const showInventory = useContext(InventoryModuleVisible);
  const c = workspaceCopy[lang],
    t = inventoryCopy[lang];
  const [selecting, setSelecting] = useState(false);
  const [query, setQuery] = useState("");
  const [edited, setEdited] = useState<StockDraft[] | null>(null);
  // A rate converts into one currency only, so another one starts over.
  const [quotes, setQuotes] = useState({ currency, rates: noRates });
  const enteredRates = quotes.currency === currency ? quotes.rates : noRates;
  const entryID = source.kind !== "transaction" ? source.entryID : undefined;
  const txLines = source.kind === "transaction" ? source.original : undefined;
  const active = !!vaultID && !!(selecting || entryID || txLines?.length || edited);
  const online = useOnline();
  const inventory = useInventory(vaultID, active, online);
  const saved = entryID ? inventory.records?.get(source.kind + ":" + entryID) : null;
  const linked =
    (saved?.kind === "private" || saved?.kind === "shared") && !saved.voided ? saved : null;
  const original = txLines ?? linked?.stock ?? [];
  const originals = new Map(original.map((line) => [line.product_id, line]));
  const rawDrafts: StockDraft[] =
    edited ??
    original.map((line) => ({
      id: line.product_id,
      quantity: formatQuantity(line.qty_milli),
      price: priceText(line.unit_minor),
    }));
  const [manual, setManual] = useState(false);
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
  const sale = source.kind === "transaction" && direction === "out";
  const allowed =
    inventory.access.use &&
    !inventory.accessDenied &&
    (!inventory.view ||
      (inventory.canUse &&
        (inventory.permissions.includes("entry.amend") ||
          (!entryID && inventory.permissions.includes("entry.create")))));
  const defaultBoard = autoSaleRate && direction === "out" && vaultID && allowed ? live : null;

  // Keep automatic prices derived from the sale date and rate settings.
  function pricingFor(next: StockDraft[], entered = enteredRates) {
    const quoted = direction ? ratesFor(next, originals, items, direction, currency, sale) : [];
    const codes = quoted.map(({ code }) => code);
    board.current = saleBoard(board.current, defaultBoard, codes);
    const rates = saleRateDefaults(board.current, currency, codes, entered);
    const drafts =
      direction && rates !== entered ? repriced(next, items, direction, currency, rates) : next;
    const lines = parseDrafts(drafts);
    return { drafts, lines, quoted, rates, total: amountFor(lines) };
  }

  const { drafts, lines, quoted, rates, total } = pricingFor(rawDrafts);
  const hasLines = drafts.length > 0;
  const previousTotal = useRef(total);
  const needsRate = (draft: StockDraft) => {
    const code = items.get(draft.id)?.currency;
    return (
      !draft.price &&
      quoted.some((one) => one.code === code && one.price) &&
      !parseExchangeRate(rates[code!] ?? "")
    );
  };
  const invalid =
    (!allowed && edited !== null) ||
    !lines ||
    quoted.some(({ code }) => badRate(rates[code])) ||
    (allowed &&
      hasLines &&
      (!direction ||
        !inventory.view ||
        !allowed ||
        inventory.failed ||
        drafts.some((d) => !items.has(d.id))));
  const canChoose = !!direction && !!vaultID && (showInventory || hasLines || edited !== null);
  const photoSession =
    showInventory &&
    selecting &&
    canChoose &&
    allowed &&
    !disabled &&
    inventory.view &&
    !inventory.failed
      ? inventory.session
      : null;
  const photos = useProductPhotos(
    vaultID,
    photoSession,
    photoSession && online ? choices.map((p) => p.id) : [],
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
    (before === "out" ? -1 : 1) * (originals.get(id)?.qty_milli ?? 0) +
    (direction === "out" ? -1 : 1) * qty;
  const negative =
    lines &&
    [...new Set([...originals.keys(), ...lines.map((l) => l.product_id)])].some(
      (id) => nextQty(id, lines.find((l) => l.product_id === id)?.qty_milli ?? 0) < 0,
    );
  function updateAutomaticAmount(
    previous: number | null,
    updated: number | null,
    hasStock: boolean,
  ) {
    const automatic =
      !(source.kind === "shared" && source.entryID) &&
      !manual &&
      (!amount.trim() || (previous !== null && unitPrice(amount) === previous));
    // Unlinking an existing movement doesn't erase the agreed cash amount.
    if (automatic && (hasStock || !original.length))
      setAmount(updated ? priceText(updated) : "");
  }
  useLayoutEffect(() => {
    if (disabled || !allowed) return;
    const previous = previousTotal.current;
    previousTotal.current = total;
    if (edited !== null && previous !== total) updateAutomaticAmount(previous, total, hasLines);
  });
  function change(next: StockDraft[], entered = enteredRates) {
    const updated = pricingFor(next, entered).total;
    previousTotal.current = updated;
    updateAutomaticAmount(total, updated, next.length > 0);
    setEdited(next);
  }
  function changeRate(code: string, rate: string) {
    const next = { ...enteredRates, [code]: rate };
    setQuotes({ currency, rates: next });
    if (direction) change(repriced(rawDrafts, items, direction, currency, next), next);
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
      ...(linked ? { base_mutation: linked.mutation_id } : {}),
      voided: false,
    };
  }
  const warning = hasLines && total !== unitPrice(amount) && amount.trim();
  const loading = inventory.missing ? unsentCopy[lang].missing : t.loading;
  const picker = !inventory.access.read ? (
    edited ? (
      <GoldLink />
    ) : null
  ) : canChoose ? (
    <div className="stock-picker">
      {checkingLink && !selecting && <small role="status">{loading}</small>}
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
                onClick={() => change(rawDrafts.filter((l) => l.id !== d.id))}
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
                      rawDrafts.map((l) => (l.id === d.id ? { ...l, quantity: e.target.value } : l)),
                    )
                  }
                />
              </label>
              <label>
                {t.priceEach} · {metalUnitLabel(currency, lang)}
                <input
                  dir="ltr"
                  required
                  inputMode="decimal"
                  maxLength={20}
                  value={d.price}
                  aria-invalid={unitPrice(d.price) === null && !needsRate(d)}
                  disabled={disabled || !allowed}
                  onChange={(e) =>
                    change(
                      rawDrafts.map((l) =>
                        l.id === d.id ? { ...l, price: e.target.value, suggested: false } : l,
                      ),
                    )
                  }
                />
              </label>
            </div>
            {needsRate(d) && <small>{t.different}</small>}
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
      {quoted.map(({ code, price, cost }) => (
        <RateField
          key={code}
          currency={currency}
          code={code}
          rate={rates[code]}
          defaulted={rates[code] !== enteredRates[code]}
          hint={price && cost ? t.rateBoth : price ? t.ratePrice : t.rateCost}
          autoFocus={edited !== null && !rates[code]}
          disabled={disabled || !allowed}
          onChange={(rate) => changeRate(code, rate)}
        />
      ))}
      {hasLines && !!total && (
        <div className="stock-line-heading">
          <span>
            {t.lineTotal}{" "}
            <strong>
              <bdi dir="ltr">
                {priceText(total)} {metalUnitLabel(currency, lang)}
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
      {drafts.some((d) => !needsRate(d) && !parseDrafts([d])) && (
        <p className="inventory-error" role="alert">
          {t.invalid}
        </p>
      )}
      {showInventory && drafts.length < 50 && allowed && (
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
      {showInventory && selecting && allowed && (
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
                {choices.map((p) => (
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
                        const price = suggestedPrice(p, direction, currency, enteredRates);
                        change([...rawDrafts, { id: p.id, quantity: "1", price, suggested: true }]);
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
                ))}
              </ul>
              {!choices.length && <small>{query ? t.noResults : t.noChoices}</small>}
            </>
          ) : (
            !inventory.failed && <small>{loading}</small>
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
  return {
    picker,
    lines: sale ? withCosts(lines ?? [], originals, items, currency, rates) : (lines ?? []),
    link,
    manualAmount,
    locked: hasLines || !!linked?.stock.length || checkingLink,
    checkingLink,
    invalid,
    changed: edited !== null,
  };
}
