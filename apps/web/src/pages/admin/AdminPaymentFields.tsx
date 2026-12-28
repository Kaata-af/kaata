import { Plus } from "lucide-react";
import { useId, useState } from "react";
import { Input } from "../../components/ui/input";
import type { WebProPlan } from "../../lib/web-pro";
import {
  MANUAL_PAYMENT_METHODS,
  manualProReference,
  type AdminProStatus,
  type ManualPaymentMethod,
  type ManualPaymentDetails,
} from "./admin-pro";
import type { AdminProGrant } from "./admin-pro-grants";
import { fmtDateTimeParts } from "./dates";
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

export const REFERENCE_ERROR =
  "Use the transaction ID from the payment provider or leave this blank. IDs can contain 3 to 64 letters, numbers, periods, underscores, slashes or hyphens.";

export function paymentForPlan(plan: WebProPlan, draft: PaymentDraft): ManualPaymentDetails | null {
  if (!draft.method) return null;
  const reference = draft.reference.trim();
  if (reference && (!manualProReference(reference) || /^KPRO-[IPR]-[0-9A-F]{20}$/i.test(reference)))
    return null;
  return {
    method: draft.method,
    reference: reference || undefined,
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
  const [addingID, setAddingID] = useState(!!draft.reference);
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
          {MANUAL_PAYMENT_METHODS.filter(
            (method) => method !== "me2u" || status.me2u_available,
          ).map((method) => (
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
        {draft.method === "me2u" && (
          <p role="status" className="mt-1.5 text-[13px] text-brand-sub">
            Revenue counts the plan price, without the extra for the transfer.
          </p>
        )}
      </fieldset>
      {addingID || draft.reference ? (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label className="font-medium" htmlFor={`${id}-reference`}>
              Transaction ID <span className="font-normal text-brand-sub">(optional)</span>
            </label>
            <button
              type="button"
              className="text-[13px] text-brand-sub hover:underline"
              disabled={busy}
              onClick={() => {
                update({ reference: "" });
                setAddingID(false);
              }}
            >
              Remove
            </button>
          </div>
          <Input
            id={`${id}-reference`}
            value={draft.reference}
            autoFocus
            maxLength={64}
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
            ) : (
              "The provider’s transaction ID helps identify the same transfer across invoices."
            )}
          </p>
        </div>
      ) : (
        <button
          type="button"
          className="inline-flex items-center gap-1.5 text-[13px] font-medium text-brand-sub hover:text-brand-ink"
          disabled={busy}
          onClick={() => setAddingID(true)}
        >
          <Plus aria-hidden size={15} /> Add transaction ID (optional)
        </button>
      )}
    </>
  );
}
