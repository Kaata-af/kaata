import { Check, Copy } from "lucide-react";
import { useId, useRef, useState, type FormEvent } from "react";
import { useToast } from "../../components/Toast";
import { formatBillDate } from "../../lib/customer-dates";
import { useI18n } from "../../lib/i18n";
import {
  accountDeletionDate,
  deleteWebAccount,
  isWebUsername,
  normalizeWebUsername,
  setWebUsername,
  shownAccountNumber,
} from "../../lib/web-account";
import { WebApiError, type WebSession } from "../../lib/web-auth";
import { copyWhatsAppText } from "../../lib/whatsapp";
import { accountCopy } from "./account-copy";
import { ConfirmDelete } from "./ConfirmDelete";
import "./AccountSettings.css";

type Account = { session: WebSession; online: boolean };

/** The name people know the account by. It can change; the account ID can't. */
export function UsernameCard({
  session,
  online,
  username,
  onSaved,
}: Account & { username: string; onSaved: (username: string) => void }) {
  const { lang } = useI18n();
  const c = accountCopy[lang];
  const toast = useToast();
  const id = useId();
  const field = useRef<HTMLInputElement>(null);
  const [typed, setTyped] = useState<string>();
  const [busy, setBusy] = useState<"save" | "remove" | null>(null);
  const [error, setError] = useState("");
  const next = normalizeWebUsername(typed ?? username);

  async function save(name: string) {
    if (busy) return;
    if (name && !isWebUsername(name)) {
      setError(c.usernameRules);
      field.current?.focus();
      return;
    }
    setBusy(name ? "save" : "remove");
    setError("");
    try {
      await setWebUsername(session, name);
      onSaved(name);
      setTyped(undefined);
      toast.push(name ? c.usernameSaved : c.usernameRemoved, "success");
    } catch (cause) {
      const { code, reason, status } =
        cause instanceof WebApiError ? cause : { code: "", reason: "", status: 0 };
      setError(
        code === "username_taken"
          ? c.taken
          : code === "invalid_username"
            ? reason === "reserved"
              ? c.reserved
              : c.usernameRules
            : status === 429
              ? c.tooMany
              : c.failed,
      );
      requestAnimationFrame(() => field.current?.focus());
    } finally {
      setBusy(null);
    }
  }

  return (
    <form
      className="settings-card"
      aria-busy={!!busy}
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        if (online && next !== username) void save(next);
      }}
    >
      <div className="settings-card-body">
        <h2>
          <label htmlFor={id}>{c.username}</label>
        </h2>
        <p>{c.usernameHelp}</p>
        <div className="workspace-joined account-username" dir="ltr">
          <span aria-hidden="true">@</span>
          <input
            ref={field}
            id={id}
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            maxLength={40}
            value={typed ?? username}
            disabled={!!busy}
            aria-invalid={!!error}
            aria-describedby={error ? `${id}-error` : `${id}-rules`}
            onChange={(event) => {
              setTyped(event.target.value);
              setError("");
            }}
          />
        </div>
        {error ? (
          <p className="account-error" id={`${id}-error`} role="alert">
            {error}
          </p>
        ) : (
          <p id={`${id}-rules`}>{c.usernameRules}</p>
        )}
      </div>
      <div className="settings-card-footer">
        {username && (
          <button
            type="button"
            className="workspace-button"
            disabled={!online || !!busy}
            onClick={() => void save("")}
          >
            {c.removeUsername}
          </button>
        )}
        <button
          type="submit"
          className="workspace-button primary"
          disabled={!online || !!busy || !next || next === username}
        >
          {c.saveUsername}
        </button>
      </div>
    </form>
  );
}

export function AccountNumberCard({ number }: { number: string }) {
  const { lang } = useI18n();
  const c = accountCopy[lang];
  const id = useId();
  const [copied, setCopied] = useState(false);
  return (
    <section className="settings-card" aria-labelledby={id}>
      <div className="settings-card-body">
        <h2 id={id}>{c.id}</h2>
        <p>{c.idHelp}</p>
        <div className="account-number">
          <bdi dir="ltr">{shownAccountNumber(number)}</bdi>
          <button
            type="button"
            className="workspace-button small"
            onClick={() => void copyWhatsAppText(number).then(setCopied)}
            onBlur={() => setCopied(false)}
          >
            {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
            <span role="status">{copied ? c.copied : c.copy}</span>
          </button>
        </div>
      </div>
    </section>
  );
}

export function DeleteAccountCard({ session, online }: Account) {
  const { lang } = useI18n();
  const c = accountCopy[lang];
  const toast = useToast();
  const [asking, setAsking] = useState(false);
  const day = (ms: number) => formatBillDate(ms, lang, "gregorian");
  return (
    <section className="settings-card account-delete">
      <div className="settings-card-body">
        <h2>{c.delete}</h2>
        <p>{c.deleteHelp}</p>
      </div>
      <footer className="settings-card-footer">
        <button
          type="button"
          className="workspace-button danger"
          aria-haspopup="dialog"
          disabled={!online}
          onClick={() => setAsking(true)}
        >
          {c.delete}
        </button>
      </footer>
      {asking && (
        <ConfirmDelete
          title={c.deleteAsk}
          body={c.deleteBody.replace("{date}", day(accountDeletionDate()))}
          note={c.deleteFirst}
          confirm={c.delete}
          onConfirm={async () => {
            const end = await deleteWebAccount(session);
            toast.push(c.deleted.replace("{date}", day(end)), "info");
          }}
          onClose={() => setAsking(false)}
        />
      )}
    </section>
  );
}
