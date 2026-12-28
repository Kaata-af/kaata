import { StyleSheet, Text, View } from "react-native";
import { editText } from "../../lib/edit-text";
import type { Product } from "../../lib/inventory-model";
import { space } from "../../lib/tokens";
import { BottomSheet } from "../BottomSheet";
import { p, ProductPicture, StockLeft, useLocaleText, VerbTiles, type Verb } from "./parts";

/** Holding a product opens this, in both lists. Everything in it is also on the
 *  product's own page, so nobody has to know about holding. */
export function ProductMenu({
  product,
  uri,
  pinned,
  verbs,
  onVerb,
  onOpen,
  onPin,
  onEdit,
  onRemove,
  onDismiss,
}: {
  product: Product | null;
  uri?: string;
  pinned: boolean;
  verbs: readonly Verb[];
  onVerb: (verb: Verb) => void;
  onOpen: () => void;
  onPin: () => void;
  onEdit?: () => void;
  onRemove?: () => void;
  onDismiss: () => void;
}) {
  const { c, row, dir } = useLocaleText();
  return (
    <BottomSheet
      visible={!!product}
      onDismiss={onDismiss}
      actions={[
        { label: c.openProduct, icon: "eye-outline", onPress: onOpen },
        {
          label: pinned ? c.unpin : c.pin,
          icon: pinned ? "pin" : "pin-outline",
          onPress: onPin,
        },
        ...(onEdit
          ? [{ label: editText("edit"), icon: "create-outline" as const, onPress: onEdit }]
          : []),
        ...(onRemove
          ? [
              {
                label: editText("removeFromList"),
                icon: "archive-outline" as const,
                onPress: onRemove,
              },
            ]
          : []),
      ]}
    >
      {product && (
        <View style={s.top}>
          <View style={[s.product, row]}>
            <ProductPicture product={product} uri={uri} />
            <View style={p.grow}>
              <Text style={[p.title, dir]}>{product.name}</Text>
              <StockLeft product={product} />
            </View>
          </View>
          {verbs.length > 0 && <VerbTiles verbs={verbs} onPress={onVerb} />}
        </View>
      )}
    </BottomSheet>
  );
}

const s = StyleSheet.create({
  top: { paddingHorizontal: space.xl, paddingBottom: space.sm, gap: space.lg },
  product: { alignItems: "center", gap: space.md },
});
