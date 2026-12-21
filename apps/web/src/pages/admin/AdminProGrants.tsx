import { CircleMinus, Plus } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { ReviewAccount, useGoldEditor, type GoldEditorProps } from "./AdminGoldEditor";
import {
  changeAdminProGrant,
  MAX_GRANT_REASON_LENGTH,
  proGrantExpiry,
  proGrantReason,
  type AdminProGrant,
  type AdminProGrantAction,
} from "./admin-pro-grants";
import { fmtDateTime, reportingDay } from "./dates";

type Draft = { reason: string } & (
  | { kind: "grant"; day: string }
  | { kind: "revoke"; grant: AdminProGrant }
);

function newDraft(active: AdminProGrant | null): Draft {
  return active
    ? { kind: "revoke", grant: active, reason: "" }
    : { kind: "grant", day: "", reason: "" };
}

function grantHeading(draft: Draft | null, reviewing: boolean) {
  if (!draft) return "Complimentary access";
  if (draft.kind === "revoke") return reviewing ? "Review revocation" : "Revoke complimentary Gold";
  return reviewing ? "Review Gold grant" : "Grant complimentary Gold";
}

function grantHint(available: boolean, active: AdminProGrant | null, draft: Draft | null) {
  if (!available) return "Complimentary access is unavailable on this server.";
  if (active) return "Revoking this grant leaves paid Gold access unchanged.";
  return draft
    ? "Set an end date for Gold access without a payment."
    : "No active grant. Give Gold for a fixed period without a payment.";
}

export function grantEffect(review: AdminProGrantAction, paid: string | null, now = Date.now()) {
  if (review.kind === "revoke") {
    return paid && Date.parse(paid) > now
      ? `Complimentary access ends now. Paid Gold continues through ${fmtDateTime(paid)} Kabul time.`
      : "Gold ends immediately and this account returns to the free plan.";
  }
  return paid && Date.parse(paid) >= Date.parse(review.expires_at)
    ? "Paid Gold already covers this period. This grant won’t extend access."
    : "The grant starts immediately and leaves any paid time unchanged.";
}

export function AdminProGrants(props: GoldEditorProps) {
  const { status, disabled, openEditor } = props;
  const active = status.manual_grant;
  const id = useId();
  const [draft, setDraft] = useState<Draft | null>(
    openEditor && !disabled && status.grants_available ? newDraft(active) : null,
  );
  const [review, setReview] = useState<AdminProGrantAction | null>(null);
  const [error, setError] = useState("");
  const { save, heading, busy, blocked, uncertain, conflict, confirm } = useGoldEditor(
    props,
    "change-grant",
    changeAdminProGrant,
    !!draft,
    review,
    () => {
      setDraft(null);
      setReview(null);
    },
  );

  // A retry may confirm an older operation. Only describe the refreshed account.
  const notice =
    !disabled && save.isSuccess
      ? grantChangeNotice(save.variables.kind, save.data.grant.id, active)
      : "";
  const stale =
    !uncertain &&
    (!status.grants_available ||
      (draft?.kind === "grant"
        ? !!active
        : draft?.kind === "revoke" && active?.id !== draft.grant.id));
  const revoke = draft?.kind === "revoke";
  const endDate =
    draft?.kind === "revoke"
      ? draft.grant.expires_at
      : review?.kind === "grant"
        ? review.expires_at
        : "";

  function update(next: Draft | null) {
    if (!save.isIdle) save.reset();
    setError("");
    setReview(null);
    setDraft(next);
  }

  function reviewGrant(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || review || blocked || stale) return;
    const reason = proGrantReason(draft.reason);
    if (!reason) {
      setError(`Enter a reason of up to ${MAX_GRANT_REASON_LENGTH} characters.`);
      return;
    }
    const operation_id = crypto.randomUUID();
    if (draft.kind === "grant") {
      const expires_at = proGrantExpiry(draft.day);
      if (!expires_at) {
        setError("Choose a date that ends in the future in Kabul.");
        return;
      }
      setReview({ kind: "grant", operation_id, reason, expires_at });
    } else {
      setReview({ kind: "revoke", operation_id, reason, grant_id: draft.grant.id });
    }
    setError("");
  }

  function confirmGrant() {
    if (!review || stale) return;
    if (!uncertain && review.kind === "grant" && Date.parse(review.expires_at) <= Date.now()) {
      setError("This date has passed. Go back and choose a new end date.");
      return;
    }
    confirm();
  }

  return (
    <section aria-labelledby={id} className="min-w-0 space-y-4 text-sm text-brand-ink">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 basis-60">
          <h3
            id={id}
            ref={heading}
            tabIndex={-1}
            className="text-base font-semibold tracking-tight outline-none"
          >
            {grantHeading(draft, !!review)}
          </h3>
          {!review && (
            <p className="mt-1 text-brand-sub">
              {grantHint(status.grants_available, active, draft)}
            </p>
          )}
        </div>
        {!draft && status.grants_available && (
          <Button
            type="button"
            variant={active ? "outline" : "default"}
            disabled={blocked}
            onClick={() => update(newDraft(active))}
          >
            {active ? (
              <>
                <CircleMinus aria-hidden />
                Revoke manual grant
              </>
            ) : (
              <>
                <Plus aria-hidden />
                Grant Gold
              </>
            )}
          </Button>
        )}
      </div>
      {notice && (
        <p role="status" className="rounded-lg bg-neutral-100 p-3">
          {notice}
        </p>
      )}
      {draft && (
        <form aria-labelledby={id} className="space-y-4" onSubmit={reviewGrant}>
          {review ? (
            <>
              <dl className="grid gap-4 rounded-lg border border-brand-border p-4 sm:grid-cols-2">
                <ReviewAccount {...props} />
                <div className="min-w-0 [overflow-wrap:anywhere]">
                  <dt className="text-brand-sub">
                    {revoke ? "Reason for revoking" : "Grant reason"}
                  </dt>
                  <dd className="mt-1 font-medium">
                    <bdi>{review.reason}</bdi>
                  </dd>
                  <dt className="mt-2 text-brand-sub">
                    {revoke ? "Original end date" : "Through"}
                  </dt>
                  <dd>{fmtDateTime(endDate)} Kabul time</dd>
                </div>
              </dl>
              <p className="text-brand-sub">{grantEffect(review, status.paid_expires_at)}</p>
            </>
          ) : (
            <div className="grid min-w-0 gap-4 sm:grid-cols-2">
              {draft.kind === "grant" && (
                <div>
                  <label htmlFor={`${id}-day`} className="mb-1.5 block font-medium">
                    Last day of access
                  </label>
                  <Input
                    type="date"
                    id={`${id}-day`}
                    required
                    min={reportingDay(Date.now())}
                    aria-describedby={`${id}-hint`}
                    value={draft.day}
                    className="min-w-0"
                    disabled={busy || stale}
                    onChange={(event) => update({ ...draft, day: event.target.value })}
                  />
                  <p className="mt-1.5 text-[13px] text-brand-sub" id={`${id}-hint`}>
                    Access ends at 23:59 Kabul time.
                  </p>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {[7, 30, 90].map((days) => (
                      <Button
                        key={days}
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={busy || stale}
                        className="px-2.5 shadow-none"
                        onClick={() =>
                          update({ ...draft, day: reportingDay(Date.now() + days * 86_400_000) })
                        }
                      >
                        +{days} days
                      </Button>
                    ))}
                  </div>
                </div>
              )}
              <div className={revoke ? "sm:col-span-2" : ""}>
                <label htmlFor={`${id}-reason`} className="mb-1.5 block font-medium">
                  {revoke ? "Reason for revoking" : "Grant reason"}
                </label>
                <Input
                  id={`${id}-reason`}
                  required
                  maxLength={MAX_GRANT_REASON_LENGTH}
                  autoComplete="off"
                  dir="auto"
                  aria-describedby={`${id}-reason-hint`}
                  placeholder={revoke ? "Trial ended early" : "Customer support extension"}
                  value={draft.reason}
                  disabled={busy || stale}
                  onChange={(event) => update({ ...draft, reason: event.target.value })}
                />
                <p id={`${id}-reason-hint`} className="mt-1.5 text-[13px] text-brand-sub">
                  Appears in the access history.
                </p>
              </div>
            </div>
          )}
          {stale && !conflict && (
            <p role="alert">
              Complimentary access changed. Close this form and check the current grant.
            </p>
          )}
          {(error || save.error) && <p role="alert">{error || save.error?.message}</p>}
          <div className="flex flex-wrap justify-end gap-2">
            {!uncertain && (
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => update(review && !stale && !conflict ? draft : null)}
              >
                {conflict || stale ? "Close" : review ? "Back to edit" : "Cancel"}
              </Button>
            )}
            {review ? (
              <Button type="button" disabled={blocked || stale} onClick={confirmGrant}>
                {busy
                  ? "Saving…"
                  : uncertain
                    ? "Retry same request"
                    : revoke
                      ? "Revoke manual grant"
                      : "Grant Gold"}
              </Button>
            ) : (
              <Button type="submit" disabled={blocked || stale}>
                {revoke ? "Review revocation" : "Review grant"}
              </Button>
            )}
          </div>
        </form>
      )}
      {!!status.grant_history.length && (
        <div className="min-w-0 pt-2">
          <h4 className="mb-3 text-base font-semibold tracking-tight">
            Complimentary access history
          </h4>
          <ul className="divide-y divide-brand-border border-y border-brand-border">
            {status.grant_history.map((grant) => (
              <li key={grant.id} className="grid min-w-0 gap-1 py-4 sm:grid-cols-[6rem_1fr]">
                <span className="font-medium">
                  {grant.revoked_at ? "Revoked" : active?.id === grant.id ? "Active" : "Expired"}
                </span>
                <div className="min-w-0 space-y-1 [overflow-wrap:anywhere]">
                  <p>
                    <bdi>{grant.reason}</bdi>
                  </p>
                  <p className="text-[13px] text-brand-sub">
                    Granted {fmtDateTime(grant.granted_at)} · Through{" "}
                    {fmtDateTime(grant.expires_at)} Kabul time
                  </p>
                  {grant.revoked_at && (
                    <p className="text-[13px] text-brand-sub">
                      Revoked {fmtDateTime(grant.revoked_at)} Kabul time ·{" "}
                      <bdi>{grant.revoke_reason}</bdi>
                    </p>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

export function grantChangeNotice(
  kind: AdminProGrantAction["kind"],
  grantID: string,
  active: AdminProGrant | null,
) {
  if (active && active.id !== grantID) return "A different complimentary grant is now active.";
  if (kind === "revoke")
    return active
      ? "This grant still appears active. Reload the account."
      : "Complimentary access revoked.";
  return active
    ? `Complimentary Gold is active through ${fmtDateTime(active.expires_at)} Kabul time.`
    : "This grant is no longer active. Choose “Grant Gold” to restore complimentary access.";
}
