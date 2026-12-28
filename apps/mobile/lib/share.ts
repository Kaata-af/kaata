import { Linking } from "react-native";
import { getBackendUrl } from "./api";
import { applyForCurrentSession, type SessionSnapshot } from "./auth";
import { renderBillTemplate } from "./bill-template";
import { getEffectiveCalendar, getQamariOffset } from "./calendar";
import { getCurrentCurrencyCode } from "./currency";
import { getCurrencyUnitForLocale } from "./currency-catalog";
import { assertSingleCurrency } from "./currency-totals";
import { bumpUsageCounter } from "./db";
import { currencyRequestHeaders } from "./currency-sync";
import { formatAmount } from "./format";
import { tIn, type LocaleCode } from "./i18n";
import type { Entry, Self } from "./types";
import { countsTowardBalance } from "./export/shared-record";
import { requireCurrencyCode } from "./currency-scope";
import { toMinorUnits } from "./money";
import { entryRecordedAt } from "./entry-date";
import type { TabSettlement } from "./tabs/types";

// The public endpoint rejects an oversized bill as a whole. Never publish a
// shortened history behind a link described as the complete statement.
const MAX_SHARED_BILL_ENTRIES = 5_000;
const MAX_SHARED_BILL_CURRENCIES = 256;
const SHARE_UPLOAD_TIMEOUT_MS = 8_000;

// Capture the legacy single-currency bill before the message editor opens.
// Editing the WhatsApp draft must never change what goes into the bill.
function buildSharedLedger(args: {
  person: { id?: string; name: string };
  balance: number;
  entries: Entry[];
  self: Self | null;
  lang: LocaleCode;
  currencyCode: string;
  currencyLabel: string;
  settled?: SettledInfo;
}): object {
  return {
    v: 1,
    shop: billSenderName(args.self),
    person: args.person.name,
    currency: args.currencyLabel,
    currency_code: args.currencyCode,
    balance: args.balance,
    // Message language, NOT the app UI language — the backend SSR shell and
    // the web CustomerView both render the /v/<token> page from this field,
    // so the page the customer opens matches the message they received.
    locale: args.lang,
    // Calendar is FROZEN INTO THE BILL at issue time, not resolved when the
    // page is opened. The paper rule (backend internal/shared/service.go) makes
    // a bill the recipient's permanent asset — a customer keeps it in a
    // WhatsApp thread for years as tamper-evidence — and the recipient has no
    // settings of ours. Resolving at view time would let a two-year-old bill
    // silently change shape when the SHOPKEEPER later flips this setting,
    // which is exactly the tampering the thread is supposed to rule out.
    //
    // Sent as a NEW field: the backend stores the payload verbatim, so old
    // snapshots simply lack it, and both renderers fall back to deriving the
    // calendar from `locale` — the pre-setting behaviour.
    calendar: getEffectiveCalendar(),
    // The Qamari adjustment is frozen the same way (audit #15): a bill keeps
    // the dates it was sent with. Absent on other calendars and on old bills,
    // which every renderer reads as no adjustment.
    ...(getEffectiveCalendar() === "qamari" && getQamariOffset() !== 0
      ? { qamari_offset: getQamariOffset() }
      : {}),
    // A linked contact's rows come from the mutual tab and include voided
    // originals (struck on screen). A bill is a statement of account, not an
    // audit trail: a voided tally is not part of the account, so it is left
    // out here — the same rule lib/export applies.
    entries: args.entries.filter(countsTowardBalance).map((e) => ({
      type: e.type,
      amount: e.amount_afn,
      // A tab's opening entry stores no note (each side labels it in its
      // own language), but a bill is frozen and the recipient has none of
      // our settings — so the label is baked in here, in the language this
      // bill is being written in, or the biggest line on a permanent
      // document would have no description at all.
      note: e.note ?? (e.tab?.kind === "opening" ? tIn(args.lang, "tab.opening.note") : null),
      date: e.created_at,
      recorded_at_ms: e.tab?.recorded_at ?? entryRecordedAt(e),
    })),
    // Settled-chapter structure (2026-07-27): the web view collapses entries
    // recorded at/before the boundary behind an "N settled accounts" row — the
    // customer sees the current account, with history one tap away. The
    // backend stores this payload verbatim (unknown fields pass through),
    // so no server change is needed; old payloads simply lack the fields.
    settled_chapters: args.settled?.settledChapters ?? 0,
    settled_boundary_ms: args.settled?.settledBoundaryMs ?? null,
    settled_boundaries: [...(args.settled?.settledBoundaries ?? [])],
    generated_at: Date.now(),
  };
}

type SelectedMedia = {
  vaultId: string;
  session: SessionSnapshot;
  attachments: readonly { id: string; entry_id: string; scope: "private" | "shared" }[];
};

export class BillMediaShareError extends Error {
  constructor() {
    super("bill_media_share_failed");
  }
}

async function uploadSharedSnapshot(
  snapshot: object,
  signal?: AbortSignal,
  billVersion?: 2 | 3,
  media?: (SelectedMedia & { customerId: string }) | null,
): Promise<string | null> {
  // Freeze the complete packet before awaiting the backend address/network.
  // Never send session data, local file paths, or an attachment index to the
  // unauthenticated snapshot endpoint. Only the approved references go on wire.
  const body = JSON.stringify(
    media
      ? { customer_id: media.customerId, bill: snapshot, attachments: media.attachments }
      : snapshot,
  );
  const controller = new AbortController();
  const cancel = () => controller.abort();
  if (signal?.aborted) cancel();
  else signal?.addEventListener("abort", cancel, { once: true });
  const timer = setTimeout(() => controller.abort(), media ? 30_000 : SHARE_UPLOAD_TIMEOUT_MS);
  try {
    const baseUrl = await getBackendUrl();
    if (billVersion) {
      const capability = await fetch(`${baseUrl}/v1/shared/capabilities`, {
        signal: controller.signal,
      });
      if (!capability.ok) return null;
      const supported = (await capability.json()) as {
        bill_versions?: unknown;
        bill_attachments?: boolean;
      };
      if (media && supported.bill_attachments !== true) return null;
      if (!Array.isArray(supported.bill_versions) || !supported.bill_versions.includes(billVersion))
        return null;
    }
    let path = "/v1/shared";
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (media) {
      if (!media.session.jwt || !media.session.accountId || !media.vaultId) return null;
      await applyForCurrentSession(media.session, async () => {});
      path = "/v1/vaults/" + encodeURIComponent(media.vaultId) + "/shared";
      Object.assign(headers, await currencyRequestHeaders(await (await import("./db-tx")).getDb(), media.vaultId));
      headers.Authorization = "Bearer " + media.session.jwt;
    }
    if (controller.signal.aborted) return null;
    const res = await fetch(baseUrl + path, {
      method: "POST",
      headers,
      body,
      signal: controller.signal,
    });
    if (!res.ok) return null;
    // PAPER RULE (2026-08-07): a shared bill is the recipient's asset —
    // permanent and unrevocable, like a paper bill handed across the counter.
    // The 2026-07-26 revocation registry (shared_links table + revoke_secret)
    // was deliberately removed; migration 026 dropped the table.
    const response = (await res.json()) as {
      url?: string;
      bill_version?: number;
      attachment_count?: number;
    };
    if (media) {
      await applyForCurrentSession(media.session, async () => {});
      if (response.attachment_count !== media.attachments.length) return null;
    }
    if (billVersion && response.bill_version !== billVersion) return null;
    if (typeof response.url !== "string" || response.url.length === 0) return null;
    return response.url;
  } catch (err) {
    if (__DEV__ && !media) console.warn("[share] bill upload failed (sharing without link)", err);
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", cancel);
  }
}

// WhatsApp ping. Wording, sign and color emoji are all framed from the
// *receiver's* perspective — banking convention, since they're the one
// reading. App's internal balance flips:
//   sender balance > 0 → receiver is debtor → "🔴 You owe: −X"
//   sender balance < 0 → receiver is creditor → "🟢 I owe you: +X"
// End with a single invitation to ask questions, regardless of how many
// currencies or balance directions appear in the statement.
//
// Message body uses the caller-chosen `lang` (from Kaata settings — may
// differ from the app UI language; most users keep the app in English but
// message in Dari). Include a full ledger link by default; the Kaata's setting
// can instead send balances with a public-site footer and no uploaded bill.
// When enabled, the link is best-effort so offline sharing still works.
// Returns true when WhatsApp opened.
/** Settled-chapter context for the ping (see person/[id].tsx settle-up). */
export type SettledInfo = {
  settledChapters: number;
  settledBoundaryMs: number | null;
  /** Every boundary (oldest→newest) so the web view can draw each dated
   *  ruled-off line, not just collapse at the latest one. */
  settledBoundaries?: number[];
};

// Some older Kaata renames updated only vaults.name, leaving shop_profile stale.
export function billSenderName(self: Self | null): string {
  return self?.kaata_name?.trim() || self?.shop_name?.trim() || self?.name || "Kaata";
}

export type WhatsAppShareStage = "preparing" | "opening";
export type WhatsAppShareOptions = {
  includeBillLink?: boolean;
  /** Called only after the sender has confirmed the exact files in the editor. */
  billMedia?: () => Promise<SelectedMedia | null>;
  messageTemplate?: string;
  /** Review the body before any upload. Null or a blank message cancels. */
  editMessage?: (initialMessage: string) => Promise<string | null>;
};

export type WhatsAppCurrencyStatement = {
  currency: string;
  balance: number;
  /** Full per-currency history, unaffected by visible search/date filters. */
  entries: readonly Entry[];
  settled?: SettledInfo;
  /** An unrestored shared cache cannot be published as a settled balance. */
  pending?: boolean;
  /** Earlier books are evidence, never another contribution to this balance. */
  history?: readonly {
    kind: "pre_link" | "closed_shared";
    entries: readonly Entry[];
    settledBoundaries?: readonly number[];
    settlements?: readonly Pick<TabSettlement, "through_seq" | "settled_at_ms">[];
  }[];
};

function currencyMessage(
  personName: string,
  accountWith: string,
  sections: readonly { currency: string; balance: number }[],
  lang: LocaleCode,
  settledKey: "share.billSettled" | "share.settled.line" = "share.billSettled",
  template?: string,
): string {
  const lines: string[] = [];
  if (sections.length === 1 && sections[0].balance === 0) {
    lines.push(tIn(lang, settledKey));
  } else {
    lines.push(
      sections.length === 1 && sections[0].balance < 0
        ? tIn(lang, "share.youOwe.header")
        : tIn(lang, "share.theyOwe.header", { accountWith }),
    );
    for (const section of sections)
      lines.push(
        section.balance === 0
          ? tIn(lang, "share.currencySettled", { currency: section.currency })
          : tIn(lang, section.balance > 0 ? "share.theyOwe.amount" : "share.youOwe.amount", {
              amount: formatAmount(section.balance),
              currency: section.currency,
            }),
      );
  }
  if (template?.trim()) {
    return renderBillTemplate(template, {
      name: personName,
      kaata: accountWith,
      balances: lines.join("\n"),
    });
  }
  lines.unshift(tIn(lang, "share.greeting", { name: personName }), "");
  const settled = sections.every((section) => section.balance === 0);
  lines.push("", tIn(lang, settled ? "share.settled.cta" : "share.balanceClosing"));
  return lines.join("\n");
}

/** One permanent bill with independent balances and complete currency sections.
 * The caller supplies one coherent customer snapshot; no implicit DB read can
 * expand an explicitly selected/scoped share into another set of tallies. */
export async function shareKaataCurrenciesViaWhatsApp(
  person: { id?: string; name: string; phone: string | null },
  self: Self | null,
  statements: readonly WhatsAppCurrencyStatement[],
  lang: LocaleCode,
  onStage?: (stage: WhatsAppShareStage) => void,
  signal?: AbortSignal,
  options?: WhatsAppShareOptions,
): Promise<boolean> {
  if (signal?.aborted) return false;
  if (statements.length === 0) throw new Error("No bill currencies");
  const codes = new Set<string>();
  const balances = statements.map((statement) => {
    const code = requireCurrencyCode(statement.currency);
    if (codes.has(code)) throw new Error("Duplicate bill currency");
    codes.add(code);
    if (statement.pending) throw new Error("Shared bill is not fully synced");
    toMinorUnits(statement.balance);
    return { currency: getCurrencyUnitForLocale(code, lang), balance: statement.balance };
  });
  const accountWith = billSenderName(self);
  const draft = {
    phone: person.phone,
    message: currencyMessage(
      person.name,
      accountWith,
      balances,
      lang,
      "share.billSettled",
      options?.messageTemplate,
    ),
    lang,
    editMessage: options?.editMessage,
    onStage,
    signal,
  };
  if (options?.includeBillLink === false) return sendWhatsAppDraft(draft);
  const rows = new Map<string, { scope: "private" | "shared"; entry: { id?: string } }>();
  const version = statements.some((statement) =>
    statement.history?.some((group) => group.entries.some(countsTowardBalance)),
  )
    ? 3
    : 2;
  const billEntry = (entry: Entry, code: string) => {
    if (!entry.id) throw new Error("Missing bill entry");
    if (rows.has(entry.id)) throw new Error("Duplicate bill entry");
    toMinorUnits(entry.amount_afn);
    const row = {
      ...(version === 3 ? { id: entry.id } : {}),
      currency: code,
      type: entry.type,
      amount: entry.amount_afn,
      note: entry.note ?? (entry.tab?.kind === "opening" ? tIn(lang, "tab.opening.note") : null),
      date: entry.created_at,
      recorded_at_ms: entry.tab?.recorded_at ?? entryRecordedAt(entry),
    };
    rows.set(entry.id, { scope: entry.tab ? "shared" : "private", entry: row });
    return row;
  };
  const sections = statements.map((statement, index) => {
    const code = statement.currency;
    assertSingleCurrency(statement.entries, code);
    const currency = balances[index].currency;
    const entries = statement.entries
      .filter(countsTowardBalance)
      .map((entry) => billEntry(entry, code));
    const history = (statement.history ?? []).flatMap((group) => {
      assertSingleCurrency(group.entries, code);
      const ordered = group.entries
        .filter(countsTowardBalance)
        .slice()
        .sort(
          (a, b) =>
            (group.kind === "closed_shared"
              ? (a.tab?.seq ?? 0) - (b.tab?.seq ?? 0)
              : entryRecordedAt(a) - entryRecordedAt(b)) ||
            a.created_at - b.created_at ||
            a.id.localeCompare(b.id),
        );
      if (!ordered.length) return [];
      const boundaries =
        group.kind === "closed_shared"
          ? [...(group.settlements ?? [])]
              .sort((a, b) => a.through_seq - b.through_seq)
              .map((settlement) => ({
                after_entry_id:
                  ordered
                    .filter((entry) => (entry.tab?.seq ?? Infinity) <= settlement.through_seq)
                    .at(-1)?.id ?? null,
                date: settlement.settled_at_ms,
              }))
          : [...(group.settledBoundaries ?? [])]
              .sort((a, b) => a - b)
              .map((date) => ({
                after_entry_id:
                  ordered.filter((entry) => entryRecordedAt(entry) <= date).at(-1)?.id ?? null,
                date,
              }));
      return [
        {
          kind: group.kind,
          entries: ordered.map((entry) => billEntry(entry, code)),
          settlements: boundaries,
        },
      ];
    });
    return {
      currency,
      currency_code: code,
      balance: statement.balance,
      entries,
      settled_chapters: statement.settled?.settledChapters ?? 0,
      settled_boundary_ms: statement.settled?.settledBoundaryMs ?? null,
      settled_boundaries: [...(statement.settled?.settledBoundaries ?? [])],
      ...(history.length ? { history } : {}),
    };
  });
  const calendar = getEffectiveCalendar();
  const qamariOffset = getQamariOffset();
  const snapshot = {
    v: version,
    shop: accountWith,
    person: person.name,
    locale: lang,
    calendar,
    ...(calendar === "qamari" && qamariOffset !== 0 ? { qamari_offset: qamariOffset } : {}),
    currencies: sections,
    generated_at: Date.now(),
  };
  const count = sections.reduce(
    (count, section) =>
      count +
      section.entries.length +
      (section.history?.reduce((total, group) => total + group.entries.length, 0) ?? 0),
    0,
  );
  const markerCount =
    version === 3
      ? sections.reduce(
          (total, section) =>
            total +
            (section.settled_boundaries.length || (section.settled_boundary_ms == null ? 0 : 1)) +
            (section.history?.reduce((count, group) => count + group.settlements.length, 0) ?? 0),
          0,
        )
      : 0;
  const oversized =
    count > MAX_SHARED_BILL_ENTRIES ||
    markerCount > MAX_SHARED_BILL_ENTRIES ||
    sections.length > MAX_SHARED_BILL_CURRENCIES;
  const customerId = person.id;
  const selectMedia = options?.billMedia;
  return sendWhatsAppDraft(draft, {
    snapshot: oversized ? null : snapshot,
    version,
    prepareMedia: selectMedia
      ? async () => {
          const selected = await selectMedia();
          if (!selected) return null;
          if (!customerId || !selected.attachments.length) throw new BillMediaShareError();
          const seen = new Set<string>();
          const attachments = selected.attachments.map(({ id, entry_id, scope }) => {
            const row = rows.get(entry_id);
            if (!row || row.scope !== scope || seen.has(id)) throw new BillMediaShareError();
            seen.add(id);
            // V2 normally carries no entry IDs. Only tag the selected rows,
            // leaving old snapshots and sends without media exactly as before.
            row.entry.id = entry_id;
            return { id, entry_id, scope };
          });
          return { ...selected, customerId, attachments };
        }
      : undefined,
  });
}

async function sendWhatsAppDraft(
  draft: {
    phone: string | null;
    message: string;
    lang: LocaleCode;
    editMessage?: WhatsAppShareOptions["editMessage"];
    onStage?: (stage: WhatsAppShareStage) => void;
    signal?: AbortSignal;
  },
  bill?: {
    snapshot: object | null;
    version?: 2 | 3;
    prepareMedia?: () => Promise<(SelectedMedia & { customerId: string }) | null>;
  },
): Promise<boolean> {
  const { lang, signal, onStage, editMessage } = draft;
  onStage?.("preparing");
  if (signal?.aborted) return false;
  const body = editMessage ? await editMessage(draft.message) : draft.message;
  if (!body?.trim() || signal?.aborted) return false;

  // Keep the permanent link, fallback and attribution outside the editable
  // text. No capability probe or upload starts before confirmation.
  const media = bill?.prepareMedia ? await bill.prepareMedia() : null;
  if (signal?.aborted) return false;
  const link = bill?.snapshot
    ? await uploadSharedSnapshot(bill.snapshot, signal, bill.version, media)
    : null;
  if (signal?.aborted) return false;
  // A sender who approved files must never send a partial bill by accident.
  if (media && !link) throw new BillMediaShareError();
  const lines = [body, ""];
  if (link) lines.push(tIn(lang, "share.fullLedger"), link);
  else {
    if (bill?.version) lines.push(tIn(lang, "share.billUnavailable"));
    lines.push(tIn(lang, "share.footer"));
  }
  const text = lines.join("\n");
  const phone = draft.phone ? draft.phone.replace(/[^0-9+]/g, "") : "";
  const url = phone
    ? `whatsapp://send?phone=${encodeURIComponent(phone)}&text=${encodeURIComponent(text)}`
    : `whatsapp://send?text=${encodeURIComponent(text)}`;
  onStage?.("opening");
  if (signal?.aborted) return false;
  try {
    await Linking.openURL(url);
  } catch (err) {
    console.warn("[share] WhatsApp open failed", err);
    return false;
  }
  await bumpUsageCounter("shares_sent").catch(() => undefined);
  return true;
}

export async function shareKaataViaWhatsApp(
  person: {
    id?: string;
    name: string;
    phone: string | null;
    currency?: string;
    tab_unsynced?: number;
  },
  balance: number,
  self: Self | null,
  entries: Entry[],
  lang: LocaleCode,
  settled?: SettledInfo,
  onStage?: (stage: WhatsAppShareStage) => void,
  signal?: AbortSignal,
  currencyCode: string = getCurrentCurrencyCode(),
  options?: WhatsAppShareOptions,
): Promise<boolean> {
  if (signal?.aborted) return false;
  requireCurrencyCode(currencyCode);
  toMinorUnits(balance);
  if (person.tab_unsynced === 1) throw new Error("Shared bill is not fully synced");
  assertSingleCurrency(
    options?.includeBillLink === false ? [person] : [person, ...entries],
    currencyCode,
  );
  if (options?.billMedia && options.includeBillLink !== false) {
    return shareKaataCurrenciesViaWhatsApp(
      person,
      self,
      [{ currency: currencyCode, balance, entries, settled }],
      lang,
      onStage,
      signal,
      options,
    );
  }
  const accountWith = billSenderName(self);
  // Freeze the selected currency before upload; changing the view while the
  // request is in flight must never relabel this permanent statement.
  const currency = getCurrencyUnitForLocale(currencyCode, lang);
  const draft = {
    phone: person.phone,
    message: currencyMessage(
      person.name,
      accountWith,
      [{ currency, balance }],
      lang,
      "share.settled.line",
      options?.messageTemplate,
    ),
    lang,
    editMessage: options?.editMessage,
    onStage,
    signal,
  };
  if (options?.includeBillLink === false) return sendWhatsAppDraft(draft);
  const snapshot = buildSharedLedger({
    person,
    balance,
    entries,
    self,
    lang,
    settled,
    currencyCode,
    currencyLabel: currency,
  });
  return sendWhatsAppDraft(draft, { snapshot });
}
