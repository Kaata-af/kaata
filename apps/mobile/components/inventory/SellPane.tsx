import { useEffect, useMemo, useState } from "react";
import { Keyboard } from "react-native";
import { inventoryCopy, inventoryPreviewCopy } from "../../lib/inventory-copy";
import type { Movement, Product } from "../../lib/inventory-model";
import { orderCatalog, productSearch } from "../../lib/inventory-view";
import { sameProductCode } from "../../lib/product-barcode";
import { onBill, saleFull } from "../../lib/sale-bill";
import type { Sale } from "../../lib/use-sale";
import type { DockScroll } from "../HomeTabBar";
import type { Inventory } from "../InventoryControls";
import { ProductBarcodeScanner } from "../ProductBarcodeScanner";
import { NoticeText, Notices } from "./Notices";
import { useLocaleText, type PictureOf } from "./parts";
import { SellList } from "./SellList";

const sizesOf = (product: Product) => product.sizes?.filter((size) => !size.retired) ?? [];

/** The shop's own products to sell, and the bill that grows from them. */
export function SellPane({
  inventory,
  products,
  movements,
  pins,
  problems,
  sale,
  locked,
  pictureOf,
  bottomClearance,
  dockScroll,
  onBill: openBill,
  onAdd,
  onAmountOnly,
  onMenu,
  onLocked,
  onReview,
  onTransactions,
}: {
  inventory?: Inventory;
  products: Product[];
  movements: Movement[];
  pins: ReadonlySet<string>;
  problems: number;
  sale: Sale;
  /** Selling from stock belongs to Gold. The products stay, and a tap says so. */
  locked: boolean;
  pictureOf: PictureOf;
  bottomClearance: number;
  dockScroll?: DockScroll;
  onBill: () => void;
  onAdd?: () => void;
  onAmountOnly: () => void;
  onMenu: (product: Product) => void;
  onLocked: () => void;
  onReview: () => void;
  onTransactions: () => void;
}) {
  const { locale } = useLocaleText();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const goods = useMemo(
    () => orderCatalog(products.filter(onBill), movements, "nameAsc", pins),
    [products, movements, pins],
  );
  const shown = useMemo(() => productSearch(goods, query), [goods, query]);
  // A search that finds one product has found what will be sold.
  const only =
    query.trim() && shown.length === 1 && sizesOf(shown[0]).length > 1 ? shown[0].id : null;
  const [folded, setFolded] = useState<string | null>(null);
  useEffect(() => {
    if (!sale.sold) return;
    setQuery("");
    setOpen(null);
    setFolded(null);
  }, [sale.sold]);
  const unfolded = open ?? (only !== folded ? only : null);
  const step = (product: Product, sizeId: string | undefined, by: 1 | -1) =>
    locked ? onLocked() : sale.stepProduct(product, sizeId, by);
  const find = (code: string) => {
    const match =
      goods.find((product) => product.sku === code) ??
      goods.find((product) => sameProductCode(product.sku, code));
    // One size is on the bill at once, and the next barcode can follow.
    if (match && sizesOf(match).length < 2) {
      setQuery("");
      return step(match, undefined, 1);
    }
    setFolded(null);
    setQuery(match?.sku ?? code);
    setOpen(match?.id ?? null);
  };
  const { items } = sale.sale;
  return (
    <SellList
      scrolling={{
        ...dockScroll,
        refreshing: inventory?.refreshing,
        onRefresh: inventory?.refresh,
      }}
      products={shown}
      pins={pins}
      chosen={sale.chosen}
      open={unfolded}
      onOpen={(id) => {
        setOpen(id);
        setFolded(id ? null : only);
      }}
      onStep={step}
      onQuantity={sale.writeProduct}
      onMenu={onMenu}
      query={query}
      onQuery={(text) => {
        setQuery(text);
        setOpen(null);
        setFolded(null);
      }}
      scanner={<ProductBarcodeScanner onScan={find} />}
      bill={
        items.length && !locked
          ? {
              items: items.length,
              totalMinor: sale.totals.totalMinor,
              currency: sale.sale.currency,
            }
          : undefined
      }
      onBill={() => {
        Keyboard.dismiss();
        openBill();
      }}
      onAddProduct={onAdd}
      onAmountOnly={() => {
        Keyboard.dismiss();
        onAmountOnly();
      }}
      pictureOf={pictureOf}
      notices={
        inventory ? (
          <>
            <Notices
              inventory={inventory}
              problems={problems}
              onReview={() => {
                Keyboard.dismiss();
                onReview();
              }}
              onTransactions={onTransactions}
            />
            {saleFull(sale.sale) && <NoticeText>{inventoryCopy[locale].limit}</NoticeText>}
          </>
        ) : (
          <NoticeText>{inventoryPreviewCopy[locale].preview}</NoticeText>
        )
      }
      bottomClearance={bottomClearance}
    />
  );
}
