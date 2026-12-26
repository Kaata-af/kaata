import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useDeferredValue, useState, type FormEvent } from "react";
import { Search } from "lucide-react";
import { WhatsAppGlyph } from "../../components/WhatsApp";
import { openWhatsApp } from "../../lib/whatsapp";
import {
  saveSponsorProposal,
  sponsorProposalsKey,
  useAdminToken,
  useSponsorProposals,
  type SponsorProposal,
  type SponsorProposalStatus,
} from "./api";
import { fmtDateTime } from "./dates";
import { Dialog, Head, Segments } from "./kit/parts";
import { ErrorCard, SkeletonCard, fmtInt } from "./ui";
import "./sponsor-design.css";

const statuses: { value: SponsorProposalStatus; label: string }[] = [
  { value: "new", label: "New" },
  { value: "reviewing", label: "Reviewing" },
  { value: "contacted", label: "Contacted" },
  { value: "accepted", label: "Accepted" },
  { value: "declined", label: "Declined" },
  { value: "archived", label: "Archived" },
];
const PROPOSALS_PAGE_SIZE = 25;
const amountFormat = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });

export function selectSponsorProposals(
  proposals: SponsorProposal[],
  filters: { search: string; status: string },
) {
  const search = filters.search.trim().toLocaleLowerCase();
  const visible = proposals.filter(
    (proposal) =>
      (!filters.status || proposal.status === filters.status) &&
      (!search ||
        [
          proposal.business_name,
          proposal.contact_name,
          proposal.phone,
          proposal.proposal,
          offeredBudget(proposal),
        ].some((value) => value.toLocaleLowerCase().includes(search))),
  );
  return visible.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at) || b.id - a.id);
}

function offeredBudget(proposal: SponsorProposal) {
  if (proposal.budget_offer?.trim()) return proposal.budget_offer;
  if (proposal.budget_amount && proposal.budget_currency) {
    return `${amountFormat.format(Number(proposal.budget_amount))} ${proposal.budget_currency}`;
  }
  return "";
}

export function SponsorProposals() {
  const token = useAdminToken();
  const client = useQueryClient();
  const query = useSponsorProposals();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [limit, setLimit] = useState(PROPOSALS_PAGE_SIZE);
  const deferredSearch = useDeferredValue(search);
  const [review, setReview] = useState<SponsorProposal | null>(null);
  const [notice, setNotice] = useState("");
  const save = useMutation({
    mutationFn: (input: {
      proposal: SponsorProposal;
      status: SponsorProposalStatus;
      notes: string;
    }) => saveSponsorProposal(token, input.proposal, { status: input.status, notes: input.notes }),
    onSuccess: () => {
      setReview(null);
      setNotice("Proposal review saved.");
    },
    // Refetch after a lost response or revision conflict without resending the
    // write. The original review and its draft stay open when a write fails.
    onSettled: () => client.invalidateQueries({ queryKey: sponsorProposalsKey(token) }),
  });

  function openReview(proposal: SponsorProposal | null) {
    save.reset();
    setNotice("");
    setReview(proposal);
  }

  const proposals = query.data?.proposals ?? [];
  const visible = selectSponsorProposals(proposals, { search: deferredSearch, status });
  const counts = new Map<SponsorProposalStatus, number>();
  for (const proposal of proposals) {
    counts.set(proposal.status, (counts.get(proposal.status) ?? 0) + 1);
  }
  function changeStatus(value: string) {
    setStatus(value);
    setLimit(PROPOSALS_PAGE_SIZE);
  }

  return (
    <div className="min-w-0 space-y-5">
      <Head title="Proposals">
        <a className="ka-btn" href="#sponsorships">
          Manage banners
        </a>
      </Head>
      {notice && (
        <p role="status" className="ka-notice" data-tone="plain">
          {notice}
        </p>
      )}
      {review && (
        <ProposalReview
          key={review.id}
          proposal={review}
          busy={save.isPending}
          saveError={save.error?.message}
          onClose={() => openReview(null)}
          onSave={(nextStatus, notes) =>
            save.mutate({ proposal: review, status: nextStatus, notes })
          }
        />
      )}
      {query.isError && (
        <ErrorCard
          message={
            query.data
              ? "Couldn’t refresh proposals. Showing the last inbox."
              : `Couldn’t load promotion proposals. ${query.error.message}`
          }
          onRetry={() => void query.refetch()}
        />
      )}
      {query.isPending && <SkeletonCard lines={4} />}
      {query.data && (
        <>
          <div className="flex min-w-0 flex-col gap-3">
            <Segments<string>
              label="Proposal status"
              value={status}
              options={[
                { value: "", label: "All", count: proposals.length },
                ...statuses.map((item) => ({ ...item, count: counts.get(item.value) ?? 0 })),
              ]}
              onChange={changeStatus}
            />
            <label className="ka-search">
              <Search aria-hidden="true" />
              <input
                type="search"
                value={search}
                onChange={(event) => {
                  setSearch(event.target.value);
                  setLimit(PROPOSALS_PAGE_SIZE);
                }}
                placeholder="Search business, contact or offer"
                aria-label="Search proposals"
              />
            </label>
          </div>
          <section
            className="ka-list"
            aria-label="Proposal inbox"
            aria-busy={search !== deferredSearch}
          >
            <header className="flex flex-wrap items-center justify-between gap-2 border-b border-brand-border px-4 py-3">
              <h2 className="text-sm font-semibold text-brand-ink">Proposal inbox</h2>
              <p className="ka-muted" role="status">
                {status || deferredSearch
                  ? `${fmtInt(visible.length)} matching`
                  : `${fmtInt(proposals.length)} received · ${fmtInt(counts.get("new") ?? 0)} new`}
              </p>
            </header>
            {visible.length === 0 ? (
              <div className="ka-empty">
                <strong>
                  {proposals.length === 0
                    ? "No promotion proposals yet."
                    : "No proposals match these filters."}
                </strong>
                {proposals.length > 0 && (
                  <button
                    type="button"
                    className="ka-btn"
                    onClick={() => {
                      setSearch("");
                      changeStatus("");
                    }}
                  >
                    Clear filters
                  </button>
                )}
              </div>
            ) : (
              <ul className="ka-rows">
                {visible.slice(0, limit).map((proposal) => (
                  <li key={proposal.id} className="ka-proposal-row">
                    <div className="min-w-0">
                      <div className="ka-person-name">
                        <bdi>{proposal.business_name || "Business name unavailable"}</bdi>
                        <span
                          className="ka-pill"
                          data-tone={proposal.status === "new" ? "dark" : "line"}
                        >
                          {statuses.find((item) => item.value === proposal.status)?.label ??
                            proposal.status}
                        </span>
                      </div>
                      <p className="ka-person-sub">
                        <ProposalContact proposal={proposal} />
                        {" · "}
                        {fmtDateTime(proposal.created_at)} Kabul
                      </p>
                      <p className="mt-1 line-clamp-2 whitespace-pre-wrap text-sm text-brand-sub [overflow-wrap:anywhere]">
                        <bdi>{proposal.proposal}</bdi>
                      </p>
                    </div>
                    <div className="ka-proposal-offer">
                      <p className="line-clamp-2 whitespace-pre-wrap text-sm font-medium text-brand-ink [overflow-wrap:anywhere]">
                        <bdi>{offeredBudget(proposal)}</bdi>
                      </p>
                      {proposal.duration && (
                        <p className="ka-person-sub line-clamp-2">
                          <bdi>{proposal.duration}</bdi>
                        </p>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <ProposalChat proposal={proposal} compact />
                      <button
                        type="button"
                        className="ka-btn"
                        aria-label={
                          proposal.business_name
                            ? `Review proposal from ${proposal.business_name}`
                            : `Review proposal #${proposal.id}`
                        }
                        onClick={() => openReview(proposal)}
                      >
                        Review
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {visible.length > limit && (
              <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-brand-border px-4 py-3">
                <p className="ka-muted">
                  Showing {fmtInt(limit)} of {fmtInt(visible.length)}
                </p>
                <button
                  type="button"
                  className="ka-btn"
                  onClick={() => setLimit((count) => count + PROPOSALS_PAGE_SIZE)}
                >
                  Show more
                </button>
              </footer>
            )}
          </section>
        </>
      )}
    </div>
  );
}

function ProposalContact({ proposal }: { proposal: SponsorProposal }) {
  return (
    <>
      <bdi>{proposal.contact_name}</bdi>
      {proposal.contact_name && proposal.phone ? " · " : null}
      {proposal.phone && <bdi dir="ltr">{proposal.phone}</bdi>}
      {!proposal.contact_name && !proposal.phone && "Contact details unavailable"}
    </>
  );
}

function ProposalChat({ proposal, compact }: { proposal: SponsorProposal; compact?: boolean }) {
  if (!/^\+[1-9][0-9]{6,14}$/.test(proposal.phone)) return null;
  return (
    <button
      type="button"
      className="ka-btn"
      data-look="primary"
      data-icon={compact || undefined}
      aria-label={`Open WhatsApp with ${proposal.contact_name || proposal.phone}`}
      title="Open WhatsApp"
      onClick={() => void openWhatsApp({ phone: proposal.phone })}
    >
      <WhatsAppGlyph />
      {!compact && "WhatsApp"}
    </button>
  );
}

function ProposalReview({
  proposal,
  busy,
  saveError,
  onClose,
  onSave,
}: {
  proposal: SponsorProposal;
  busy: boolean;
  saveError?: string;
  onClose: () => void;
  onSave: (status: SponsorProposalStatus, notes: string) => void;
}) {
  const [validationError, setValidationError] = useState("");
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const notes = String(form.get("notes") ?? "");
    if (Array.from(notes).length > 5000) {
      setValidationError("Notes can have up to 5,000 characters.");
      return;
    }
    setValidationError("");
    onSave(String(form.get("status")) as SponsorProposalStatus, notes);
  }

  return (
    <Dialog
      title={proposal.business_name || "Business name unavailable"}
      sub={`Proposal #${proposal.id} · ${fmtDateTime(proposal.created_at)} Kabul`}
      onClose={onClose}
      busy={busy}
    >
      <form onSubmit={submit}>
        <div className="ka-dialog-body">
          <dl className="grid min-w-0 gap-4 text-sm sm:grid-cols-2">
            <div className="min-w-0">
              <dt className="ka-muted">Contact</dt>
              <dd className="mt-1 [overflow-wrap:anywhere]">
                <ProposalContact proposal={proposal} />
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="ka-muted">Price offer</dt>
              <dd className="mt-1 whitespace-pre-wrap font-medium [overflow-wrap:anywhere]">
                <bdi>{offeredBudget(proposal)}</bdi>
              </dd>
            </div>
            {proposal.duration && (
              <div className="min-w-0 sm:col-span-2">
                <dt className="ka-muted">Duration</dt>
                <dd className="mt-1 whitespace-pre-wrap [overflow-wrap:anywhere]">
                  <bdi>{proposal.duration}</bdi>
                </dd>
              </div>
            )}
            <div className="min-w-0 sm:col-span-2">
              <dt className="ka-muted">Proposal</dt>
              <dd className="mt-1 whitespace-pre-wrap [overflow-wrap:anywhere]">
                <bdi>{proposal.proposal}</bdi>
              </dd>
            </div>
          </dl>
          <fieldset
            disabled={busy}
            className="grid min-w-0 gap-4 border-t border-brand-border pt-4"
          >
            <label className="ka-field">
              Status
              <select name="status" className="ka-input" defaultValue={proposal.status}>
                {statuses.map((item) => (
                  <option key={item.value} value={item.value}>
                    {item.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="ka-field">
              Internal notes
              <textarea name="notes" defaultValue={proposal.notes} dir="auto" rows={4} />
            </label>
          </fieldset>
          {(validationError || saveError) && (
            <p role="alert" className="ka-notice" data-tone="problem">
              {validationError || saveError}
            </p>
          )}
        </div>
        <div className="ka-dialog-foot">
          <ProposalChat proposal={proposal} />
          <button type="submit" className="ka-btn" data-look="primary" disabled={busy}>
            {busy ? "Saving…" : "Save review"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
