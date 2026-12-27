import { useEffect, useMemo, useRef, useState } from "react";
import { getWebSession, isSameWebSession, type WebSession } from "../../lib/web-auth";
import { readTabCopies } from "../../lib/web-copies";
import type { WebLedger, WebPerson } from "../../lib/web-ledger";
import { outboxItems } from "../../lib/web-outbox";
import { fetchWebTab } from "../../lib/web-tabs";
import type { BarButton } from "./RecordActions";
import type { OpenTally } from "./Transactions";
import type { TallyWords } from "./tally-words";

// Inventory and cash records carry the tally ID. A name is never an account ID.
// Only an explicit "Open tally" may need to consult a shared account.
export async function sharedSource(
  session: WebSession,
  ledger: WebLedger,
  id: string,
  signal: AbortSignal,
  currency?: string,
  name?: string,
): Promise<WebPerson | undefined> {
  const local = outboxItems().find(
    (item) =>
      item.vault === ledger.vault_id &&
      item.op.action === "shared" &&
      item.op.change.entry.id === id,
  )?.op;
  if (local?.action === "shared")
    return ledger.people.find((p) => p.relationship_id === local.person.relationship_id);
  const candidates = ledger.people
    .filter((p) => p.shared?.tabs.some((tab) => !currency || tab.currency === currency))
    .sort((a, b) => Number(b.name === name) - Number(a.name === name));
  for (const person of candidates) {
    if (signal.aborted) return;
    const copies = await readTabCopies(session, ledger, person);
    if (copies?.some((period) => period.entries.some((row) => row.id === id))) return person;
  }
  for (const person of candidates) {
    for (const binding of person.shared!.tabs) {
      if (currency && binding.currency !== currency) continue;
      if (signal.aborted || !isSameWebSession(getWebSession(), session)) return;
      const period = await fetchWebTab(binding.id, binding.role, signal);
      if (period.entries.some((row) => row.id === id)) return person;
    }
  }
}

export function privateSources(ledger: WebLedger) {
  const people = new Map(ledger.people.map((person) => [person.relationship_id, person]));
  const sources = new Map<string, WebPerson>();
  for (const row of [...ledger.entries, ...(ledger.shared_private_entries ?? [])]) {
    const person = people.get(row.relationship_id);
    if (person && !row.is_deleted) sources.set(row.id, person);
  }
  return sources;
}

export function useBookTally(
  ledger: WebLedger,
  session: WebSession,
  words: TallyWords,
  openRow: string,
  onOpen?: OpenTally,
) {
  const people = useMemo(
    () => (onOpen ? privateSources(ledger) : new Map<string, WebPerson>()),
    [ledger, onOpen != null],
  );
  const request = useRef<AbortController | null>(null);
  const [loading, setLoading] = useState("");
  const [failed, setFailed] = useState("");
  useEffect(() => {
    setFailed("");
    setLoading("");
    return () => {
      request.current?.abort();
      request.current = null;
    };
  }, [ledger.vault_id, openRow]);
  async function find(id: string, currency?: string, name?: string) {
    if (!onOpen || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setLoading(id);
    setFailed("");
    try {
      const person = await sharedSource(session, ledger, id, controller.signal, currency, name);
      if (controller.signal.aborted || !isSameWebSession(getWebSession(), session)) return;
      if (person) onOpen({ id, relationship_id: person.relationship_id });
      else setFailed(id);
    } catch {
      if (!controller.signal.aborted) setFailed(id);
    } finally {
      if (request.current === controller) {
        request.current = null;
        setLoading("");
      }
    }
  }
  function button(id: string, shared: boolean, currency?: string, name?: string): BarButton | null {
    const person = shared ? undefined : people.get(id);
    if (!onOpen || (!shared && !person)) return null;
    return {
      label: words.edit("openTally"),
      icon: "eye",
      busy: loading === id,
      disabled: !!loading,
      onPress: () =>
        person
          ? onOpen({ id, relationship_id: person.relationship_id })
          : void find(id, currency, name),
    };
  }
  return { people, button, failed };
}
