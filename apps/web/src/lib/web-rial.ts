import { getWebSession, webRequest, WebApiError } from "./web-auth";
import { readWebBrowserValue, removeWebBrowserValue, writeWebBrowserValue } from "./web-browser-storage";
import { prepareRialReview, getWebLedger, hasPendingWebWrite, signWebOperation, type SignedPushEvent, type WebLedger } from "./web-ledger";
import { outboxItems } from "./web-outbox";
import { forgetLedgerCopy } from "./web-copies";

export type RialPreview = {
  phones?: { name: string; model?: string;
    status: "iphone" | "update" | "sync" | "ready" | "unused" | "before_switch" | "signed_out" }[];
  version: number;
  before: Record<string, string>;
  after: Record<string, string>;
  blocks: { id: string; reason: string }[];
  names: Record<string, string> | null;
  can_undo: boolean;
  change: { from: "IRR" | "IRT"; token: string; undo?: string };
};
type Attempt = { event: SignedPushEvent; path: string };

function route(book: WebLedger, from: string, undo: boolean) {
  return "/v1/sync/rial-toman?" + new URLSearchParams({
    vault_id: book.vault_id, from, undo: undo ? "1" : "0", offset: String(-new Date().getTimezoneOffset()),
  });
}
function key(book: WebLedger) {
  const user = getWebSession();
  if (!user) throw new Error("session");
  return ["kaata_rial", user.account_id, user.install_id, book.vault_id].join(":");
}
export function pendingSwitch(book: WebLedger): Attempt | null {
  const stored = readWebBrowserValue(key(book));
  if (!stored) return null;
  const attempt = JSON.parse(stored) as Attempt;
  if (attempt.event.target_id !== book.vault_id ||
      !attempt.path.startsWith("/v1/sync/rial-toman?vault_id=" + book.vault_id + "&")) throw new Error("book");
  return attempt;
}
export function hasUnsent(book: WebLedger) {
  return hasPendingWebWrite() || outboxItems().some(i => i.vault === book.vault_id && i.state !== "sent");
}

export function unusedPhones(preview: RialPreview) {
  return preview.phones?.some(p => p.status === "unused" || p.status === "signed_out");
}

export async function reviewRial(book: WebLedger, from: string, signal: AbortSignal) {
  await prepareRialReview(book);
  const get = (undo: boolean) => webRequest<RialPreview>(route(book, from, undo), { signal });
  const preview = await get(false);
  if (!preview.can_undo) return preview;
  const undo = await get(true);
  if (undo.version !== preview.version || undo.change.from !== from) throw new Error("review");
  return undo;
}

export async function saveRial(book: WebLedger, preview: RialPreview | null) {
  const session = getWebSession();
  if (!session || book.role !== "owner") throw new Error("owner");
  const storageKey = key(book);
  let attempt = pendingSwitch(book);
  if (!attempt) {
    if (!preview || preview.blocks.length || hasUnsent(book)) throw new Error("review");
    const fresh = await getWebLedger(book.vault_id);
    if ((fresh.rial_version ?? 0) !== preview.version) throw new Error("review");
    const signed = await signWebOperation(session, fresh, "vault.settings", () => [{
      eventID: crypto.randomUUID(), type: "rial_toman_switched", target: book.vault_id, payload: preview.change,
    }]);
    attempt = { event: signed.events[0], path: route(book, preview.change.from, !!preview.change.undo) + (unusedPhones(preview) ? "&unused=1" : "") };
    writeWebBrowserValue(storageKey, JSON.stringify(attempt));
  }
  try {
    const receipt = await webRequest<{ version: number }>(attempt.path, {
      method: "POST", body: JSON.stringify(attempt.event),
    });
    if (!Number.isSafeInteger(receipt.version) || receipt.version <= 0) throw new Error("receipt");
    await forgetLedgerCopy(session, book.vault_id);
    removeWebBrowserValue(storageKey);
    return receipt.version;
  } catch (error) {
    if (error instanceof WebApiError && error.code === "review_again")
      removeWebBrowserValue(storageKey);
    throw error;
  }
}
