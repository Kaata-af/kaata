import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { editText } from "../../lib/edit-text";
import type { Product } from "../../lib/inventory-model";
import { space } from "../../lib/tokens";
import { BottomSheet } from "../BottomSheet";
import {
  p,
  StockLeft,
  useLocaleText,
  VerbTiles,
  type IconName,
  type PictureOf,
  type Verb,
} from "./parts";

/** Holding a product opens this, in both lists. Everything in it is also on the
 *  product's own page, so nobody has to know about holding. */
export function ProductMenu({
  product: held,
  pictureOf,
  pinned,
  verbs,
  locked,
  manageLocked,
  onVerb,
  onOpen,
  onPin,
  onEdit,
  onRemove,
  onDismiss,
}: {
  product: Product | null;
  pictureOf: PictureOf;
  pinned: boolean;
  verbs: readonly Verb[];
  locked?: (verb: Verb) => boolean;
  /** Changing the product needs Gold. */
  manageLocked?: boolean;
  onVerb: (verb: Verb) => void;
  onOpen: () => void;
  onPin?: () => void;
  onEdit?: () => void;
  onRemove?: () => void;
  onDismiss: () => void;
}) {
  const { c, row, dir } = useLocaleText();
  // The sheet still shows it while it moves out.
  const [product, setProduct] = useState(held);
  if (held && held !== product) setProduct(held);
  const action = (label: string, icon: IconName, onPress?: () => void) =>
    onPress ? [{ label, icon, onPress }] : [];
  const lock = (icon: IconName): IconName => (manageLocked ? "lock-closed-outline" : icon);
  return (
    <BottomSheet
      visible={!!held}
      onDismiss={onDismiss}
      actions={[
        ...action(c.openProduct, "eye-outline", onOpen),
        ...action(pinned ? c.unpin : c.pin, pinned ? "pin" : "pin-outline", onPin),
        ...action(editText("edit"), lock("create-outline"), onEdit),
        ...action(editText("removeFromList"), lock("archive-outline"), onRemove),
      ]}
    >
      {product && (
        <View style={s.top}>
          <View style={[s.product, row]}>
            {pictureOf(product)}
            <View style={p.grow}>
              <Text style={[p.title, dir]}>{product.name}</Text>
              <StockLeft product={product} />
            </View>
          </View>
          {verbs.length > 0 && <VerbTiles verbs={verbs} locked={locked} onPress={onVerb} />}
        </View>
      )}
    </BottomSheet>
  );
}

const s = StyleSheet.create({
  top: { paddingHorizontal: space.xl, paddingBottom: space.sm, gap: space.lg },
  product: { alignItems: "center", gap: space.md },
});
