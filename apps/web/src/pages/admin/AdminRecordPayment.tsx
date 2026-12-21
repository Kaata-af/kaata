import { CircleCheck, Info, Plus } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import type { WebProPlan } from "../../lib/web-pro";
import { ReviewAccount, useGoldEditor, type GoldEditorProps } from "./AdminGoldEditor";
import {
  MANUAL_PAYMENT_METHODS,
  manualProReference,
  recordAdminProPayment,
  type ManualPaymentMethod,
  type ManualProPayment,
} from "./admin-pro";
import { fmtDateTime, reportingDay } from "./dates";

const METHODS: Record<ManualPaymentMethod, string> = {
  cash: "Cash",
  bank_transfer: "Bank transfer",
  other: "Other",
};
const AMOUNT = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const CHOICE =
  "flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-lg border border-brand-border bg-white px-3 py-2.5 hover:border-neutral-400 has-[:checked]:border-black has-[:checked]:bg-neutral-50 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-black has-[:focus-visible]:ring-offset-2";

type Draft = { planID: string; method: ManualPaymentMethod | ""; reference: string };
type Review = { plan: WebProPlan; payment: ManualProPayment };

function planName(plan: WebProPlan) {
  return plan.duration_months === 1 ? "Monthly" : "Yearly";
}

function price(plan: WebProPlan) {
  return `${AMOUNT.format(plan.amount_minor / 100)} ${plan.currency}`;
}

export function paymentReference(method: ManualPaymentMethod, input: string) {
  if (method === "cash" && !input.trim()) {
    const id = crypto.randomUUID().replaceAll("-", "").slice(0, 16).toUpperCase();
    return `CASH-${reportingDay(Date.now())}-${id}`;
  }
  return manualProReference(input);
}

export function AdminRecordPayment(props: GoldEditorProps & { initialPlan?: string }) {
  const { status, openEditor } = props;
  const { plans } = status;
  const id = useId();
  const initial: Draft = {
    planID: plans.length === 1 ? plans[0].id : "",
    method: "",
    reference: "",
  };
  const [draft, setDraft] = useState<Draft | null>(
    openEditor && !props.disabled && plans.length
      ? { ...initial, planID: props.initialPlan ?? initial.planID }
      : null,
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
  const canConfirm = !blocked && (uncertain || (!planChanged && (!checkCheckout || verified)));

  function update(patch: Partial<Draft>) {
    if (!draft) return;
    setError("");
    setDraft({ ...draft, ...patch });
  }

  function reviewPayment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || blocked || review) return;
    const plan = plans.find((plan) => plan.id === draft.planID);
    const method = draft.method;
    if (!plan || !method) {
      setError("Choose a current Gold plan and payment method.");
      return;
    }
    const reference = paymentReference(method, draft.reference);
    if (!reference) {
      setError("Use 3 to 64 letters, numbers, periods, underscores, slashes or hyphens.");
      return;
    }
    // Keep the generated cash reference if the operator goes back to edit.
    update({ reference });
    setVerified(false);
    setReview({ plan, payment: { method, reference, plan_id: plan.id } });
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
                  : "Record an offline payment to activate or extend Gold."}
            </p>
          )}
        </div>
        {!draft && (
          <Button
            type="button"
            disabled={blocked || !plans.length}
            onClick={() => {
              save.reset();
              setDraft(initial);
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
          {save.data.duplicate ? "This receipt was already recorded." : "Payment recorded."} Paid
          web term through {fmtDateTime(save.data.subscription_expires_at)} Kabul time.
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
                <dd>{METHODS[review.payment.method]}</dd>
              </div>
              <div className="flex flex-wrap justify-between gap-x-3">
                <dt className="text-brand-sub">Receipt</dt>
                <dd className="break-all">{review.payment.reference}</dd>
              </div>
            </dl>
          </div>
          <p className="text-brand-sub">
            This adds one paid {review.plan.duration_months === 1 ? "month" : "year"} to web Gold.
            {status.manual_grant && " Complimentary access runs separately."}
          </p>
          {checkCheckout && (
            <label className="flex cursor-pointer items-start gap-2">
              <input
                type="checkbox"
                className="mt-0.5 size-4 shrink-0 accent-black"
                checked={verified}
                disabled={busy}
                onChange={(event) => setVerified(event.target.checked)}
              />
              I verified this payment is separate from the pending HesabPay checkout.
            </label>
          )}
          {planChanged && !uncertain && (
            <p role="alert">This plan changed. Go back and review the current price.</p>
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
            <Button type="button" disabled={!canConfirm} onClick={() => canConfirm && confirm()}>
              {busy ? "Recording…" : uncertain ? "Retry same receipt" : "Record payment"}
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
                      onChange={() => update({ planID: plan.id })}
                    />
                    <span className="flex min-w-0 flex-1 flex-col flex-wrap justify-between gap-x-2 sm:flex-row">
                      <span className="font-medium">{planName(plan)}</span>
                      <span className="text-brand-sub tabular-nums">{price(plan)}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
            <fieldset className="min-w-0" disabled={busy}>
              <legend className="mb-1.5 font-medium">Payment method</legend>
              <div className="grid gap-2 min-[540px]:grid-cols-3">
                {MANUAL_PAYMENT_METHODS.map((method) => (
                  <label key={method} className={CHOICE}>
                    <input
                      type="radio"
                      className="size-4 shrink-0 accent-black"
                      name={`${id}-method`}
                      value={method}
                      checked={draft.method === method}
                      required
                      onChange={() =>
                        update({ method, reference: draft.method ? "" : draft.reference })
                      }
                    />
                    {METHODS[method]}
                  </label>
                ))}
              </div>
            </fieldset>
            <div>
              <label className="mb-1.5 block font-medium" htmlFor={`${id}-reference`}>
                Receipt reference{" "}
                {draft.method === "cash" && (
                  <span className="font-normal text-brand-sub">(optional)</span>
                )}
              </label>
              <Input
                id={`${id}-reference`}
                value={draft.reference}
                maxLength={64}
                required={draft.method !== "cash"}
                autoComplete="off"
                spellCheck={false}
                disabled={busy}
                aria-invalid={!!error}
                aria-describedby={`${id}-hint`}
                onChange={(event) => update({ reference: event.target.value })}
              />
              <p id={`${id}-hint`} className="mt-1.5 text-[13px] text-brand-sub">
                {error ? (
                  <span role="alert" className="font-medium text-brand-ink">
                    {error}
                  </span>
                ) : draft.method === "cash" ? (
                  "Leave blank to generate a unique cash reference."
                ) : (
                  "Enter the unique number or code from the receipt."
                )}
              </p>
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => setDraft(null)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={blocked || !plans.length}>
                Review payment
              </Button>
            </div>
          </form>
        )
      )}
    </section>
  );
}
