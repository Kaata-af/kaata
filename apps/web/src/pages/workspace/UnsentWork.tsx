import { Clock } from "lucide-react";
import { createContext, useContext, useEffect, useState, useSyncExternalStore } from "react";
import { useI18n } from "../../lib/i18n";
import { metalUnitLabel } from "../../lib/mobile-domain";
import type { WebSession } from "../../lib/web-auth";
import type { WebLedger } from "../../lib/web-ledger";
import {
  canRedoItem,
  outboxEnabled,
  outboxItems,
  outboxProblem,
  redoRefusedItem,
  removeRefusedItem,
  sendOutbox,
  subscribeOutbox,
  type OutboxItem,
} from "../../lib/web-outbox";
import { workspaceCopy } from "./copy";
import { FormDialog } from "./FormDialog";
import { minorUnits, money } from "./model";
import { operationTitle, refusalText, unsentCopy, unsentCount } from "./unsent-copy";
import { mutationError } from "./WorkspaceModal";
import { Notice } from "./WorkspaceUI";
import "./UnsentWork.css";

/** Work that is still on its way does not need a word for this long. */
const QUIET_MS = 6_000;

/** The ids of rows, and of their customers, that the server does not have yet. */
export const UnsentRows = createContext<ReadonlySet<string>>(new Set());

export function useOutbox() {
  return {
    enabled: useSyncExternalStore(subscribeOutbox, outboxEnabled),
    items: useSyncExternalStore(subscribeOutbox, outboxItems),
    problem: useSyncExternalStore(subscribeOutbox, outboxProblem),
  };
}

/** Which color an amount has. Neither side of a transfer is the shop's own. */
function side(action: OutboxItem["op"]["action"], type: "debt" | "payment") {
  if (action === "transfer") return;
  if (action === "entries-delete") return "deleted";
  return type === "debt" ? "gave" : "received";
}

const isWaiting = (item: OutboxItem) => item.state === "waiting" || item.state === "uncertain";

/** A small clock beside a customer with work that is not sent. */
export function UnsentMark({ id }: { id: string }) {
  const { lang } = useI18n();
  const label = unsentCopy[lang].notSent;
  return useContext(UnsentRows).has(id) ? (
    <span className="unsent-mark" title={label}>
      <Clock aria-hidden="true" />
      <span className="sr-only">{label}</span>
    </span>
  ) : null;
}

export function UnsentNotices({
  reachable,
  checkedAt,
  onOpen,
}: {
  /** The server answered the last time it was asked. */
  reachable: boolean;
  checkedAt?: number;
  onOpen: () => void;
}) {
  const { lang } = useI18n();
  const t = unsentCopy[lang];
  const { enabled, items, problem } = useOutbox();
  const waiting = items.filter(isWaiting);
  const refused = items.filter((item) => item.state === "refused").length;
  const quietUntil = Math.max(0, ...waiting.map((item) => item.made_at_ms)) + QUIET_MS;
  const [, look] = useState(0);
  useEffect(() => {
    const left = quietUntil - Date.now();
    if (left <= 0) return;
    const timer = setTimeout(() => look((count) => count + 1), left);
    return () => clearTimeout(timer);
  }, [quietUntil]);
  const stuck = problem === "clock" || problem === "reload" || problem === "storage";
  const late = waiting.length > 0 && (!reachable || stuck || Date.now() >= quietUntil);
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
      {((enabled && !reachable) || late) && (
        <Notice>
          {problem === "clock"
            ? t.clock
            : problem === "reload"
              ? t.update
              : problem === "storage"
                ? t.storage
                : enabled && !reachable && t.offline}{" "}
          {!reachable && checkedAt && !waiting.length
            ? t.checked.replace("{time}", () =>
                new Intl.DateTimeFormat(lang === "en" ? "en-GB" : lang, {
                  dateStyle: "medium",
                  timeStyle: "short",
                  calendar: "gregory",
                }).format(checkedAt),
              )
            : null}
          {waiting.length > 0 && (
            <>
              {unsentCount(waiting.length, lang, "waiting")} {view(t.view)}
            </>
          )}
          {problem === "reload" && (
            <button
              type="button"
              className="workspace-button"
              onClick={() => window.location.reload()}
            >
              {t.reload}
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

  async function run(work: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (cause) {
      const code = (cause as { code?: string }).code;
      setError(refusalText(code, lang) ?? mutationError(cause, c));
    } finally {
      setBusy(false);
    }
  }

  const row = (item: OutboxItem) => {
    const { names, amounts } = item.about;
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
                <li key={index} data-side={side(item.op.action, type)}>
                  <bdi dir="ltr">
                    {money(minorUnits(amount))} <small>{metalUnitLabel(currency)}</small>
                  </bdi>
                </li>
              ))}
              {amounts.length > 3 && <li>+{amounts.length - 3}</li>}
            </ul>
          )}
        </div>
        {item.state === "uncertain" && <p>{t.uncertain}</p>}
        {item.state === "refused" && (
          <>
            <p>{refusalText(item.reason, lang) ?? mutationError({ code: item.reason }, c)}</p>
            <div className="unsent-actions">
              {!here ? (
                <small>{t.openKaata.replace("{kaata}", () => item.vault_name)}</small>
              ) : canRedoItem(ledger, item) ? (
                <button
                  type="button"
                  className="workspace-button"
                  disabled={busy || !canRecord}
                  onClick={() => void run(() => redoRefusedItem(session, ledger, item.id))}
                >
                  {t.again}
                </button>
              ) : null}
              <button
                type="button"
                className="workspace-button"
                disabled={busy}
                onClick={() => void run(() => removeRefusedItem(session, item.id))}
              >
                {t.remove}
              </button>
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
          if (outboxProblem() === "network") setError(t.noInternet);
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
