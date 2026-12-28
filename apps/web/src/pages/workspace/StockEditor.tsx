import type { ReactNode } from "react";
import { useToast } from "../../components/Toast";
import { useI18n } from "../../lib/i18n";
import type { InventoryRecord } from "../../lib/mobile-domain";
import { say, stockCopy } from "../../lib/mobile-stock";
import type { WebLedger } from "../../lib/web-ledger";
import type { MediaRow } from "../../lib/web-tally-media";
import type { WebVaultMember } from "../../lib/web-vault-settings";
import { workspaceCopy } from "./copy";
import { StockForm } from "./StockForm";
import { maySetSizes, StockSizes } from "./StockSizes";
import { stockWebCopy } from "./stock-web-copy";
import { useTallyWords } from "./tally-words";
import type { useStock } from "./use-stock";

export type StockTask =
  | { kind: "add"; name?: string; sku?: string }
  | { kind: "edit" | "sizes"; id: string };

/** The window over a page in which a product is written, or its sizes. A new product can
 *  go straight on to them. */
export function StockEditor({
  task,
  stock,
  ledger,
  members,
  online,
  photo,
  photoRow,
  onTask,
  onSaved,
}: {
  task: StockTask;
  stock: ReturnType<typeof useStock>;
  ledger: WebLedger;
  members?: readonly WebVaultMember[] | null;
  online: boolean;
  photo: (id: string) => ReactNode;
  photoRow?: MediaRow;
  onTask: (task?: StockTask) => void;
  onSaved: (record: InventoryRecord, added: boolean) => void;
}) {
  const { lang } = useI18n();
  const toast = useToast();
  const words = useTallyWords();
  const { inventory, canManage } = stock;
  const { session, view, records, refresh: onRefresh } = inventory;
  if (!session || !view) return null;
  const { products, movements } = view;
  const product = "id" in task ? products.find(({ id }) => id === task.id) : undefined;
  const onClose = () => onTask(undefined);
  function onBefore() {
    onClose();
    onRefresh();
    toast.push(stockWebCopy[lang].savedBefore, "success");
  }
  const place = { ledger, session, records, canWrite: canManage, onBefore, onRefresh, onClose };
  function saved(record: InventoryRecord, text: string | null, sent: boolean) {
    inventory.apply(record);
    onSaved(record, task.kind === "add");
    inventory.refresh();
    if (text !== null) toast.push(sent ? text : words.edit("savedLater"), "success");
  }
  if (task.kind === "sizes")
    return (
      product && (
        <StockSizes
          key={product.id}
          {...place}
          product={product}
          movements={movements}
          members={members}
          photo={photo(product.id)}
          transactions={inventory.transactions}
          onSaved={(record, sent) => {
            onClose();
            saved(record, stockCopy[lang].sizesSaved, sent);
          }}
        />
      )
    );
  return (
    <StockForm
      key={product?.id}
      {...place}
      product={product}
      products={products}
      seed={task.kind === "add" ? task : undefined}
      offerSizes={maySetSizes(ledger, records)}
      online={online}
      photoRow={photoRow}
      onSaved={(record, sent, sizes) => {
        onTask(sizes ? { kind: "sizes", id: record.id } : undefined);
        const name = record.kind === "product" ? record.name : "";
        saved(
          record,
          // Its sizes come next, and only then it is finished.
          sizes ? null : product ? workspaceCopy[lang].saved : say(lang, "productSaved", { name }),
          sent,
        );
      }}
    />
  );
}
