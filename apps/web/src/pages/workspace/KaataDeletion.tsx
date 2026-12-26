import { Trash2 } from "lucide-react";
import { useState } from "react";
import { formatBillDate, localDigits } from "../../lib/customer-dates";
import { useI18n, type Lang } from "../../lib/i18n";
import { restoreDaysLeft, restoreDeadline } from "../../lib/mobile-domain";
import type { WebVault } from "../../lib/web-ledger";
import { ConfirmDelete } from "./ConfirmDelete";
import { deletionCopy } from "./deletion-copy";
import { roleLabel } from "./workspace-navigation";
import "./KaataDeletion.css";

export type NamedBook = Pick<WebVault, "vault_id" | "name">;

function lastDate(deletedAt: number, lang: Lang) {
  return formatBillDate(restoreDeadline(deletedAt), lang, "gregorian");
}

function daysLeft(deletedAt: number, lang: Lang) {
  const c = deletionCopy[lang];
  const days = restoreDaysLeft(deletedAt);
  return days > 1 ? c.daysLeft.replace("{n}", localDigits(days, lang)) : c.lastDay;
}

// The line under a kaata's name.
export function bookDetail(book: WebVault, lang: Lang) {
  return book.archived_at_ms ? daysLeft(book.archived_at_ms, lang) : roleLabel(lang, book.role);
}

// The question before a kaata goes, wherever it was asked from.
export function ConfirmKaataDelete({
  name,
  onDelete,
  onClose,
}: {
  name: string;
  onDelete: () => Promise<void>;
  onClose: (deleted: boolean) => void;
}) {
  const { lang } = useI18n();
  const c = deletionCopy[lang];
  return (
    <ConfirmDelete
      title={c.title.replace("{name}", () => name)}
      body={c.body.replace("{date}", lastDate(Date.now(), lang))}
      confirm={c.delete}
      onConfirm={onDelete}
      onClose={onClose}
    />
  );
}

// The last card of a kaata's settings, for its owner.
export function DeleteKaata({ disabled, onAsk }: { disabled: boolean; onAsk: () => void }) {
  const { lang } = useI18n();
  const c = deletionCopy[lang];
  return (
    <section className="settings-card kaata-delete">
      <div className="settings-card-body">
        <h2>{c.delete}</h2>
        <p>{c.help}</p>
      </div>
      <footer className="settings-card-footer">
        <button
          type="button"
          className="workspace-button danger"
          aria-haspopup="dialog"
          disabled={disabled}
          onClick={onAsk}
        >
          {c.delete}
        </button>
      </footer>
    </section>
  );
}

// What its owner sees on every page of a deleted kaata.
export function DeletedKaata({
  deletedAt,
  disabled,
  onRestore,
}: {
  deletedAt: number;
  disabled: boolean;
  onRestore: () => Promise<void>;
}) {
  const { lang } = useI18n();
  const c = deletionCopy[lang];
  const [busy, setBusy] = useState(false);
  return (
    <div className="kaata-deleted" role="status">
      <Trash2 aria-hidden="true" />
      <p>{c.notice.replace("{date}", lastDate(deletedAt, lang))}</p>
      <button
        type="button"
        className="workspace-button primary"
        disabled={disabled || busy}
        onClick={async () => {
          setBusy(true);
          try {
            await onRestore();
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? c.restoring : c.restore}
      </button>
    </div>
  );
}
