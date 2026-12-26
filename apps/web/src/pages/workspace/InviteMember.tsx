import { useEffect, useId, useRef, useState } from "react";
import { useI18n } from "../../lib/i18n";
import type { WebSession } from "../../lib/web-auth";
import type { WebLedger } from "../../lib/web-ledger";
import {
  inviteKaataMember,
  readLimitedRoles,
  type DirectoryProfile,
  type LimitedRole,
} from "../../lib/web-people";
import { FormDialog } from "./FormDialog";
import { personProfileCopy } from "./person-profile-copy";
import { profileFailure } from "./profile-failure";

const ROLES = ["editor", "clerk", "viewer"] as const;

/** Asks somebody to work in the kaata. A manager needs a proof that only the
 * owner's phone can sign, so that role isn't offered here. */
export function InviteMember({
  profile,
  name,
  session,
  ledger,
  onClose,
  onSent,
}: {
  profile: DirectoryProfile;
  name: string;
  session: WebSession;
  ledger: WebLedger;
  onClose: () => void;
  onSent: () => Promise<void>;
}) {
  const { lang } = useI18n();
  const c = personProfileCopy[lang];
  const id = useId();
  const now = profile.links.invitedAs;
  const [choice, setChoice] = useState<string>(ROLES.find((role) => role === now) ?? "editor");
  const [limited, setLimited] = useState<LimitedRole[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const work = useRef<AbortController | null>(null);
  const owner = ledger.role === "owner";

  useEffect(() => () => work.current?.abort(), []);
  useEffect(() => {
    if (!owner) return;
    const reader = new AbortController();
    // Without them the three usual roles are still there.
    readLimitedRoles(ledger.vault_id, session, reader.signal).then(
      (roles) => {
        if (!reader.signal.aborted) setLimited(roles);
      },
      () => {},
    );
    return () => reader.abort();
  }, [ledger.vault_id, owner, session]);

  async function send() {
    if (work.current) return;
    const controller = new AbortController();
    work.current = controller;
    setBusy(true);
    setError("");
    const custom = limited.find((role) => role.id === choice);
    const role = custom?.base ?? ROLES.find((each) => each === choice) ?? "viewer";
    try {
      await inviteKaataMember(
        ledger.vault_id,
        profile.person.accountId,
        { role, limited: custom },
        session,
        controller.signal,
      );
      if (!controller.signal.aborted) await onSent();
    } catch (cause) {
      if (controller.signal.aborted) return;
      setError(profileFailure(cause, c, c.failed));
      setBusy(false);
    } finally {
      if (work.current === controller) work.current = null;
    }
  }

  const option = (value: string, label: string, help: string) => (
    <label key={value}>
      <input type="radio" name={id} checked={choice === value} onChange={() => setChoice(value)} />
      <span>
        <bdi>{label}</bdi>
        <small>{help}</small>
      </span>
    </label>
  );
  return (
    <FormDialog
      title={c.memberTitle
        .replace("{name}", `\u2068${name}\u2069`)
        .replace("{kaata}", `\u2068${ledger.name}\u2069`)}
      submit={c.sendInvitation}
      busy={busy}
      error={error}
      onSubmit={() => void send()}
      onClose={onClose}
    >
      <p className="workspace-dialog-description">{c.memberTitleHelp}</p>
      <fieldset className="profile-form" disabled={busy}>
        <div>
          <span id={`${id}-role`}>{c.role}</span>
          <div className="workspace-choices" role="radiogroup" aria-labelledby={`${id}-role`}>
            {ROLES.map((role) => option(role, c.roles[role], c.roleHelp[role]))}
            {limited.map((role) =>
              option(
                role.id,
                role.name,
                [c.roles[role.base], ...role.hides.map((part) => c.hides[part])].join(" · "),
              ),
            )}
          </div>
          {owner && <small>{c.adminHint}</small>}
        </div>
      </fieldset>
    </FormDialog>
  );
}
