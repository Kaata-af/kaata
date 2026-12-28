import { useState, type ReactNode } from "react";
import { useToast } from "../../components/Toast";
import { convertMilli } from "../../lib/mobile-domain";
import { lineText, signedText, stockText } from "../../lib/mobile-stock";
import type { WebSession } from "../../lib/web-auth";
import type { WebLedger } from "../../lib/web-ledger";
import { saveSales, saveStock } from "../../lib/web-record-saves";
import type { Transaction } from "../../lib/web-transactions";
import { workspaceCopy } from "./copy";
import { inventoryCopy } from "./inventory-copy";
import { StockMoney, useStockWords } from "./StockParts";
import {
  arrivedStock,
  arrivedTrade,
  isTrade,
  readSending,
  stockSendingKey,
  thisTab,
  type Sending,
  type StockChange,
  type StockSaved,
} from "./stock-sending";
import { stockWebCopy } from "./stock-web-copy";
import { TallyDialog } from "./TallyFields";
import { useTallyWords } from "./tally-words";
import { transactionsCopy } from "./transactions-copy";
import { useOneSave } from "./use-one-save";
import type { useStock } from "./use-stock";
import "./StockMove.css";

type Props = {
  ledger: WebLedger;
  inventory: ReturnType<typeof useStock>["inventory"];
  photo: (id: string) => ReactNode;
  /** Whether somebody opened one of the forms. */
  open: boolean;
  onClose: () => void;
  /** The forms that change the stock. */
  children: ReactNode;
};

/** What this tab sent without learning whether it arrived comes before every form. Written a
 *  second time it could be there twice. */
export function StockUnsure(props: Props) {
  const { ledger, inventory } = props;
  const { session, view } = inventory;
  if (!session || !view) return null;
  const key = stockSendingKey(session.account_id, ledger.vault_id);
  return <Forms key={key} {...props} session={session} storageKey={key} />;
}

function Forms({
  ledger,
  inventory,
  photo,
  session,
  storageKey,
  open,
  onClose,
  children,
}: Props & { session: WebSession; storageKey: string }) {
  const read = () => readSending(thisTab, storageKey);
  // The page was gone while something was on its way, or a form was closed without an answer.
  const [kept, setKept] = useState(read);
  const [was, setWas] = useState(open);
  const [next, setNext] = useState(false);
  if (open !== was) {
    setWas(open);
    setNext(open);
    if (open && !kept) setKept(read());
  }
  if (!kept) return children;
  return (
    <Unsure
      key={kept.change.mutation_id}
      {...{ ledger, inventory, photo, session, sending: kept }}
      onDone={() => {
        setKept(undefined);
        // The form that somebody just asked for comes now. An older one is what was sent.
        if (!next) onClose();
      }}
      onClose={() => {
        setKept(undefined);
        onClose();
      }}
    />
  );
}

function Unsure({
  ledger,
  inventory,
  photo,
  session,
  sending,
  onDone,
  onClose,
}: Omit<Props, "open" | "children"> & {
  session: WebSession;
  sending: Sending;
  onDone: () => void;
}) {
  const { c, lang } = useStockWords();
  const w = workspaceCopy[lang];
  const t = inventoryCopy[lang];
  const words = useTallyWords();
  const toast = useToast();
  const { change, base } = sending;
  const arrived = (sent: StockChange): StockSaved | undefined =>
    isTrade(sent)
      ? arrivedTrade(sent, inventory.transactions)
      : arrivedStock(sent, inventory.records);
  const productID = isTrade(change)
    ? change.stock?.[0]?.product_id
    : change.kind === "adjustment"
      ? change.product_id
      : change.id;
  const product = inventory.view?.products.find(({ id }) => id === productID);
  const name = change.kind === "product" ? change.name : product?.name;
  const [title, saved] = isTrade(change)
    ? change.kind === "sale"
      ? [c.sell, c.soldSaved]
      : [c.buy, c.bought]
    : change.kind === "product"
      ? [change.base_revision ? t.edit : c.addProduct, w.saved]
      : [c.correct, c.corrected];
  const { busy, error, again, save } = useOneSave<StockChange, StockSaved>({
    session,
    ledger,
    base,
    first: change,
    send: async (place, sent) =>
      isTrade(sent)
        ? (await saveSales(place, [sent]))[0]
        : saveStock(place, sent, base ? { mutation_id: base } : null, name),
    arrived,
    onSaved(row, sent) {
      if (isTrade(change)) inventory.applySales([row as Transaction]);
      else inventory.apply(row as Parameters<typeof inventory.apply>[0]);
      inventory.refresh();
      onDone();
      toast.push(sent ? saved : words.edit("savedLater"), "success");
    },
    onBefore() {
      inventory.refresh();
      onDone();
      toast.push(stockWebCopy[lang].savedBefore, "success");
    },
    onRefresh: inventory.refresh,
  });
  // It is there already, so there is nothing to ask.
  if (!busy && arrived(change)) return null;
  const line = isTrade(change) ? change.stock?.[0] : undefined;
  return (
    <TallyDialog
      className="stock-unsure"
      title={title}
      submit={busy ? w.saving : w.retry}
      ready={!!again}
      busy={busy}
      touched={!!again}
      line={{ text: error || transactionsCopy[lang].uncertain, alert: true }}
      onBack={onClose}
      onSubmit={() => {
        if (again) void save(again);
      }}
      onClose={onClose}
    >
      <div className="stock-move-product">
        {photo(productID ?? "")}
        <div>
          <strong>
            <bdi>{name}</bdi>
          </strong>
          {isTrade(change) ? (
            <p>
              {line && (
                <>
                  <bdi>{lineText(lang, product, line)}</bdi>
                  {" · "}
                </>
              )}
              <StockMoney minor={change.amount_minor} currency={change.currency} />
            </p>
          ) : (
            change.kind === "adjustment" &&
            product && (
              <p>
                <bdi>
                  {signedText(
                    lang,
                    change.delta_milli > 0,
                    stockText(
                      lang,
                      product,
                      convertMilli(change.delta_milli, change.size_factor ?? 1),
                    ),
                  )}
                </bdi>
                {" · "}
                <bdi>{change.note}</bdi>
              </p>
            )
          )}
        </div>
      </div>
    </TallyDialog>
  );
}
