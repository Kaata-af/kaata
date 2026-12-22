import { useId } from "react";
import { Input } from "../../components/ui/input";
import type { WebProPlan } from "../../lib/web-pro";
import {
  MANUAL_PAYMENT_METHODS,
  manualProReference,
  type AdminProStatus,
  type ManualPaymentMethod,
  type ManualProPayment,
} from "./admin-pro";
import type { AdminProGrant } from "./admin-pro-grants";
import { fmtDateTimeParts, reportingDay } from "./dates";
import { activationEnd, defaultActivation, eligibleActivation } from "./gold-activation";
import { billingMethod } from "./gold-slip";

const CHOICE =
  "flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-lg border border-brand-border bg-white px-3 py-2.5 hover:border-neutral-400 has-[:checked]:border-black has-[:checked]:bg-neutral-50 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-black has-[:focus-visible]:ring-offset-2";

export type PaymentDraft = {
  method: ManualPaymentMethod | "";
  reference: string;
  activation?: { grant: AdminProGrant; active: boolean };
};

export function initialActivation(status: AdminProStatus, plan?: WebProPlan) {
  const grant = plan && defaultActivation(status, plan);
  return grant ? { grant, active: true } : undefined;
}

// A refresh must not silently switch a sale to a different grant or start date.
export function activationChanged(
  status: AdminProStatus,
  plan: WebProPlan | undefined,
  activation: PaymentDraft["activation"],
  now = Date.now(),
) {
  if (!activation) return false;
  const latest = plan && eligibleActivation(status, plan, now);
  return (
    latest?.id !== activation.grant.id ||
    latest.granted_at !== activation.grant.granted_at ||
    latest.revoked_at !== activation.grant.revoked_at ||
    (activation.active && Date.parse(latest.expires_at) <= now)
  );
}

export function paymentReference(method: ManualPaymentMethod, input: string) {
  if (method === "cash" && !input.trim()) {
    const id = crypto.randomUUID().replaceAll("-", "").slice(0, 16).toUpperCase();
    return `CASH-${reportingDay(Date.now())}-${id}`;
  }
  return manualProReference(input);
}

export const REFERENCE_ERROR =
  "Use 3 to 64 letters, numbers, periods, underscores, slashes or hyphens.";

export function paymentForPlan(plan: WebProPlan, draft: PaymentDraft): ManualProPayment | null {
  if (!draft.method) return null;
  const reference = paymentReference(draft.method, draft.reference);
  if (!reference) return null;
  return {
    method: draft.method,
    reference,
    plan_id: plan.id,
    activation_grant_id: draft.activation?.grant.id,
  };
}

export function PendingCheckoutCheck({
  verified,
  setVerified,
  busy,
}: {
  verified: boolean;
  setVerified: (value: boolean) => void;
  busy: boolean;
}) {
  return (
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
  );
}

export function PaymentFields({
  draft,
  status,
  plan,
  busy,
  error,
  update,
}: {
  draft: PaymentDraft;
  status: AdminProStatus;
  plan?: WebProPlan;
  busy: boolean;
  error: string;
  update: (patch: Partial<PaymentDraft>) => void;
}) {
  const id = useId();
  const candidate = plan && eligibleActivation(status, plan);
  const activation = draft.activation;
  const stale = activationChanged(status, plan, activation);
  return (
    <>
      {(candidate || stale) && (
        <fieldset className="min-w-0" disabled={busy}>
          <legend className="mb-1.5 font-medium">Paid period</legend>
          {stale && (
            <p role="alert" className="mb-2">
              Gold access changed. Choose the paid period again.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {candidate && plan && (
              <label className={`${CHOICE} basis-56`}>
                <input
                  type="radio"
                  className="size-4 shrink-0 accent-black"
                  name={`${id}-period`}
                  checked={!!activation && !stale}
                  onChange={() =>
                    update({
                      activation: {
                        grant: candidate,
                        active:
                          !candidate.revoked_at && Date.parse(candidate.expires_at) > Date.now(),
                      },
                    })
                  }
                />
                <span>
                  <span className="font-medium">
                    From activation
                    {candidate.revoked_at
                      ? " (revoked)"
                      : Date.parse(candidate.expires_at) <= Date.now()
                        ? " (expired)"
                        : ""}
                  </span>
                  <span className="block text-[13px] text-brand-sub">
                    {fmtDateTimeParts(candidate.granted_at).date} –{" "}
                    {
                      fmtDateTimeParts(activationEnd(candidate.granted_at, plan.duration_months))
                        .date
                    }
                  </span>
                </span>
              </label>
            )}
            <label className={`${CHOICE} basis-56`}>
              <input
                type="radio"
                className="size-4 shrink-0 accent-black"
                name={`${id}-period`}
                checked={!activation}
                onChange={() => update({ activation: undefined })}
              />
              <span>
                <span className="font-medium">
                  {candidate ? "From payment" : "Standard payment"}
                </span>
                <span className="block text-[13px] text-brand-sub">Keep the grant separate</span>
              </span>
            </label>
          </div>
        </fieldset>
      )}
      <fieldset className="min-w-0" disabled={busy}>
        <legend className="mb-1.5 font-medium">Payment method</legend>
        <div className="flex flex-wrap gap-2">
          {MANUAL_PAYMENT_METHODS.map((method) => (
            <label key={method} className={`${CHOICE} basis-auto`}>
              <input
                type="radio"
                className="size-4 shrink-0 accent-black"
                name={`${id}-method`}
                value={method}
                checked={draft.method === method}
                required
                onChange={() => update({ method, reference: draft.method ? "" : draft.reference })}
              />
              {billingMethod[method]}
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
    </>
  );
}
