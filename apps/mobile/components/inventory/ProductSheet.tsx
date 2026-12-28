import type { ReactNode } from "react";
import { View } from "react-native";
import { editText } from "../../lib/edit-text";
import { formatDate } from "../../lib/format";
import { inventoryCopy } from "../../lib/inventory-copy";
import type { Movement, Product } from "../../lib/inventory-model";
import { stockProblem } from "../../lib/inventory-view";
import type { productRights } from "../../lib/product-rights";
import { movementText } from "../../lib/stock-text";
import { space } from "../../lib/tokens";
import { transactionCopy } from "../../lib/transaction-copy";
import { transactionTime } from "../../lib/transaction-view";
import { Button } from "../Button";
import type { Inventory } from "../InventoryControls";
import { ProtectedModal } from "../ProtectedModal";
import { useSheetMotionPreference } from "../SheetBackdrop";
import { SheetSurface } from "../SheetSurface";
import { ToastHost } from "../Toast";
import { changeKey, changeStatus, changeTitle } from "./HistorySheet";
import { NoticeText } from "./Notices";
import { p, useLocaleText, type PictureOf, type Verb } from "./parts";
import { ProductPage } from "./ProductPage";

const LATEST = 3;

/** The product's page with this shop's own data in it. */
export function ProductSheet({
  product,
  inventory,
  history,
  rights,
  locked,
  manageLocked,
  busy,
  pinned,
  pictureOf,
  onPin,
  onVerb,
  onSizes,
  onHistory,
  onEdit,
  onListed,
  onReview,
  onSignIn,
  close,
  children,
}: {
  product: Product;
  inventory?: Inventory;
  /** Its movements, the latest first. */
  history: Movement[];
  rights: ReturnType<typeof productRights>;
  locked: (verb: Verb) => boolean;
  manageLocked: boolean;
  /** Being taken off the list or put back. */
  busy: boolean;
  pinned: boolean;
  pictureOf: PictureOf;
  onPin?: () => void;
  onVerb: (verb: Verb) => void;
  onSizes: () => void;
  /** The whole history, with this line open. */
  onHistory: (start?: string) => void;
  onEdit: () => void;
  onListed: (listed: boolean) => void;
  onReview: () => void;
  onSignIn?: () => void;
  close: () => void;
  /** What opens over this page. It keeps what was typed while the app is locked. */
  children?: ReactNode;
}) {
  const { locale } = useLocaleText();
  const reduced = useSheetMotionPreference();
  const online = inventory?.onlineAccount ?? false;
  const problem = stockProblem(product);
  const tx = transactionCopy[locale];
  const waiting = product.status === "pending" && (online ? tx.pending : tx.local);
  const { manage } = rights;
  const pages = manage && !product.archived;
  return (
    <ProtectedModal
      sheet={busy ? "locked" : "dismissible"}
      visible
      animationType={reduced ? "none" : "slide"}
      onRequestClose={close}
      over={children}
    >
      <SheetSurface fullScreen style={p.page}>
        <View style={p.grow}>
          <ProductPage
            product={product}
            pictureOf={pictureOf}
            pinned={pinned}
            verbs={rights.verbs}
            locked={locked}
            manageLocked={manageLocked}
            busy={busy}
            refresh={
              inventory && {
                running: inventory.refreshing,
                run: () => {
                  if (inventory.isCurrent()) void inventory.refresh();
                },
              }
            }
            changes={history.slice(0, LATEST).map((m) => ({
              id: changeKey(m),
              // The reason says more than that it was a correction.
              title:
                (m.kind === "adjustment" && !m.undoesAdjustmentId && m.note) ||
                changeTitle(m, locale),
              date: m.date && formatDate(transactionTime(m.date)),
              incoming: m.delta_milli > 0,
              count: movementText(locale, product, m),
              status: changeStatus(m, locale, online),
            }))}
            notices={
              problem || waiting || rights.onlyLooking ? (
                <View style={{ gap: space.sm }}>
                  {!!waiting && <NoticeText>{waiting}</NoticeText>}
                  {rights.onlyLooking && inventory && (
                    onSignIn ? (
                      <>
                        <NoticeText>{editText("signedOut")}</NoticeText>
                        <Button
                          variant="secondary"
                          label={editText("signIn")}
                          onPress={() => {
                            close();
                            onSignIn();
                          }}
                        />
                      </>
                    ) : (
                      <NoticeText>{editText("whyView", { owner: editText("ownerWord") })}</NoticeText>
                    )
                  )}
                  {problem && (
                    <NoticeText attention>
                      {product.status === "conflict" ? tx.conflict : tx.blocked}
                    </NoticeText>
                  )}
                  {problem && inventory?.canManage && (
                    <Button
                      variant="secondary"
                      icon="alert-circle-outline"
                      label={inventoryCopy[locale].review}
                      onPress={onReview}
                    />
                  )}
                </View>
              ) : undefined
            }
            onBack={close}
            onPin={onPin}
            onVerb={onVerb}
            onSizes={pages ? onSizes : undefined}
            onChange={(change) => onHistory(change.id)}
            onHistory={() => onHistory()}
            onEdit={manage ? onEdit : undefined}
            onRemove={pages ? () => onListed(false) : undefined}
            onBringBack={manage && product.archived ? () => onListed(true) : undefined}
          />
          {/* A message of the page behind would lie under this sheet. */}
          <ToastHost bottom={space.md} />
        </View>
      </SheetSurface>
    </ProtectedModal>
  );
}
