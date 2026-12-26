import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { AuthError, useAdminToken } from "./api";
import { adminProKey, parseAdminProPayment, type UnfinishedCheckout } from "./admin-pro";
import { paymentSource, type BillingPayment } from "./admin-pro-invoices";
import { adminProRequest } from "./admin-pro-request";
import { fmtDateTime } from "./dates";
import { billingAmount, billingDateLabel, billingMethod, billingPlan } from "./gold-slip";

const KINDS = {
  test: "Test payment",
  refunded: "Refunded",
  duplicate: "Paid twice",
  mistake: "Entered by mistake",
  other: "Other",
} as const;
type Kind = keyof typeof KINDS;
type Outcome = {
  gold_until_before: string | null;
  gold_until_after: string | null;
  moved_payments: number;
  invoice: { invoice_number: string } | null;
};
const META = "text-sm leading-6 text-neutral-600";

async function post<T>(token: string, accountID: string, path: string, body: object): Promise<T> {
  let response: Response;
  try {
    response = await adminProRequest(
      token,
      accountID,
      { method: "POST", body: JSON.stringify(body) },
      path,
    );
  } catch (error) {
    if (error instanceof AuthError) throw error;
    throw new Error("Kaata did not answer. Try again. It will not happen twice.");
  }
  if (response.status === 409)
    throw new Error("This payment changed in the meantime. Close this and look again.");
  if (!response.ok) throw new Error(`Kaata refused this (${response.status}). Nothing changed.`);
  return (await response.json()) as T;
}
const refresh = (client: QueryClient, token: string, accountID: string) =>
  Promise.all([
    client.invalidateQueries({ queryKey: adminProKey(token, accountID) }),
    ...["revenue", "billing-index", "today", "links", "product-usage"].map((kind) =>
      client.invalidateQueries({ queryKey: ["admin", kind] }),
    ),
  ]);
const goldDay = (value: string | null) => (value ? billingDateLabel(value) : "no Gold");

export function CancelPayment({
  accountID,
  payment,
  onClose,
}: {
  accountID: string;
  payment: BillingPayment;
  onClose: (done?: string) => void;
}) {
  const token = useAdminToken();
  const client = useQueryClient();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => dialog.current?.showModal(), []);
  const [kind, setKind] = useState<Kind>("test");
  const [note, setNote] = useState("");
  const [reopen, setReopen] = useState(false);
  // One number for one decision, so that a repeated request changes nothing.
  const [operation, setOperation] = useState(() => crypto.randomUUID());
  const source = paymentSource(payment);
  const body = {
    operation_id: operation,
    payment_id: payment.payment_id,
    payment_source: source,
    kind,
    note: note.trim() || KINDS[kind],
    invoice: payment.linked_invoice_number ? (reopen ? "reopen" : "void") : "",
  };
  const preview = useQuery({
    queryKey: [...adminProKey(token, accountID), "cancel-preview", payment.payment_id],
    queryFn: () => post<Outcome>(token, accountID, "/payments/cancel", { ...body, preview: true }),
    retry: false,
    refetchInterval: false,
  });
  const save = useMutation({
    mutationFn: () =>
      post<Outcome>(token, accountID, "/payments/cancel", { ...body, preview: false }),
    onSuccess: async () => {
      await refresh(client, token, accountID);
      onClose("The payment is cancelled.");
    },
  });
  const change = (work: () => void) => {
    work();
    save.reset();
    setOperation(crypto.randomUUID());
  };
  return (
    <dialog
      ref={dialog}
      className="ka-dialog"
      aria-labelledby="cancel-payment-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!save.isPending) onClose();
      }}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          save.mutate();
        }}
      >
        <header className="ka-dialog-head">
          <h2 id="cancel-payment-title">Cancel this payment</h2>
        </header>
        <div className="ka-dialog-body space-y-4 text-sm">
          <p className="font-medium">
            {billingAmount(payment.amount_minor)} · {billingPlan(payment.plan_id)} ·{" "}
            {billingMethod[payment.method]} · {billingDateLabel(payment.recorded_at)}
          </p>
          <fieldset disabled={save.isPending}>
            <legend className="mb-2 font-medium">Why?</legend>
            <div className="ka-chips">
              {(Object.keys(KINDS) as Kind[])
                .filter((value) => value !== "mistake" || source === "manual")
                .map((value) => (
                  <button
                    key={value}
                    type="button"
                    className="ka-chip"
                    aria-pressed={value === kind}
                    onClick={() =>
                      change(() => {
                        setKind(value);
                        setReopen(value === "duplicate" || value === "mistake");
                      })
                    }
                  >
                    {KINDS[value]}
                  </button>
                ))}
            </div>
          </fieldset>
          <label className="block font-medium">
            Note <span className="font-normal text-neutral-600">(optional)</span>
            <Input
              className="mt-1.5"
              maxLength={240}
              dir="auto"
              disabled={save.isPending}
              value={note}
              onChange={(event) => change(() => setNote(event.target.value))}
            />
          </label>
          {payment.linked_invoice_number && (
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                className="mt-1 accent-neutral-900"
                disabled={save.isPending}
                checked={reopen}
                onChange={(event) => change(() => setReopen(event.target.checked))}
              />
              <span>
                Keep invoice {payment.linked_invoice_number} open as unpaid. Otherwise it is voided.
              </span>
            </label>
          )}
          <div className="ka-notice" data-tone="plain">
            {preview.isPending ? (
              "Checking what changes…"
            ) : preview.isError ? (
              preview.error.message
            ) : (
              <p>
                Gold now: <strong>{goldDay(preview.data.gold_until_before)}</strong>. After:{" "}
                <strong>{goldDay(preview.data.gold_until_after)}</strong>.
                {preview.data.moved_payments > 0 &&
                  " The payments after this one move forward to fill the gap."}{" "}
                It no longer counts as revenue.
              </p>
            )}
          </div>
          <p className={META}>
            Kaata sends no money back. Return it in HesabPay yourself if you owe it. You can put the
            payment back later.
          </p>
          {save.error && <p role="alert">{save.error.message}</p>}
        </div>
        <footer className="ka-dialog-foot">
          <Button
            type="button"
            variant="outline"
            disabled={save.isPending}
            onClick={() => onClose()}
          >
            Keep payment
          </Button>
          <Button type="submit" disabled={save.isPending || !preview.data}>
            {save.isPending ? "Cancelling…" : "Cancel payment"}
          </Button>
        </footer>
      </form>
    </dialog>
  );
}

export function CancelledPayments({
  accountID,
  count,
  disabled,
  onRestored,
}: {
  accountID: string;
  count: number;
  disabled: boolean;
  onRestored: () => void;
}) {
  const token = useAdminToken();
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const list = useQuery({
    queryKey: [...adminProKey(token, accountID), "cancelled"],
    enabled: open,
    queryFn: async ({ signal }) => {
      const response = await adminProRequest(
        token,
        accountID,
        { signal },
        "/payments?offset=0&cancelled=1",
      );
      if (!response.ok) throw new Error("Could not load the cancelled payments.");
      const { payments } = (await response.json()) as { payments: Record<string, unknown>[] };
      return payments.map((payment) => ({
        ...parseAdminProPayment(payment),
        why: KINDS[payment.cancel_kind as Kind] ?? KINDS.other,
        note: typeof payment.cancel_note === "string" ? payment.cancel_note : "",
        at: typeof payment.cancelled_at === "string" ? payment.cancelled_at : "",
      }));
    },
  });
  const [operations] = useState(() => new Map<string, string>());
  const restore = useMutation({
    mutationFn: (payment: BillingPayment) => {
      const operation = operations.get(payment.payment_id) ?? crypto.randomUUID();
      operations.set(payment.payment_id, operation);
      return post(token, accountID, "/payments/restore", {
        operation_id: operation,
        payment_id: payment.payment_id,
        payment_source: paymentSource(payment),
        preview: false,
      });
    },
    onSuccess: (_, payment) => {
      operations.delete(payment.payment_id);
      onRestored();
      return refresh(client, token, accountID);
    },
  });
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="cursor-pointer py-1 font-medium">Cancelled payments ({count})</summary>
      {list.isPending && <p className={META}>Loading…</p>}
      {(list.error || restore.error) && (
        <p role="alert">{(list.error ?? restore.error)?.message}</p>
      )}
      <ul className="divide-y divide-neutral-200">
        {list.data?.map((payment) => (
          <li key={payment.payment_id} className="flex flex-wrap items-center gap-3 py-3">
            <div className="min-w-0 flex-1 basis-48">
              <p className="font-medium">
                {billingAmount(payment.amount_minor)} · {billingMethod[payment.method]}
              </p>
              <p className={META} dir="auto">
                {payment.why}
                {payment.note && payment.note !== payment.why && ` · ${payment.note}`}
                {payment.at && ` · ${fmtDateTime(payment.at)}`}
              </p>
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={disabled || restore.isPending}
              onClick={() => restore.mutate(payment)}
            >
              Put back
            </Button>
          </li>
        ))}
      </ul>
    </details>
  );
}

export function UnfinishedCheckouts({
  accountID,
  checkouts,
  disabled,
}: {
  accountID: string;
  checkouts: UnfinishedCheckout[];
  disabled: boolean;
}) {
  const token = useAdminToken();
  const client = useQueryClient();
  const clear = useMutation({
    mutationFn: () => post(token, accountID, "/checkouts/dismiss", {}),
    onSuccess: () => refresh(client, token, accountID),
  });
  const ended = checkouts.filter((checkout) => !checkout.open).length;
  return (
    <div className="ka-notice" data-tone="plain">
      <div className="min-w-0 flex-1">
        <p className="font-medium">HesabPay checkouts that were not finished</p>
        {checkouts.map((checkout) => (
          <p key={checkout.order_id} className={META}>
            {billingAmount(checkout.amount_minor)} · {billingPlan(checkout.plan_id)} ·{" "}
            {fmtDateTime(checkout.started_at)}
            {checkout.open && " · may still be paid"}
          </p>
        ))}
        {clear.error && <p role="alert">{clear.error.message}</p>}
      </div>
      {ended > 0 && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={disabled || clear.isPending}
          onClick={() => clear.mutate()}
        >
          Clear
        </Button>
      )}
    </div>
  );
}
