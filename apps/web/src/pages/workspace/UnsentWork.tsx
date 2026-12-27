import { Clock } from "lucide-react";
import { createContext, useContext, useEffect, useState, useSyncExternalStore } from "react";
import { askToKeepStorage, forgetsAfterAWeek } from "../../lib/app-worker";
import { useI18n } from "../../lib/i18n";
import { metalUnitLabel } from "../../lib/mobile-domain";
import { signOut, type WebSession } from "../../lib/web-auth";
import type { WebLedger } from "../../lib/web-ledger";
import {
  canRedoItem,
  heldReason,
  outboxEnabled,
  outboxItems,
  outboxProblem,
  redoRefusedItem,
  removeOutboxItem,
  sendOutbox,
  subscribeOutbox,
  type OutboxItem,
} from "../../lib/web-outbox";
import { operationPeople } from "../../lib/web-operations";
import { ReloadButton } from "./AppUpdate";
import { workspaceCopy } from "./copy";
import { FormDialog } from "./FormDialog";
import { eventTime, minorUnits, money } from "./model";
import { operationTitle, problemText, refusalText, unsentCopy, unsentCount } from "./unsent-copy";
import { mutationError } from "./WorkspaceModal";
import { Notice } from "./WorkspaceUI";
import "./UnsentWork.css";

/** Work that is still on its way does not need a word for this long. */
const QUIET_MS = 6_000;

/** The ids of rows, and of their customers, that the server does not have yet. */
export const UnsentRows = createContext<ReadonlySet<string>>(new Set());

export function useOutbox() {
  const read = <T,>(value: () => T) => useSyncExternalStore(subscribeOutbox, value, value);
  return {
    enabled: read(outboxEnabled),
    items: read(outboxItems),
    problem: read(outboxProblem),
  };
}

/** Which color an amount has. Neither side of a transfer or hawala is the shop's own. */
function side(op: OutboxItem["op"], type: "debt" | "payment") {
  if (op.action === "transfer" || op.action === "hawala") return;
  if (op.action === "entries-delete") return "deleted";
  if (op.action === "shared" && op.change.kind === "void") return "deleted";
  if (op.action === "records") {
    const { record } = op.changes[0];
    // Counted money did not move.
    if (record.kind === "day") return;
    if ("deleted" in record && record.deleted) return "deleted";
  }
  return type === "debt" ? "gave" : "received";
}

function noteOf(op: OutboxItem["op"]): string | null {
  if (op.action === "entry-create" || op.action === "entry-edit") return op.input.note;
  if (op.action === "transfer") return op.draft.note;
  if (op.action === "shared") {
    const { change } = op;
    if (change.kind === "append") return change.entry.note;
    return change.kind === "dispute" ? change.reason : null;
  }
  if (op.action !== "records") return null;
  const { record } = op.changes[0];
  return "note" in record ? record.note : null;
}

/** A deletion that can still be undone stands on its own row, with that button. It is
 *  not late, and not a word to anybody yet. */
const undoable = (item: OutboxItem) =>
  item.state === "waiting" && !!item.undo_until && Date.now() < item.undo_until;

const isWaiting = (item: OutboxItem) =>
  (item.state === "waiting" || item.state === "uncertain") && !undoable(item);

/** A small clock beside a customer with work that is not sent. */
export function UnsentMark({ id }: { id: string }) {
  return useContext(UnsentRows).has(id) ? <Mark id={id} /> : null;
}

function Mark({ id }: { id: string }) {
  const { lang } = useI18n();
  const { items } = useOutbox();
  const label = unsentCopy[lang].notSent;
  // A clock that comes for the seconds of Undo and leaves again says nothing.
  const about = items.filter((item) => operationPeople(item.op).includes(id));
  if (about.some(undoable) && !about.some(isWaiting)) return null;
  return (
    <span className="unsent-mark" title={label}>
      <Clock aria-hidden="true" />
      <span className="sr-only">{label}</span>
    </span>
  );
}

export function UnsentNotices({
  online,
  reachable,
  keeps,
  checkedAt,
  onOpen,
}: {
  online: boolean;
  /** The server answered the last time it was asked. */
  reachable: boolean;
  /** This page can keep new work without the server. */
  keeps: boolean;
  checkedAt?: number;
  onOpen: () => void;
}) {
  const { lang } = useI18n();
  const t = unsentCopy[lang];
  const { items, problem } = useOutbox();
  const waiting = items.filter(isWaiting);
  const refused = items.filter((item) => item.state === "refused").length;
  const quietUntil =
    Math.max(0, ...waiting.map((item) => item.undo_until ?? item.made_at_ms)) + QUIET_MS;
  const undoUntil = Math.min(...items.filter(undoable).map((item) => item.undo_until!));
  const [, look] = useState(0);
  useEffect(() => {
    const now = Date.now();
    const next = Math.min(undoUntil, quietUntil > now ? quietUntil : Infinity);
    if (next === Infinity) return;
    const timer = setTimeout(() => look((count) => count + 1), Math.max(0, next - now) + 1);
    return () => clearTimeout(timer);
  }, [quietUntil, undoUntil]);
  const stuck = !!problem && problem !== "network";
  const cut = keeps && !reachable;
  const late = waiting.length > 0 && (!reachable || stuck || Date.now() >= quietUntil);
  useEffect(() => {
    if (late) askToKeepStorage();
  }, [late]);
  const view = (label: string) => (
    <button type="button" className="workspace-button" onClick={onOpen}>
      {label}
    </button>
  );
  return (
    <>
      {refused > 0 && (
        <Notice error>
          {unsentCount(refused, lang, "refused")} {view(t.why)}
        </Notice>
      )}
      {(cut || late) && (
        <Notice>
          {stuck ? problemText(problem, lang) : cut && (online ? t.unreachable : t.offline)}{" "}
          {cut && checkedAt && !waiting.length
            ? t.checked.replace("{time}", () => eventTime(checkedAt, lang))
            : null}
          {waiting.length > 0 && (
            <>
              {unsentCount(waiting.length, lang, "waiting")} {forgetsAfterAWeek() && `${t.week} `}
              {view(t.view)}
            </>
          )}
          {problem === "reload" && <ReloadButton />}
          {problem === "signing_key_missing" && (
            // Without a question: the work stays here for the same person.
            <button type="button" className="workspace-button" onClick={signOut}>
              {t.signInButton}
            </button>
          )}
        </Notice>
      )}
    </>
  );
}

export function UnsentWorkDialog({
  session,
  ledger,
  canRecord,
  onClose,
}: {
  session: WebSession;
  ledger: WebLedger | null;
  canRecord: boolean;
  onClose: () => void;
}) {
  const { lang } = useI18n();
  const c = workspaceCopy[lang];
  const t = unsentCopy[lang];
  const { items } = useOutbox();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const refused = items.filter((item) => item.state === "refused");
  const waiting = items.filter(isWaiting);
  const empty = !refused.length && !waiting.length;
  useEffect(() => {
    if (empty) onClose();
  }, [empty]);

  async function run(work: () => Promise<void>, action?: OutboxItem["op"]["action"]) {
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (cause) {
      const code = (cause as { code?: string }).code;
      setError(refusalText(code, lang, action) ?? mutationError(cause, c));
    } finally {
      setBusy(false);
    }
  }

  const remove = (item: OutboxItem) => (
    <button
      type="button"
      className="workspace-button"
      disabled={busy}
      onClick={() => void run(() => removeOutboxItem(session, item.id))}
    >
      {t.remove}
    </button>
  );

  const row = (item: OutboxItem) => {
    const { names, amounts } = item.about;
    const held = heldReason(item);
    const note = noteOf(item.op);
    const [first] = amounts;
    const title = operationTitle(item.op, lang) ?? (first?.type === "debt" ? c.gave : c.received);
    const here = !!ledger && item.vault === ledger.vault_id;
    return (
      <li key={item.id}>
        <div className="unsent-row">
          <div>
            <strong>{title}</strong>
            <p>
              <bdi>{new Intl.ListFormat(lang).format(names.slice(0, 5))}</bdi>
              {!here && (
                <>
                  {names.length ? " · " : ""}
                  <bdi>{item.vault_name}</bdi>
                </>
              )}
            </p>
          </div>
          {amounts.length > 0 && (
            <ul className="unsent-amounts">
              {amounts.slice(0, 3).map(({ type, amount, currency }, index) => (
                <li key={index} data-side={side(item.op, type)}>
                  <bdi dir="ltr">
                    {money(minorUnits(amount))} <small>{metalUnitLabel(currency, lang)}</small>
                  </bdi>
                </li>
              ))}
              {amounts.length > 3 && <li>+{amounts.length - 3}</li>}
            </ul>
          )}
        </div>
        {(item.state === "refused" || held) && (
          // Somebody may have to write it down again.
          <p>
            <bdi>{eventTime(item.made_at_ms, lang)}</bdi>
            {note && (
              <>
                {" · "}
                <bdi>{note}</bdi>
              </>
            )}
          </p>
        )}
        {item.state === "uncertain" && <p>{held ? t.answerMissing : t.uncertain}</p>}
        {item.state === "waiting" && item.deferred && <p>{t.limitWaits}</p>}
        {held && (
          <>
            <p>
              {held === "vault_archived"
                ? t.bookDeleted
                : held === "future_hlc"
                  ? t.clock
                  : held === "pro_required"
                    ? t.goldEnded
                    : t.notYet}
            </p>
            <div className="unsent-actions">{remove(item)}</div>
          </>
        )}
        {item.state === "refused" && (
          <>
            <p>
              {refusalText(item.reason, lang, item.op.action) ??
                mutationError({ code: item.reason }, c)}
            </p>
            <div className="unsent-actions">
              {!here ? (
                <small>{t.openKaata.replace("{kaata}", () => item.vault_name)}</small>
              ) : canRedoItem(ledger, item) ? (
                <button
                  type="button"
                  className="workspace-button"
                  disabled={busy || !canRecord}
                  onClick={() =>
                    void run(() => redoRefusedItem(session, ledger, item.id), item.op.action)
                  }
                >
                  {t.again}
                </button>
              ) : null}
              {remove(item)}
            </div>
          </>
        )}
      </li>
    );
  };

  return (
    <FormDialog
      title={t.title}
      submit={waiting.length ? t.sendNow : undefined}
      busy={busy}
      error={error}
      noCancel
      onSubmit={() =>
        void run(async () => {
          await sendOutbox();
          if (outboxItems().some(isWaiting)) setError(problemText(outboxProblem(), lang));
        })
      }
      onClose={onClose}
    >
      <div className="unsent-work">
        {refused.length > 0 && (
          <section>
            <h3>{t.refused}</h3>
            <p>{t.refusedHelp}</p>
            <ul>{refused.map(row)}</ul>
          </section>
        )}
        {waiting.length > 0 && (
          <section>
            <h3>{t.waiting}</h3>
            <ul>{waiting.map(row)}</ul>
          </section>
        )}
      </div>
    </FormDialog>
  );
}
