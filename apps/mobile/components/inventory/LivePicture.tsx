import type { Product } from "../../lib/inventory-model";
import { SamplePack } from "../InventoryArtwork";
import type { Inventory } from "../InventoryControls";
import { PhotoPreview } from "../TallyMediaPicker";
import { useProductImage } from "../ProductPhoto";
import { ProductPicture, type PictureOf } from "./parts";

/** The product's photo from this phone, fetched when it isn't here yet. */
function LivePicture({
  inventory,
  product,
  size,
  pinned,
  opens,
}: {
  inventory: Inventory;
  product: Product;
  size?: number;
  pinned?: boolean;
  /** On the product's own page a tap shows the whole photo. */
  opens?: boolean;
}) {
  const { uri, item } = useProductImage(inventory, product.id);
  return (
    <ProductPicture
      product={product}
      uri={uri}
      size={size}
      pinned={pinned}
      sending={item?.local && (item.local === "blocked" ? "failed" : "waiting")}
    >
      {opens && uri ? <PhotoPreview uri={uri} size={size} /> : undefined}
    </ProductPicture>
  );
}

/** One way to draw a product everywhere. The example shop has drawings instead. */
export const livePictures = (inventory?: Inventory, opens?: boolean): PictureOf =>
  function pictureOf(product, look) {
    return inventory ? (
      <LivePicture inventory={inventory} product={product} opens={opens} {...look} />
    ) : (
      <ProductPicture product={product} {...look}>
        <SamplePack sku={product.sku} />
      </ProductPicture>
    );
  };
