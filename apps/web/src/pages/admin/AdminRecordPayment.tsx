import { CircleCheck, Info, Plus } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
import { Button } from "../../components/ui/button";
import type { WebProPlan } from "../../lib/web-pro";
import { ReviewAccount, useGoldEditor, type GoldEditorProps } from "./AdminGoldEditor";
import { newPaymentReference, recordAdminProPayment, type ManualProPayment } from "./admin-pro";
import { fmtDateTime } from "./dates";
import { activationEnd } from "./gold-activation";
import {
  activationChanged,
  initialActivation,
  paymentForPlan,
  PaymentFields,
  PendingCheckoutCheck,
  REFERENCE_ERROR,
  type PaymentDraft,
} from "./AdminPaymentFields";
import { billingMethod } from "./gold-slip";

const AMOUNT = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const CHOICE =
  "flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-lg border border-brand-border bg-white px-3 py-2.5 hover:border-neutral-400 has-[:checked]:border-black has-[:checked]:bg-neutral-50 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-black has-[:focus-visible]:ring-offset-2";

type Draft = PaymentDraft & { planID: string; automaticReference: string };
type Review = { plan: WebProPlan; payment: ManualProPayment };

function planName(plan: WebProPlan) {
  return plan.duration_months === 1 ? "Monthly" : "Yearly";
}

function price(plan: WebProPlan) {
  return `${AMOUNT.format(plan.amount_minor / 100)} ${plan.currency}`;
}

export function AdminRecordPayment(props: GoldEditorProps) {
  const { status, openEditor } = props;
  const { plans } = status;
  const id = useId();

  function selectPlan(planID: string) {
    const plan = plans.find((item) => item.id === planID);
    return { planID, activation: initialActivation(status, plan) };
  }

  function newDraft(): Draft {
    return {
      ...selectPlan(plans.length === 1 ? plans[0].id : ""),
      method: "",
      reference: "",
      // Keep the same fallback when going back to edit or retrying a lost confirmation.
      automaticReference: newPaymentReference(),
    };
  }

  const [draft, setDraft] = useState<Draft | null>(() =>
    openEditor && !props.disabled && plans.length ? newDraft() : null,
  );
  const [review, setReview] = useState<Review | null>(null);
  const [error, setError] = useState("");
  const [verified, setVerified] = useState(false);
  const { save, busy, blocked, uncertain, heading, confirm } = useGoldEditor(
    props,
    "record-payment",
    recordAdminProPayment,
    !!draft,
    review?.payment ?? null,
    () => {
      setDraft(null);
      setReview(null);
    },
  );

  const plan = plans.find((item) => item.id === draft?.planID);
  const activation = draft?.activation;
  const stale = activationChanged(status, plan, activation);
  const planChanged =
    review &&
    !plans.some(
      (plan) =>
        plan.id === review.plan.id &&
        plan.amount_minor === review.plan.amount_minor &&
        plan.currency === review.plan.currency &&
        plan.duration_months === review.plan.duration_months,
    );
  const checkCheckout = !!draft && status.pending_checkout && !uncertain;
  const canConfirm =
    !blocked && (uncertain || (!stale && !planChanged && (!checkCheckout || verified)));

  function update(patch: Partial<Draft>) {
    if (!draft) return;
    setError("");
    setDraft({ ...draft, ...patch });
  }

  function reviewPayment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || blocked || review || stale) return;
    const method = draft.method;
    if (!plan || !method) {
      setError("Choose a current Gold plan and payment method.");
      return;
    }
    const payment = paymentForPlan(plan, draft);
    if (!payment) {
      setError(REFERENCE_ERROR);
      return;
    }
    setVerified(false);
    setReview({
      plan,
      payment: { ...payment, reference: payment.reference ?? draft.automaticReference },
    });
  }

  function confirmPayment() {
    if (!canConfirm) return;
    if (!uncertain && activationChanged(status, plan, activation)) {
      setReview(null);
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
            {review ? "Review payment" : draft ? "Record payment" : "Payments"}
          </h3>
          {!review && (
            <p className="mt-1 text-brand-sub">
              {!plans.length
                ? "No Gold plans are available for this account."
                : draft
                  ? "Choose the plan and method that match the payment you received."
                  : "Record a transfer or cash payment to activate or extend Gold."}
            </p>
          )}
        </div>
        {!draft && (
          <Button
            type="button"
            disabled={blocked || !plans.length}
            onClick={() => {
              save.reset();
              setDraft(newDraft());
              setError("");
            }}
          >
            <Plus aria-hidden /> Record payment
          </Button>
        )}
      </div>
      {checkCheckout && (
        <p
          role="status"
          className="flex items-start gap-2 rounded-lg bg-neutral-100 p-3 text-brand-sub"
        >
          <Info aria-hidden className="mt-0.5 size-4 shrink-0" />A HesabPay payment is still
          unconfirmed. Check the receipt to avoid counting it twice.
        </p>
      )}
      {save.isSuccess && (
        <p role="status" className="flex items-start gap-2 rounded-lg bg-neutral-100 p-3">
          <CircleCheck aria-hidden className="mt-0.5 size-4 shrink-0" />
          {save.data.duplicate ? "This payment was already recorded." : "Payment recorded."} Paid
          web term through{" "}
          {fmtDateTime(
            save.data.payment.subscription_expires_at ?? save.data.subscription_expires_at,
          )}{" "}
          Kabul time.
          {status.billing_documents_available &&
            " If you issued an invoice, choose Mark as paid on the invoice, then Link payment."}
        </p>
      )}
      {review ? (
        <div className="space-y-4">
          <div className="grid gap-4 rounded-lg border border-brand-border p-4 sm:grid-cols-2">
            <dl className="min-w-0">
              <ReviewAccount {...props} />
            </dl>
            <dl className="min-w-0 space-y-1.5">
              <div className="flex flex-wrap justify-between gap-x-3">
                <dt className="text-brand-sub">{planName(review.plan)} Gold</dt>
                <dd className="font-semibold tabular-nums">{price(review.plan)}</dd>
              </div>
              <div className="flex flex-wrap justify-between gap-x-3">
                <dt className="text-brand-sub">Method</dt>
                <dd>{billingMethod[review.payment.method]}</dd>
              </div>
              <div className="flex flex-wrap justify-between gap-x-3">
                <dt className="text-brand-sub">
                  {draft?.reference.trim() ? "Transaction ID" : "Kaata reference"}
                </dt>
                <dd className="break-all">{review.payment.reference}</dd>
              </div>
              {activation && (
                <>
                  <div className="flex flex-wrap justify-between gap-x-3">
                    <dt className="text-brand-sub">Activated</dt>
                    <dd>{fmtDateTime(activation.grant.granted_at)}</dd>
                  </div>
                  <div className="flex flex-wrap justify-between gap-x-3">
                    <dt className="text-brand-sub">Paid through</dt>
                    <dd>
                      {fmtDateTime(
                        activationEnd(activation.grant.granted_at, review.plan.duration_months),
                      )}
                    </dd>
                  </div>
                </>
              )}
            </dl>
          </div>
          <p className="text-brand-sub">
            {activation
              ? "The paid period starts at the original Gold activation. Dates are in Kabul time. The grant stays unchanged."
              : `This adds one paid ${review.plan.duration_months === 1 ? "month" : "year"} to web Gold.${status.manual_grant ? " Complimentary access runs separately." : ""}`}
          </p>
          {checkCheckout && (
            <PendingCheckoutCheck verified={verified} setVerified={setVerified} busy={busy} />
          )}
          {planChanged && !uncertain && (
            <p role="alert">This plan changed. Go back and review the current price.</p>
          )}
          {stale && !uncertain && (
            <p role="alert">Gold access changed. Go back and choose the paid period again.</p>
          )}
          {save.error && <p role="alert">{save.error.message}</p>}
          <div className="flex flex-wrap justify-end gap-2">
            {!uncertain && (
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => {
                  save.reset();
                  setReview(null);
                }}
              >
                Back to edit
              </Button>
            )}
            <Button type="button" disabled={!canConfirm} onClick={confirmPayment}>
              {busy ? "Recording…" : uncertain ? "Retry same payment" : "Record payment"}
            </Button>
          </div>
        </div>
      ) : (
        draft && (
          <form className="space-y-4" onSubmit={reviewPayment} aria-labelledby={id}>
            <fieldset className="min-w-0" disabled={busy}>
              <legend className="mb-1.5 font-medium">Gold plan</legend>
              <div className="flex flex-wrap gap-2">
                {plans.map((plan) => (
                  <label key={plan.id} className={`${CHOICE} basis-32`}>
                    <input
                      type="radio"
                      className="size-4 shrink-0 accent-black"
                      name={`${id}-plan`}
                      value={plan.id}
                      checked={draft.planID === plan.id}
                      required
                      onChange={() => update(selectPlan(plan.id))}
                    />
                    <span className="flex min-w-0 flex-1 flex-col flex-wrap justify-between gap-x-2 sm:flex-row">
                      <span className="font-medium">{planName(plan)}</span>
                      <span className="text-brand-sub tabular-nums">{price(plan)}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
            <PaymentFields
              draft={draft}
              update={update}
              status={status}
              plan={plan}
              busy={busy}
              error={error}
            />
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => setDraft(null)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={blocked || stale || !plans.length}>
                Review payment
              </Button>
            </div>
          </form>
        )
      )}
    </section>
  );
}
