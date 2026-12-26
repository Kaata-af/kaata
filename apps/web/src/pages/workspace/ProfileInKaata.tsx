import { ContactRound, Handshake, UsersRound } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { useToast } from "../../components/Toast";
import { useI18n } from "../../lib/i18n";
import { WebApiError, type WebSession } from "../../lib/web-auth";
import {
  addDiscoveredWebPerson,
  discoveredWebPerson,
  hasPendingWebWrite,
  type WebLedger,
  type WebPerson,
} from "../../lib/web-ledger";
import type { DirectoryProfile } from "../../lib/web-people";
import { canCancelWebInvitation, cancelWebInvitation, loadWebSharedTabs } from "../../lib/web-tabs";
import { canActInWebBook } from "../../lib/web-visibility";
import { InviteMember } from "./InviteMember";
import { InviteToTally } from "./InviteToTally";
import { profileFailure } from "./profile-failure";
import { personProfileCopy } from "./person-profile-copy";
import { Button, Notice } from "./WorkspaceUI";

export type OpenKaata = {
  ledger: WebLedger;
  /** The kaata can be changed right now. */
  canWrite: boolean;
  refresh: () => Promise<WebLedger | undefined>;
  onPendingChange: (pending: boolean) => void;
  openCustomer: (relationshipId: string) => void;
};

/** The customer that belongs to this account, also one that is archived. */
export function profileCustomer(
  ledger: WebLedger,
  { person }: Pick<DirectoryProfile, "person">,
): WebPerson | undefined {
  return (
    ledger.people.find((row) => row.relationship_id === person.relationshipId) ??
    discoveredWebPerson(ledger, person.accountId)
  );
}

/** What the open kaata and this person have together: a customer, one tally that
 * both see, and a seat in the kaata. Friendship alone gives none of them. */
export function ProfileInKaata({
  profile,
  name,
  session,
  kaata,
  online,
  onChanged,
}: {
  profile: DirectoryProfile;
  name: string;
  session: WebSession;
  kaata: OpenKaata;
  online: boolean;
  onChanged: () => Promise<void>;
}) {
  const { lang } = useI18n();
  const c = personProfileCopy[lang];
  const toast = useToast();
  const { ledger, canWrite } = kaata;
  const [dialog, setDialog] = useState<"tally" | "member" | null>(null);
  const [busy, setBusy] = useState<"customer" | "tally" | null>(null);
  const [error, setError] = useState("");
  const working = useRef(false);

  const { tally, invitedAs, memberAs } = profile.links;
  const customer = profileCustomer(ledger, profile);
  const archived = customer?.archived_at != null;
  const manages = ledger.role === "owner" || ledger.role === "manager";
  const mayAdd = canActInWebBook(ledger, "person.add");
  const mayShare = manages && canActInWebBook(ledger, "entry.amend");
  const mayInvite = manages && ledger.archived_at_ms == null;
  const canReach = profile.canReceiveRequests;
  // Someone who isn't a customer yet becomes one before a tally can be shared.
  const showTally = tally !== "active" && !archived && (!!tally || mayShare);
  const showMember = !!memberAs || !!invitedAs || mayInvite;
  const shownName = `\u2068${ledger.name}\u2069`;
  const [beforeKaata, afterKaata] = c.inKaata.split("{kaata}");

  async function run(kind: "customer" | "tally", task: () => Promise<string>) {
    if (working.current) return;
    working.current = true;
    setBusy(kind);
    setError("");
    try {
      const done = await task();
      await Promise.all([kaata.refresh(), onChanged()]);
      toast.push(done, "success");
    } catch (cause) {
      const pending = hasPendingWebWrite();
      kaata.onPendingChange(pending);
      // The page itself offers to check a save that was never confirmed.
      if (!pending) setError(profileFailure(cause, c, c.notSaved));
    } finally {
      working.current = false;
      setBusy(null);
    }
  }

  const addCustomer = () =>
    run("customer", async () => {
      await addDiscoveredWebPerson(ledger, profile.person.accountId, name);
      return c.customerAdded.replace("{kaata}", shownName);
    });

  const cancelTally = () =>
    run("tally", async () => {
      if (!customer) throw new WebApiError("Refresh and try again.", 409, "invitation_changed");
      const shared = await loadWebSharedTabs(ledger, customer);
      const open = shared.find(({ tab }) => canCancelWebInvitation(tab));
      if (!open) throw new WebApiError("Refresh and try again.", 409, "invitation_changed");
      await cancelWebInvitation(open.tab);
      return c.tallyCancelled;
    });

  return (
    <section className="profile-section" aria-labelledby="profile-in-kaata">
      <h3 id="profile-in-kaata">
        {beforeKaata}
        <bdi>{ledger.name}</bdi>
        {afterKaata}
      </h3>
      {!customer && !mayAdd && !showTally && !showMember ? (
        <p className="profile-note">{c.noPermission}</p>
      ) : (
        <ul className="profile-rows">
          {(customer || mayAdd) && (
            <Row
              icon={tally === "active" ? <Handshake /> : <ContactRound />}
              name={tally === "active" ? c.tally : c.customer}
              badge={archived ? c.archived : tally === "active" ? c.active : undefined}
              help={
                archived
                  ? c.customerArchivedHelp
                  : tally === "active"
                    ? c.tallyActiveHelp
                    : customer
                      ? c.customerOpenHelp
                      : c.customerHelp
              }
            >
              {customer ? (
                <Button
                  type="button"
                  size="sm"
                  onClick={() => kaata.openCustomer(customer.relationship_id)}
                >
                  {c.open}
                </Button>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  disabled={!canWrite || !!busy}
                  onClick={() => void addCustomer()}
                >
                  {busy === "customer" && <span className="workspace-spinner" aria-hidden="true" />}
                  {c.addCustomer}
                </Button>
              )}
            </Row>
          )}
          {showTally && (
            <Row
              icon={<Handshake />}
              name={c.tally}
              badge={
                tally === "pending" ? c.waiting : tally === "declined" ? c.declined : undefined
              }
              help={
                tally === "pending"
                  ? c.tallyWaitingHelp
                  : tally === "declined"
                    ? c.tallyDeclinedHelp
                    : canReach
                      ? c.tallyHelp
                      : c.friendsFirst
              }
            >
              {tally ? (
                mayShare &&
                customer && (
                  <Button
                    type="button"
                    size="sm"
                    disabled={!canWrite || !!busy}
                    onClick={() => void cancelTally()}
                  >
                    {busy === "tally" && <span className="workspace-spinner" aria-hidden="true" />}
                    {tally === "declined" ? c.clear : c.cancel}
                  </Button>
                )
              ) : (
                <Button
                  type="button"
                  size="sm"
                  aria-haspopup="dialog"
                  disabled={!canWrite || !canReach || !!busy}
                  onClick={() => setDialog("tally")}
                >
                  {c.invite}
                </Button>
              )}
            </Row>
          )}
          {showMember && (
            <Row
              icon={<UsersRound />}
              name={c.member}
              badge={memberAs ? c.roles[memberAs] : invitedAs ? c.waiting : undefined}
              help={
                memberAs
                  ? c.memberActiveHelp
                  : invitedAs
                    ? c.memberWaitingHelp.replace("{role}", c.roles[invitedAs])
                    : canReach
                      ? c.memberHelp
                      : c.friendsFirst
              }
            >
              {!memberAs && mayInvite && (
                <Button
                  type="button"
                  size="sm"
                  aria-haspopup="dialog"
                  disabled={!online || !canReach || !!busy}
                  onClick={() => setDialog("member")}
                >
                  {invitedAs ? c.changeRole : c.invite}
                </Button>
              )}
            </Row>
          )}
        </ul>
      )}
      {error && <Notice error>{error}</Notice>}
      {dialog === "tally" && (
        <InviteToTally
          profile={profile}
          name={name}
          session={session}
          kaata={kaata}
          customer={customer}
          onClose={() => setDialog(null)}
          onSent={async () => {
            await Promise.all([kaata.refresh(), onChanged()]);
            setDialog(null);
            toast.push(c.tallySent, "success");
          }}
        />
      )}
      {dialog === "member" && (
        <InviteMember
          profile={profile}
          name={name}
          session={session}
          ledger={ledger}
          onClose={() => setDialog(null)}
          onSent={async () => {
            await onChanged();
            setDialog(null);
            toast.push(c.memberSent, "success");
          }}
        />
      )}
    </section>
  );
}

function Row({
  icon,
  name,
  badge,
  help,
  children,
}: {
  icon: ReactNode;
  name: string;
  badge?: string;
  help: string;
  children?: ReactNode;
}) {
  return (
    <li className="profile-row">
      <span className="profile-row-icon" aria-hidden="true">
        {icon}
      </span>
      <div>
        <p className="profile-row-name">
          {name}
          {badge && <span className="profile-badge">{badge}</span>}
        </p>
        <p>{help}</p>
      </div>
      {children}
    </li>
  );
}
