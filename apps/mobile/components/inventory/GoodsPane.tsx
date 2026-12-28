import { useEffect, useMemo, useRef, useState } from "react";
import { Keyboard, type FlatList } from "react-native";
import { inventoryCopy, inventoryPreviewCopy } from "../../lib/inventory-copy";
import type { Movement, Product } from "../../lib/inventory-model";
import {
  catalogOrders,
  orderCatalog,
  productSearch,
  stockLevel,
  stockProblem,
  type CatalogOrder,
} from "../../lib/inventory-view";
import { sameProductCode, soughtProduct } from "../../lib/product-barcode";
import { say } from "../../lib/stock-text";
import { stockValue } from "../../lib/stock-value";
import { transactionCopy } from "../../lib/transaction-copy";
import { BottomSheet } from "../BottomSheet";
import { Button } from "../Button";
import { EmptyState } from "../EmptyState";
import type { DockScroll } from "../HomeTabBar";
import type { Inventory } from "../InventoryControls";
import { FLOATING_ADD_CLEARANCE, FloatingAddButton } from "../NewBillButton";
import { ProductBarcodeScanner } from "../ProductBarcodeScanner";
import { GoodsList, type GoodsFilter } from "./GoodsList";
import { NoticeText, Notices } from "./Notices";
import { useLocaleText, type PictureOf } from "./parts";

/** The shop's own products in the list, with search, filters and order. */
export function GoodsPane({
  inventory,
  products,
  movements,
  pins,
  problems,
  pictureOf,
  bottomClearance,
  dockScroll,
  add,
  added,
  onOpen,
  onMenu,
  onValue,
  onReview,
  onTransactions,
}: {
  inventory?: Inventory;
  products: Product[];
  movements: Movement[];
  pins: ReadonlySet<string>;
  problems: number;
  pictureOf: PictureOf;
  bottomClearance: number;
  dockScroll?: DockScroll;
  add?: { locked: boolean; run: (sought?: { name?: string; sku?: string }) => void };
  /** The product that was added last. */
  added?: string;
  onOpen: (product: Product) => void;
  onMenu: (product: Product) => void;
  onValue: () => void;
  onReview: () => void;
  onTransactions: () => void;
}) {
  const { c, rtl, locale } = useLocaleText();
  const copy = inventoryCopy[locale];
  const tx = transactionCopy[locale];
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<GoodsFilter>("all");
  const [order, setOrder] = useState<CatalogOrder>("nameAsc");
  const [sorting, setSorting] = useState(false);
  const list = useRef<FlatList<Product>>(null);
  const toTop = () => list.current?.scrollToOffset({ offset: 0, animated: false });
  const select = (next: GoodsFilter) => {
    setFilter(next);
    toTop();
  };
  const groups = useMemo(() => {
    const found: Record<GoodsFilter, Product[]> = { all: [], low: [], out: [], removed: [] };
    for (const product of orderCatalog(products, movements, order, pins)) {
      const level = stockLevel(product);
      if (level === "archived") found.removed.push(product);
      else {
        found.all.push(product);
        if (level === "low") found.low.push(product);
        else if (level !== "onHand") found.out.push(product);
      }
    }
    return found;
  }, [products, movements, order, pins]);
  const shown = useMemo(() => productSearch(groups[filter], query), [groups, filter, query]);
  const [scanned, setScanned] = useState<string>();
  const missing = useMemo(
    () => !!query.trim() && !productSearch(products, query).length,
    [products, query],
  );
  const arrived = products.some((product) => product.id === added) ? added : undefined;
  useEffect(() => {
    // A new product that the search doesn't find stands in the whole list.
    if (arrived && missing) setQuery("");
  }, [arrived]);
  const value = useMemo(() => stockValue(products), [products]);
  const find = (code: string) => {
    const match =
      products.find((product) => product.sku === code) ??
      products.find((product) => sameProductCode(product.sku, code));
    setQuery(match?.sku ?? code);
    setScanned(match ? undefined : code);
    select(match?.archived ? "removed" : "all");
    if (match) onOpen(match);
  };
  return (
    <>
      <GoodsList
        {...dockScroll}
        list={list}
        products={shown}
        pins={pins}
        counts={{
          all: groups.all.length,
          low: groups.low.length,
          out: groups.out.length,
          removed: groups.removed.length,
        }}
        filter={filter}
        onFilter={select}
        query={query}
        onQuery={(text) => {
          setQuery(text);
          toTop();
        }}
        scanner={<ProductBarcodeScanner onScan={find} />}
        value={groups.all.length ? value : undefined}
        onValue={onValue}
        sorted={order !== "nameAsc"}
        onSort={() => {
          Keyboard.dismiss();
          setSorting(true);
        }}
        onOpen={onOpen}
        onMenu={onMenu}
        noteOf={(product) =>
          stockProblem(product)
            ? { text: tx.review, attention: true }
            : product.status === "pending" && inventory?.onlineAccount
              ? { text: tx.pending }
              : undefined
        }
        pictureOf={pictureOf}
        refreshing={inventory?.refreshing}
        onRefresh={inventory?.refresh}
        bottomClearance={bottomClearance + (add ? FLOATING_ADD_CLEARANCE : 0)}
        notices={
          inventory ? (
            <Notices
              inventory={inventory}
              problems={problems}
              onReview={() => {
                Keyboard.dismiss();
                onReview();
              }}
              onTransactions={onTransactions}
            />
          ) : (
            <NoticeText>{inventoryPreviewCopy[locale].preview}</NoticeText>
          )
        }
        empty={
          !products.length ? (
            <EmptyState
              icon="cube-outline"
              isRTL={rtl}
              title={c.sellEmpty}
              subtitle={add ? c.addHint : undefined}
            />
          ) : (
            <EmptyState
              size="inline"
              isRTL={rtl}
              title={query.trim() ? say(locale, "notFound", { text: query.trim() }) : c.noneHere}
              action={
                query || filter !== "all" ? (
                  <Button
                    variant="secondary"
                    label={c.showAll}
                    onPress={() => {
                      setQuery("");
                      select("all");
                    }}
                  />
                ) : undefined
              }
            />
          )
        }
      />
      {add && (
        <FloatingAddButton
          testID="inventory-add-product"
          label={c.addProduct}
          accessibilityLabel={add.locked ? `${c.addProduct} · ${c.needsGold}` : undefined}
          iconName={add.locked ? "lock-closed-outline" : undefined}
          bottomClearance={bottomClearance}
          onPress={() => add.run(missing ? soughtProduct(query, scanned) : undefined)}
        />
      )}
      <BottomSheet
        visible={sorting}
        title={c.sort}
        onDismiss={() => setSorting(false)}
        actions={catalogOrders.map((key) => ({
          label: copy[key],
          icon: key === order ? "checkmark" : undefined,
          onPress: () => {
            setOrder(key);
            toTop();
          },
        }))}
      />
    </>
  );
}
