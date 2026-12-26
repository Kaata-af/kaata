import { useContext, useEffect, useId, useMemo, useRef, useState } from "react";
import { useI18n } from "../../lib/i18n";
import { isMetal } from "../../lib/mobile-domain";
import { WebApiError, type WebSession } from "../../lib/web-auth";
import { addDiscoveredWebPerson, hasPendingWebWrite, type WebPerson } from "../../lib/web-ledger";
import {
  readDirectoryProfile,
  sendSharedTallyRequest,
  type DirectoryProfile,
} from "../../lib/web-people";
import {
  cancelWebInvitationDraft,
  createWebTabGroup,
  newWebTabGroupDraft,
  type WebTabGroupDraft,
  type WebTabRecordingMode,
} from "../../lib/web-tabs";
import { workspaceCopy } from "./copy";
import { FormDialog } from "./FormDialog";
import { SearchField } from "./ListToolbar";
import { peopleInView } from "./model";
import { personProfileCopy } from "./person-profile-copy";
import { profileFailure, unanswered } from "./profile-failure";
import type { OpenKaata } from "./ProfileInKaata";
import { sharedAccountCanStart } from "./shared-tallies-model";
import { sharedTalliesCopy } from "./shared-tallies-copy";
import { GoldLink, WebProAccess } from "./WebPro";
import { Notice } from "./WorkspaceUI";

const MODES = ["review", "notify", "notify_one_way"] as const;
const MATCHES = 6;

/** An invitation of ours that nobody joined yet, for example one made as a link. */
export function openInvitation(customer: WebPerson | undefined) {
  return customer?.shared?.tabs.find(
    (tab) =>
      tab.closed_at_ms == null && tab.unjoined_invitation && tab.role === "a" && tab.group_id,
  );
}

export function InviteToTally({
  profile,
  name,
  session,
  kaata,
  customer,
  onClose,
  onSent,
}: {
  profile: DirectoryProfile;
  name: string;
  session: WebSession;
  kaata: OpenKaata;
  /** The customer this account already belongs to, if there is one. */
  customer?: WebPerson;
  onClose: () => void;
  onSent: () => Promise<void>;
}) {
  const { lang } = useI18n();
  const c = personProfileCopy[lang];
  const s = sharedTalliesCopy[lang];
  const id = useId();
  const { ledger } = kaata;
  const [mode, setMode] = useState<WebTabRecordingMode>("review");
  const [existing, setExisting] = useState(false);
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Once the invitation may exist, a retry has to send the very same one.
  const [started, setStarted] = useState(false);
  const draft = useRef<WebTabGroupDraft | null>(null);
  const work = useRef<AbortController | null>(null);
  useEffect(() => () => work.current?.abort(), []);

  const target =
    customer ??
    (existing ? ledger.people.find((row) => row.relationship_id === chosen) : undefined);
  const link = openInvitation(target);
  const gold = useContext(WebProAccess) === "active";
  const needsGold =
    !gold && !link && !started && ledger.enabled_currencies.some((currency) => isMetal(currency));
  // Another person's shared tally can't become this one's.
  const customers = useMemo(
    () => ledger.people.filter((row) => row.archived_at == null && sharedAccountCanStart(row)),
    [ledger.people],
  );
  const matches = useMemo(() => {
    const found = peopleInView(customers, new Map(), query, "all", lang, { sort: "name_asc" });
    // A name proves nothing, but the same one is the likeliest choice.
    const same = (row: WebPerson) => Number(row.name.trim() === name.trim());
    return found.sort((a, b) => same(b) - same(a)).slice(0, MATCHES);
  }, [customers, lang, name, query]);
  const locked = busy || started;

  async function send() {
    if (work.current || needsGold || (existing && !target)) return;
    const controller = new AbortController();
    const { signal } = controller;
    work.current = controller;
    setBusy(true);
    setError("");
    let book = ledger;
    let person = target;
    try {
      // Their answer or a friend's phone may have changed this in the meantime.
      const latest = await readDirectoryProfile(
        profile.person.accountId,
        session,
        ledger.vault_id,
        signal,
      );
      if (latest.links.tally === "pending" || latest.links.tally === "active")
        return await onSent();
      if (!latest.canReceiveRequests)
        throw new WebApiError("Unavailable", 404, "recipient_unavailable");
      let group = link?.group_id;
      if (!group) {
        if (!person) {
          const added = await addDiscoveredWebPerson(ledger, profile.person.accountId, name);
          book = (await kaata.refresh()) ?? ledger;
          person = book.people.find((row) => row.relationship_id === added);
          if (!person) throw new WebApiError("Refresh and try again.", 0, "network");
        }
        if (signal.aborted) return;
        draft.current ??= newWebTabGroupDraft(session.user.name || "", mode);
        setStarted(true);
        await createWebTabGroup(book, person, draft.current, signal);
        group = draft.current.request_id;
      }
      await sendSharedTallyRequest(group, profile.person.accountId, session, signal);
      if (!signal.aborted) await onSent();
    } catch (cause) {
      if (signal.aborted) return;
      kaata.onPendingChange(hasPendingWebWrite());
      setError(profileFailure(cause, c, c.failed));
      if (!unanswered(cause)) {
        // It won't reach them, so the customer goes back to being private.
        if (person && draft.current?.currencies)
          await cancelWebInvitationDraft(book, person, draft.current).catch(() => {});
        draft.current = null;
        setStarted(false);
        await kaata.refresh();
      }
      setBusy(false);
    } finally {
      if (work.current === controller) work.current = null;
    }
  }

  return (
    <FormDialog
      title={c.shareTitle.replace("{name}", `\u2068${name}\u2069`)}
      submit={c.sendInvitation}
      busy={busy}
      disabled={needsGold || (existing && !target)}
      error={error}
      onSubmit={() => void send()}
      onClose={onClose}
    >
      <p className="workspace-dialog-description">{c.shareHelp}</p>
      {needsGold && (
        <Notice>
          {workspaceCopy[lang].goldRequired} <GoldLink />
        </Notice>
      )}
      {!link && (
        <fieldset className="profile-form" disabled={locked}>
          {!customer && customers.length > 0 && (
            <div>
              <span id={`${id}-as`}>{c.shareAs}</span>
              <div className="workspace-choices" role="radiogroup" aria-labelledby={`${id}-as`}>
                <label>
                  <input
                    type="radio"
                    name={`${id}-as`}
                    checked={!existing}
                    onChange={() => setExisting(false)}
                  />
                  <span>
                    {c.newCustomer}
                    <small>
                      <bdi>{name}</bdi>
                    </small>
                  </span>
                </label>
                <label>
                  <input
                    type="radio"
                    name={`${id}-as`}
                    checked={existing}
                    onChange={() => setExisting(true)}
                  />
                  <span>
                    {c.existingCustomer}
                    <small>{c.existingHelp}</small>
                  </span>
                </label>
              </div>
              {existing && (
                <div className="profile-find">
                  <SearchField label={c.findCustomer} value={query} onChange={setQuery} />
                  {matches.length ? (
                    <div className="profile-matches" role="group" aria-label={c.findCustomer}>
                      {matches.map((row) => (
                        <button
                          type="button"
                          key={row.relationship_id}
                          aria-pressed={row.relationship_id === chosen}
                          onClick={() => setChosen(row.relationship_id)}
                        >
                          <bdi>{row.name}</bdi>
                          {row.phone_e164 && <bdi dir="ltr">{row.phone_e164}</bdi>}
                        </button>
                      ))}
                    </div>
                  ) : (
                    <small>{c.noCustomer}</small>
                  )}
                </div>
              )}
            </div>
          )}
          <div>
            <span id={`${id}-how`}>{c.how}</span>
            <div className="workspace-choices" role="radiogroup" aria-labelledby={`${id}-how`}>
              {MODES.map((value) => (
                <label key={value}>
                  <input
                    type="radio"
                    name={`${id}-how`}
                    checked={mode === value}
                    onChange={() => setMode(value)}
                  />
                  <span>
                    {s[value]}
                    <small>
                      {value === "review"
                        ? s.reviewHelp
                        : value === "notify"
                          ? s.notifyHelp
                          : s.oneWayHelp}
                    </small>
                  </span>
                </label>
              ))}
            </div>
          </div>
        </fieldset>
      )}
    </FormDialog>
  );
}
