import { useState } from "react";
import {
  billNumber,
  transactionTime,
  type InventoryRecord,
  type Movement,
  type Product,
} from "../../lib/mobile-domain";
import { inventoryKey } from "../../lib/web-inventory";
import type { WebSession } from "../../lib/web-auth";
import type { WebLedger } from "../../lib/web-ledger";
import { BookLine, type LinePanel } from "./BookLine";
import { inventoryCopy } from "./inventory-copy";
import { transactionsCopy } from "./transactions-copy";
import { recordBarButton } from "./RecordActions";
import { changeText } from "./StockCount";
import type { OpenTally } from "./Transactions";
import { useTallyWords } from "./tally-words";
import { UnsentMark } from "./UnsentWork";
import { useBookTally } from "./use-book-tally";

export type StockLinks = {
  stock?: ReadonlyMap<string, InventoryRecord>;
  supportsUndo?: boolean;
  permissions?: readonly string[];
  onOpenTransaction?: (id: string) => void;
  onOpenTally?: OpenTally;
  onAdjust?: () => void;
};

type HistoryProps = {
  ledger: WebLedger;
  session: WebSession;
  product: Product;
  links: StockLinks;
  canWrite: boolean;
  onAsk: (movement: Movement, revision: number) => void;
  undone: ReadonlySet<string>;
};

/** What a line of the history opens to: where the change came from, and its buttons. */
export function useMovementPanel(
  { ledger, session, product, links, canWrite, onAsk, undone }: HistoryProps,
  open: string,
) {
  const words = useTallyWords();
  const { lang, edit } = words;
  const t = inventoryCopy[lang];
  const tally = useBookTally(ledger, session, words, open, links.onOpenTally);
  const adjust = links.onAdjust && {
    label: t.adjust,
    icon: "edit" as const,
    disabled: !canWrite,
    onPress: links.onAdjust,
  };
  const restricted = edit("whyView", { owner: edit("ownerWord") });
  return function panel(m: Movement): LinePanel {
    const { id, kind } = m;
    if (kind === "sale" || kind === "purchase") {
      const openTransaction = links.onOpenTransaction;
      if (!openTransaction) return { says: [restricted] };
      const go = () => openTransaction(id);
      if (m.bill) {
        const number = m.billNumber || billNumber(id);
        return {
          says: [edit("whyBill", { number })],
          start: recordBarButton(
            { action: "openBill", values: { number: { text: number } } },
            words,
            go,
          ),
        };
      }
      return {
        says: [
          edit(kind === "purchase" ? "fromPurchase" : "fromSale", {
            date: words.date(transactionTime(m.date)),
          }),
        ],
        start: {
          label: edit(kind === "purchase" ? "openPurchase" : "openSale"),
          icon: "eye",
          onPress: go,
        },
      };
    }
    if (kind === "private" || kind === "shared") {
      const person = kind === "private" ? tally.people.get(id) : undefined;
      return {
        says: [
          person ? edit("fromTally", { name: person.name }) : edit("fromTallyOnly"),
          tally.failed === id && edit("failed"),
        ],
        start: tally.button(id, kind === "shared"),
      };
    }
    if (m.undoneByAdjustmentId || undone.has(id)) return { says: [edit("adjustUndone")] };
    if (m.undoesAdjustmentId) return { says: [edit("adjustIsUndo")] };
    if (product.archived) return { says: [edit("whyRemoved", { name: product.name })] };
    if (!adjust) return { says: [restricted] };
    if (kind === "opening") return { says: [edit("fromOpening")], start: adjust };
    const original = links.stock?.get(inventoryKey({ kind: "adjustment", id }));
    if (!original?.revision) return { says: [edit("whySending")] };
    if (!links.supportsUndo || !links.permissions?.includes("inventory.manage"))
      return { says: [edit("adjustAgain")], start: adjust };
    if (product.on_hand_milli - m.delta_milli < 0)
      return { says: [edit("undoAdjustShort")], start: adjust };
    return {
      says: [edit("adjustWhy")],
      end: {
        label: edit("undoAdjust"),
        icon: "undo",
        disabled: !canWrite,
        onPress: () => onAsk(m, original.revision),
      },
    };
  };
}

export function StockHistory({ movements, ...props }: HistoryProps & { movements: Movement[] }) {
  const { product, undone } = props;
  const [open, setOpen] = useState("");
  const words = useTallyWords();
  const { lang, edit } = words;
  const t = inventoryCopy[lang];
  const tc = transactionsCopy[lang];
  const panel = useMovementPanel(props, open);
  return (
    <ul className="inventory-history">
      {movements.map((m) => {
        // One tally or sale can move two sizes of the same product.
        const key = m.kind + ":" + m.id + (m.size_id ? ":" + m.size_id : "");
        const kind = m.kind === "sale" || m.kind === "purchase" ? tc[m.kind] : t[m.kind];
        // An undo carries the reason of the change that it undid: "Broken, + 1 tray" would be wrong.
        const name = m.undoesAdjustmentId ? edit("undoOf", { what: m.note || kind }) : kind;
        const change = changeText(product, m, lang);
        const date = m.date && words.date(transactionTime(m.date));
        return (
          <BookLine
            key={key}
            id={key}
            open={open === key}
            panel={() => panel(m)}
            label={words.list([name, change, date].filter(Boolean))}
            data-undone={!!m.undoneByAdjustmentId || undone.has(m.id) || undefined}
            onToggle={() => setOpen(open === key ? "" : key)}
          >
            <div>
              <strong>{name}</strong>
              {date && <time dateTime={m.date}>{date}</time>}
              <UnsentMark id={m.id} />
              {m.note && !m.undoesAdjustmentId && <p dir="auto">{m.note}</p>}
            </div>
            <strong dir={product.sizes ? undefined : "ltr"}>{change}</strong>
          </BookLine>
        );
      })}
    </ul>
  );
}
