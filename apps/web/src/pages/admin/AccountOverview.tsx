import { useState, type ReactNode } from "react";
import { ArrowLeft, Boxes, CreditCard, Link2, MessageSquare, NotebookPen } from "lucide-react";
import { shownAccountNumber } from "../../lib/web-account";
import { billingURL } from "./billing-directory";
import { CustomerContact } from "./CustomerContact";
import { PRODUCT_NAMES, useCustomer } from "./customers";
import { ago, count, shortDay } from "./format";
import { ErrorCard, SkeletonCard, fmtDateTime } from "./ui";

const usageStage = {
  new: "New",
  active: "Active",
  quiet: "Quiet",
  stopped: "Stopped",
  tried: "Tried",
};

export function AccountOverview({ id, from, children }: {
  id: string;
  from: string | null;
  children: ReactNode;
}) {
  const query = useCustomer(id);
  const data = query.data;
  const person = data?.person;
  const network = from === "accounts" || from === "kaatas";
  const [tools, setTools] = useState(network);
  const [contact, setContact] = useState(false);
  const name = person?.name || person?.shop || person?.email || "Customer";
  const gold = person?.gold_until && Date.parse(person.gold_until) > Date.now();

  return (
    <article className="ka-stack ku-account">
      <a className="ka-admin-back justify-self-start" href={network ? "#big-networks?view=" + from : "#users"}>
        <ArrowLeft size={15} aria-hidden="true" /> {network ? "Big networks" : "People"}
      </a>
      {query.isPending && !tools && <SkeletonCard lines={7} />}
      {query.isError && (
        <ErrorCard message="Customer activity couldn’t be loaded." onRetry={() => void query.refetch()} />
      )}
      {data && person && (
        <>
          <header className="ku-profile-head">
            <div className="min-w-0">
              <h1><bdi>{name}</bdi></h1>
              <p className="ku-profile-identity">
                {person.shop && person.shop !== name && <bdi>{person.shop}</bdi>}
                {person.phone && <bdi>{person.phone}</bdi>}
                {person.email && person.email !== name && <bdi>{person.email}</bdi>}
                {person.account_number && <bdi>ID {shownAccountNumber(person.account_number)}</bdi>}
              </p>
            </div>
            <div className="ku-profile-actions">
              <a className="ka-btn" href={billingURL(id)}><CreditCard /> Gold &amp; billing</a>
              <button type="button" className="ka-btn" data-look="primary" onClick={() => setContact(true)}>
                <MessageSquare /> Follow up
              </button>
            </div>
          </header>
          <dl className="ku-profile-facts">
            <div>
              <dt>Last seen</dt>
              <dd title={person.last_seen ? fmtDateTime(person.last_seen) : undefined}>
                {person.last_seen ? ago(person.last_seen) : "—"}
              </dd>
            </div>
            <div>
              <dt>Gold access</dt>
              <dd>{gold ? (person.gold_kind === "gift" ? "Complimentary" : "Active Gold") : person.gold_until ? "Expired" : "Free"}</dd>
              {person.gold_until && <small>{gold ? "Through" : "Ended"} {shortDay(person.gold_until)}</small>}
            </div>
            <div>
              <dt>Follow-up</dt>
              <dd>{person.follow_up_on ? shortDay(person.follow_up_on) : "None scheduled"}</dd>
              {person.follow_up_reason && <small><bdi>{person.follow_up_reason}</bdi></small>}
            </div>
            <div>
              <dt>Last WhatsApp</dt>
              <dd>{person.messaged_at ? shortDay(person.messaged_at) : data.outreach_at ? shortDay(data.outreach_at) : "—"}</dd>
            </div>
          </dl>
          <div className="ku-profile-grid">
            <section className="ku-detail-card" aria-label="Customer notes">
              <h2><NotebookPen size={17} aria-hidden="true" /> Contact history</h2>
              {data.notes.length ? (
                <ul className="ku-profile-list">
                  {data.notes.slice(0, 3).map((note) => (
                    <li key={note.id}>
                      <div>
                        <p className="line-clamp-3 [overflow-wrap:anywhere]"><bdi>{note.body}</bdi></p>
                        <small>{note.kind === "whatsapp" ? "WhatsApp" : note.kind === "done" ? "Followed up" : "Note"}</small>
                      </div>
                      <small>{shortDay(note.created_at)}</small>
                    </li>
                  ))}
                </ul>
              ) : <p className="ku-quiet">No notes or WhatsApp messages recorded.</p>}
              <button type="button" className="ka-btn" data-small onClick={() => setContact(true)}>
                {data.notes.length > 3 ? "Open history and add note" : "Add note"}
              </button>
            </section>
            <section className="ku-detail-card" aria-label="Customer product usage">
              <h2><Boxes size={17} aria-hidden="true" /> Product usage</h2>
              {data.usage?.length ? (
                <ul className="ku-profile-list">
                  {data.usage.map((row) => (
                    <li key={row.product}>
                      <div>
                        <p>{PRODUCT_NAMES[row.product]}</p>
                        <small>{count(row.records_30)} records in 30 days</small>
                      </div>
                      <span className="ka-pill">{usageStage[row.stage]}</span>
                    </li>
                  ))}
                </ul>
              ) : <p className="ku-quiet">No Inventory, Roznamcha or Hawala activity recorded.</p>}
              {data.source && (
                <div className="ku-attribution">
                  <Link2 size={15} aria-hidden="true" />
                  <span>Acquired via <bdi>{data.source.title || data.source.key}</bdi>{data.source.method === "ip_match" ? " (estimated)" : ""}</span>
                </div>
              )}
            </section>
          </div>
          {contact && <CustomerContact
            contact={{ id, person, kind: person.follow_up_on ? "follow_up" : "hello" }}
            onClose={() => setContact(false)}
          />}
        </>
      )}
      {query.isFetched && !data ? (
        <section className="ku-detail-card" aria-label="Account details">{children}</section>
      ) : (
        <details
          className="ku-detail-card ku-account-tools"
          open={tools}
          onToggle={(event) => setTools(event.currentTarget.open)}
        >
          <summary>Account details, kaatas and security</summary>
          {tools && children}
        </details>
      )}
    </article>
  );
}
