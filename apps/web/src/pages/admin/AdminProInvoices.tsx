import {
  useInfiniteQuery,
  useIsMutating,
  useMutation,
  useQueryClient,
  type UseInfiniteQueryResult,
} from "@tanstack/react-query";
import { Ban, CheckCircle2, CircleDashed, FileText, Plus, ReceiptText } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import type { Lang } from "../../lib/language";
import { useAdminToken } from "./api";
import { fmtDateTime, reportingDay } from "./dates";
import {
  activationChanged,
  initialActivation,
  paymentForPlan,
  PaymentFields,
  PendingCheckoutCheck,
  REFERENCE_ERROR,
  type PaymentDraft,
} from "./AdminPaymentFields";
import { AdminProDocument } from "./AdminProDocument";
import { CancelledPayments, CancelPayment, UnfinishedCheckouts } from "./AdminCancelPayment";
import {
  billingAmount,
  billingDateLabel,
  billingMethod,
  billingPlan,
  SLIP_TONES,
} from "./gold-slip";
import { activationEnd, defaultActivation } from "./gold-activation";
import { adminProKey, type AdminProStatus } from "./admin-pro";
import {
  BillingWriteError,
  billingDate,
  documentPaidThrough,
  listBillingPayments,
  listInvoices,
  matchesInvoice,
  paymentSource,
  runBillingOperation,
  type AdminInvoice,
  type BillingDocument,
  type BillingOperation,
  type BillingPayment,
} from "./admin-pro-invoices";

type Editor =
  | { kind: "issue"; planID: string; dueOn: string }
  | { kind: "pay"; invoice: AdminInvoice; draft: PaymentDraft; verified: boolean }
  | { kind: "apply"; invoice: AdminInvoice; paymentKey: string }
  | { kind: "void"; invoice: AdminInvoice; reason: string };

const NEW_INVOICE: Editor = { kind: "issue", planID: "", dueOn: "" };
const STATE_LABELS = { all: "All", unpaid: "Unpaid", paid: "Paid", void: "Voided" } as const;
const STATE_ICONS = { unpaid: CircleDashed, paid: CheckCircle2, void: Ban };
const SUBMIT = {
  issue: "Issue invoice",
  pay: "Mark as paid",
  apply: "Link payment",
  void: "Void invoice",
};
const LABEL = "block text-sm font-medium text-neutral-900";
const ROW = "flex flex-wrap items-center justify-between gap-x-4 gap-y-3 py-4";
const META = "text-[13px] leading-5 text-neutral-600";
const CHOICE =
  "flex min-w-0 cursor-pointer items-center gap-2.5 rounded-lg border border-neutral-200 px-3 py-2.5 has-[:checked]:border-neutral-900 has-[:checked]:bg-neutral-50 has-[:disabled]:cursor-default";
const TITLE = "text-base font-semibold tracking-tight text-neutral-900 outline-none";

function paymentKey(payment: BillingPayment) {
  return `${paymentSource(payment)}:${payment.payment_id}`;
}

function PaymentInfo({ payment }: { payment: BillingPayment }) {
  return (
    <div className="min-w-0 flex-1 basis-48 space-y-0.5">
      <p className="font-medium">
        {billingAmount(payment.amount_minor)} · {billingMethod[payment.method]}
      </p>
      <p className={META}>
        {billingPlan(payment.plan_id)} · {fmtDateTime(payment.recorded_at)}
      </p>
      {(!payment.linked_invoice_number || payment.reference !== payment.linked_invoice_number) && (
        <p className={META}>
          {payment.reference ? "Ref" : "Payment ID"}{" "}
          <bdi className="font-mono text-xs text-neutral-800">
            {payment.reference || payment.payment_id}
          </bdi>
        </p>
      )}
      {payment.linked_invoice_number && (
        <p className={META}>Linked to {payment.linked_invoice_number}</p>
      )}
    </div>
  );
}

function InvoiceInfo({ invoice }: { invoice: AdminInvoice }) {
  const Status = STATE_ICONS[invoice.status];
  const overdue =
    invoice.status === "unpaid" && invoice.due_on && invoice.due_on < reportingDay(Date.now());
  return (
    <div className="min-w-0 flex-1 basis-60 space-y-0.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <p className="font-medium">
          {billingAmount(invoice.amount_minor)} · {billingPlan(invoice.plan_id)}
        </p>
        <span
          className="inline-flex items-center gap-1 text-xs font-medium"
          style={{ color: SLIP_TONES[invoice.status].text }}
        >
          <Status aria-hidden size={14} color={SLIP_TONES[invoice.status].mark} />
          {STATE_LABELS[invoice.status]}
        </span>
      </div>
      <p className={META}>
        Issued {billingDateLabel(invoice.issued_at)}
        {invoice.status === "unpaid" &&
          invoice.due_on &&
          ` · Due ${billingDateLabel(invoice.due_on)}`}
        {overdue && <span className="font-medium text-neutral-900"> (overdue)</span>}
        {invoice.paid_at && ` · Paid ${billingDateLabel(invoice.paid_at)}`}
        {invoice.voided_at && ` · Voided ${billingDateLabel(invoice.voided_at)}`}
      </p>
      <p className="font-mono text-xs leading-5 text-neutral-600">{invoice.invoice_number}</p>
      {invoice.void_reason && (
        <p className={META}>
          Reason · <bdi>{invoice.void_reason}</bdi>
        </p>
      )}
    </div>
  );
}

// The API pages by offset. A new record between requests can shift a row onto the next page.
function uniqueRows<T>(pages: { items: T[] }[] | undefined, key: (item: T) => string) {
  const records = new Map<string, T>();
  for (const page of pages ?? []) {
    for (const item of page.items) records.set(key(item), item);
  }
  return [...records.values()];
}

function History({
  query,
  resource,
  empty,
  children,
}: {
  query: Pick<
    UseInfiniteQueryResult,
    | "isPending"
    | "isFetching"
    | "isFetchNextPageError"
    | "error"
    | "refetch"
    | "hasNextPage"
    | "fetchNextPage"
  >;
  resource: "invoices" | "payments";
  empty: string | null;
  children: ReactNode;
}) {
  if (query.isPending)
    return (
      <p role="status" className={META}>
        Loading {resource}…
      </p>
    );
  return (
    <>
      {query.error && (
        <div role="alert" className="flex flex-wrap items-center gap-2">
          <span>{query.error.message}</span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={query.isFetching}
            onClick={() =>
              void (query.isFetchNextPageError ? query.fetchNextPage() : query.refetch())
            }
          >
            Try again
          </Button>
        </div>
      )}
      {empty
        ? !query.error && (
            <p role="status" className="py-3 text-sm text-neutral-600">
              {empty}
            </p>
          )
        : children}
      {query.hasNextPage && !query.error && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={query.isFetching}
          onClick={() => void query.fetchNextPage()}
        >
          Load older {resource}
        </Button>
      )}
    </>
  );
}

export function AdminProInvoices({
  accountID,
  accountName,
  accountPhone,
  language,
  billingStatus,
  view = "invoices",
  disabled = false,
  onBusyChange,
  openEditor = false,
}: {
  accountID: string;
  accountName: string;
  accountPhone?: string;
  language?: Lang;
  billingStatus: AdminProStatus;
  view?: "invoices" | "payments";
  disabled?: boolean;
  onBusyChange?: (busy: boolean) => void;
  openEditor?: boolean;
}) {
  const { plans } = billingStatus;
  const token = useAdminToken();
  const client = useQueryClient();
  const rootKey = [...adminProKey(token, accountID), "documents"];
  const mutationKey = [...rootKey, "write"];
  const [filter, setFilter] = useState<keyof typeof STATE_LABELS>("all");
  const [editor, setEditor] = useState<Editor | null>(
    openEditor && view === "invoices" && !disabled ? NEW_INVOICE : null,
  );
  const [attempt, setAttempt] = useState<BillingOperation | null>(null);
  const [uncertain, setUncertain] = useState(false);
  const [preview, setPreview] = useState<BillingDocument | null>(null);
  const [notice, setNotice] = useState("");
  const [cancelling, setCancelling] = useState<BillingPayment | null>(null);
  const [formError, setFormError] = useState("");
  const titleID = useId();
  const editorHeading = useRef<HTMLHeadingElement>(null);
  const saveAlert = useRef<HTMLDivElement>(null);
  const editorKind = editor?.kind;
  useEffect(() => {
    if (editorKind) editorHeading.current?.focus();
  }, [editorKind]);

  const invoices = useInfiniteQuery({
    queryKey: [...rootKey, "invoices"],
    queryFn: ({ pageParam, signal }) => listInvoices(token, accountID, pageParam, signal),
    initialPageParam: 0,
    getNextPageParam: (page) => page.next,
    enabled: !!token && view === "invoices",
    retry: false,
  });
  const payments = useInfiniteQuery({
    queryKey: [...rootKey, "payments"],
    queryFn: ({ pageParam, signal }) => listBillingPayments(token, accountID, pageParam, signal),
    initialPageParam: 0,
    getNextPageParam: (page) => page.next,
    enabled: !!token && (view === "payments" || editorKind === "apply" || editorKind === "pay"),
    retry: false,
  });
  const busy = useIsMutating({ mutationKey, exact: true }) > 0;
  const save = useMutation({
    mutationKey,
    mutationFn: (operation: BillingOperation) => runBillingOperation(token, accountID, operation),
    retry: false,
    onSuccess: (result, operation) => {
      setUncertain(false);
      setAttempt(null);
      setEditor(null);
      if (operation.kind !== "void") setPreview(result);
      if (result.kind === "invoice") {
        setFilter("all");
        const label = result.invoice.invoice_number;
        setNotice(
          operation.kind === "pay"
            ? `${label} marked as paid.`
            : operation.kind === "apply"
              ? `Payment linked to ${label}.`
              : operation.kind === "void"
                ? `${label} was voided.`
                : `${label} was issued.`,
        );
      }
    },
    onError: (error) => {
      // A rejected retry (e.g. rate limiting) tells us nothing about a prior lost response.
      if (error instanceof BillingWriteError) {
        if (error.kind === "unconfirmed") setUncertain(true);
        if (error.kind === "conflict") setUncertain(false);
      }
    },
    onSettled: async (_, __, operation) => {
      if (operation.kind === "receipt") return;
      await Promise.all([
        client.invalidateQueries({
          queryKey: operation.kind === "pay" ? adminProKey(token, accountID) : rootKey,
        }),
        operation.kind === "pay" &&
          client.invalidateQueries({ queryKey: ["admin", "revenue", token] }),
        client.invalidateQueries({ queryKey: ["admin", "billing-index"] }),
      ]);
    },
  });
  const locked = busy || uncertain;
  const blocked =
    disabled || locked || billingStatus.account_id.toLowerCase() !== accountID.toLowerCase();
  const editing = !!editor || locked;
  useEffect(() => {
    onBusyChange?.(editing);
  }, [editing, onBusyChange]);
  useEffect(() => {
    if (save.error) saveAlert.current?.focus();
  }, [save.error]);

  const allInvoices = uniqueRows(invoices.data?.pages, (invoice) => invoice.invoice_id);
  // A refresh can settle or void an invoice while its preview is open.
  const latest =
    preview?.kind === "invoice" && preview.invoice.status === "unpaid"
      ? allInvoices.find(
          (item) => item.invoice_id === preview.invoice.invoice_id && item.status !== "unpaid",
        )
      : undefined;
  const previewDocument = useMemo<BillingDocument | null>(
    () => (latest ? { kind: "invoice", invoice: latest } : preview),
    [latest, preview],
  );
  const unpaid =
    previewDocument?.kind === "invoice" && previewDocument.invoice.status === "unpaid"
      ? previewDocument.invoice
      : null;
  function invoicePlan(invoice: AdminInvoice) {
    return plans.find(
      (plan) =>
        plan.id === invoice.plan_id &&
        plan.amount_minor === invoice.amount_minor &&
        plan.currency === invoice.currency,
    );
  }
  const billedPlan = unpaid && invoicePlan(unpaid);
  const activation = billedPlan ? defaultActivation(billingStatus, billedPlan) : null;
  const visible = allInvoices.filter((invoice) => filter === "all" || invoice.status === filter);
  const confirmed = uniqueRows(payments.data?.pages, paymentKey);
  const available =
    editor?.kind === "apply" || editor?.kind === "pay"
      ? confirmed.filter((item) => matchesInvoice(editor.invoice, item))
      : [];
  const selectedPayment =
    editor?.kind === "apply"
      ? available.find((item) => paymentKey(item) === editor.paymentKey)
      : undefined;
  const selectedPlan =
    editor?.kind === "issue" ? plans.find((plan) => plan.id === editor.planID) : undefined;
  const sale = selectedPlan ? defaultActivation(billingStatus, selectedPlan) : null;
  const outstanding =
    selectedPlan &&
    allInvoices.some(
      (invoice) => invoice.plan_id === selectedPlan.id && invoice.status === "unpaid",
    );
  const paymentPlan = editor?.kind === "pay" ? invoicePlan(editor.invoice) : undefined;
  const paymentBlocked =
    editor?.kind === "pay" &&
    (!paymentPlan ||
      !editor.draft.method ||
      (billingStatus.pending_checkout && !editor.verified) ||
      activationChanged(billingStatus, paymentPlan, editor.draft.activation));
  const stale =
    editor &&
    editor.kind !== "issue" &&
    !allInvoices.some(
      (invoice) => invoice.invoice_id === editor.invoice.invoice_id && invoice.status === "unpaid",
    );

  function start(next: Editor | null) {
    save.reset();
    setAttempt(null);
    setEditor(next);
    setNotice("");
    setFormError("");
    if (!next) editorHeading.current?.focus();
  }

  function startPayment(invoice: AdminInvoice) {
    if (blocked || invoices.isError || invoice.status !== "unpaid") return;
    setPreview(null);
    start({
      kind: "pay",
      invoice,
      verified: false,
      draft: {
        method: "",
        reference: "",
        activation: initialActivation(billingStatus, invoicePlan(invoice)),
      },
    });
  }

  function run(operation: BillingOperation) {
    if (disabled || client.isMutating({ mutationKey, exact: true })) return;
    setAttempt(operation);
    setNotice("");
    save.mutate(operation);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editor || blocked || stale || !invoices.data || invoices.isError) return;
    setFormError("");
    switch (editor.kind) {
      case "issue": {
        if (!selectedPlan) return;
        if (
          editor.dueOn &&
          (!billingDate(editor.dueOn) || editor.dueOn < reportingDay(Date.now()))
        ) {
          setFormError("Choose today or a later date in Kabul.");
          return;
        }
        run({
          kind: "issue",
          requestID: crypto.randomUUID(),
          plan: selectedPlan,
          dueOn: editor.dueOn,
        });
        break;
      }
      case "pay": {
        if (paymentBlocked || !paymentPlan) return;
        if (activationChanged(billingStatus, paymentPlan, editor.draft.activation)) {
          setEditor({ ...editor });
          return;
        }
        const payment = paymentForPlan(paymentPlan, editor.draft);
        if (!payment) {
          setFormError(REFERENCE_ERROR);
          return;
        }
        run({ kind: "pay", invoice: editor.invoice, payment });
        break;
      }
      case "apply": {
        if (!selectedPayment || payments.isError) return;
        run({ kind: "apply", invoice: editor.invoice, payment: selectedPayment });
        break;
      }
      case "void": {
        const reason = editor.reason.trim();
        if (!reason) {
          setFormError("Enter a reason for voiding this invoice.");
          return;
        }
        run({ kind: "void", invoice: editor.invoice, reason });
        break;
      }
    }
  }

  const saveError =
    uncertain && busy ? (
      <p role="status">Retrying…</p>
    ) : (
      save.error && (
        <div
          ref={saveAlert}
          tabIndex={-1}
          role="alert"
          className="space-y-2 text-sm text-neutral-900"
        >
          <p>{save.error.message}</p>
          {uncertain && save.error instanceof BillingWriteError && !save.error.unconfirmed && (
            <p>The original result is still unconfirmed. Retry with the same details.</p>
          )}
          {uncertain && attempt && (
            <Button type="button" disabled={busy || disabled} onClick={() => run(attempt)}>
              Retry same action
            </Button>
          )}
        </div>
      )
    );

  return (
    <section
      className="min-w-0 space-y-4 text-sm text-neutral-900 [overflow-wrap:anywhere]"
      aria-labelledby={titleID}
    >
      {view === "payments" ? (
        <>
          <h3 id={titleID} className={TITLE}>
            Payment history
          </h3>
          {saveError}
          {notice && (
            <p role="status" className={META}>
              {notice}
            </p>
          )}
          {!!billingStatus.checkouts?.length && (
            <UnfinishedCheckouts
              accountID={accountID}
              checkouts={billingStatus.checkouts}
              disabled={blocked}
            />
          )}
          <History
            query={payments}
            resource="payments"
            empty={confirmed.length ? null : "No confirmed payments yet."}
          >
            <ul className="divide-y divide-neutral-200 border-y border-neutral-200">
              {confirmed.map((payment) => (
                <li key={paymentKey(payment)} className={ROW}>
                  <PaymentInfo payment={payment} />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={blocked || payments.isError}
                    aria-label={`View & share receipt for ${payment.reference || payment.payment_id}`}
                    onClick={() => run({ kind: "receipt", payment })}
                  >
                    <ReceiptText aria-hidden />
                    {busy &&
                    attempt?.kind === "receipt" &&
                    paymentKey(attempt.payment) === paymentKey(payment)
                      ? "Opening…"
                      : "View & share receipt"}
                  </Button>
                  {billingStatus.cancelled_payments !== undefined && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="px-2 text-neutral-600"
                      disabled={blocked || payments.isError}
                      aria-label={`Cancel payment ${payment.reference || payment.payment_id}`}
                      onClick={() => setCancelling(payment)}
                    >
                      Cancel
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </History>
          {!!billingStatus.cancelled_payments && (
            <CancelledPayments
              accountID={accountID}
              count={billingStatus.cancelled_payments}
              onRestored={() => setNotice("The payment is back.")}
              disabled={blocked}
            />
          )}
          {cancelling && (
            <CancelPayment
              accountID={accountID}
              payment={cancelling}
              onClose={(done) => {
                setCancelling(null);
                if (done) setNotice(done);
              }}
            />
          )}
        </>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 ref={editorHeading} id={titleID} tabIndex={-1} className={TITLE}>
              {editor?.kind === "issue"
                ? "Create invoice"
                : editor
                  ? SUBMIT[editor.kind]
                  : "Invoices"}
            </h3>
            {!editor && (
              <Button
                type="button"
                className="px-3"
                disabled={blocked || !plans.length || !invoices.data || invoices.isError}
                onClick={() => start(NEW_INVOICE)}
              >
                <Plus aria-hidden /> Create invoice
              </Button>
            )}
          </div>
          {notice && (
            <p role="status" className={META}>
              {notice}
            </p>
          )}
          {editor ? (
            <form onSubmit={submit} className="space-y-4" aria-labelledby={titleID}>
              {editor.kind === "issue" ? (
                <>
                  <p>
                    Bill to <bdi className="font-medium">{accountName}</bdi>
                  </p>
                  <fieldset disabled={blocked} className="min-w-0">
                    <legend className={LABEL}>Gold plan</legend>
                    <div className="mt-2 grid gap-2 [grid-template-columns:repeat(auto-fit,minmax(min(100%,13rem),1fr))]">
                      {plans.map((plan) => (
                        <label key={plan.id} className={CHOICE}>
                          <input
                            type="radio"
                            name="invoice-plan"
                            value={plan.id}
                            className="size-4 shrink-0 accent-neutral-900"
                            required
                            checked={editor.planID === plan.id}
                            onChange={() => setEditor({ ...editor, planID: plan.id })}
                          />
                          <span className="flex flex-1 flex-wrap items-baseline justify-between gap-x-2">
                            <span>{billingPlan(plan.id)}</span>
                            <strong className="font-semibold tabular-nums">
                              {billingAmount(plan.amount_minor)}
                            </strong>
                          </span>
                        </label>
                      ))}
                    </div>
                    {!plans.length && (
                      <p role="alert" className={META}>
                        No plans available for this account.
                      </p>
                    )}
                  </fieldset>
                  <label className={LABEL}>
                    Due date <span className="font-normal text-neutral-600">(optional)</span>
                    <Input
                      className="mt-1.5 min-w-0 max-w-60"
                      type="date"
                      disabled={blocked}
                      min={reportingDay(Date.now())}
                      max="9999-12-31"
                      value={editor.dueOn}
                      onChange={(event) => {
                        setEditor({ ...editor, dueOn: event.target.value });
                        setFormError("");
                      }}
                    />
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {[1, 2, 3, 7].map((days) => (
                      <Button
                        key={days}
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={blocked}
                        onClick={() => {
                          setEditor({
                            ...editor,
                            dueOn: reportingDay(Date.now() + days * 86400000),
                          });
                          setFormError("");
                        }}
                      >
                        {days === 1 ? "Tomorrow" : `In ${days} days`}
                      </Button>
                    ))}
                  </div>
                  <p className={META}>
                    This creates an unpaid invoice
                    {selectedPlan ? ` for ${billingAmount(selectedPlan.amount_minor)}` : ""}.{" "}
                    {sale && selectedPlan
                      ? `Gold is active. The invoice covers ${billingDateLabel(sale.granted_at)} to ${billingDateLabel(activationEnd(sale.granted_at, selectedPlan.duration_months))}. Choose “Mark as paid” when the transfer arrives.`
                      : "Gold access stays the same."}
                  </p>
                  {invoices.isPending && (
                    <p role="status" className={META}>
                      Checking invoices…
                    </p>
                  )}
                  {outstanding && (
                    <p role="status" className="font-medium">
                      This account already has an unpaid invoice for this plan.
                    </p>
                  )}
                </>
              ) : editor.kind === "pay" && locked && attempt?.kind === "pay" ? (
                <div className="space-y-1 rounded-lg border border-neutral-200 p-4">
                  <p className="font-medium">
                    {billingAmount(editor.invoice.amount_minor)} ·{" "}
                    {billingMethod[attempt.payment.method]}
                  </p>
                  {attempt.payment.reference && (
                    <p className={META}>
                      Transaction ID <bdi className="font-mono">{attempt.payment.reference}</bdi>
                    </p>
                  )}
                  <p className={META}>{editor.invoice.invoice_number}</p>
                </div>
              ) : (
                <>
                  <InvoiceInfo invoice={editor.invoice} />
                  {editor.kind === "pay" ? (
                    <>
                      {(available.length > 0 ||
                        payments.hasNextPage ||
                        payments.isError ||
                        !paymentPlan) && (
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-neutral-200 bg-neutral-50 px-3 py-2">
                          <p className={META}>
                            {available.length
                              ? "A recorded payment matches this plan and amount."
                              : "Already recorded this payment?"}
                          </p>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={blocked}
                            onClick={() =>
                              start({ kind: "apply", invoice: editor.invoice, paymentKey: "" })
                            }
                          >
                            Link payment
                          </Button>
                        </div>
                      )}
                      {paymentPlan ? (
                        <>
                          <PaymentFields
                            draft={editor.draft}
                            plan={paymentPlan}
                            status={billingStatus}
                            busy={blocked}
                            error={formError}
                            update={(patch) => {
                              if (save.error) save.reset();
                              setEditor({
                                ...editor,
                                verified: false,
                                draft: { ...editor.draft, ...patch },
                              });
                              setFormError("");
                            }}
                          />
                          {billingStatus.pending_checkout && (
                            <PendingCheckoutCheck
                              busy={blocked}
                              verified={editor.verified}
                              setVerified={(verified) => setEditor({ ...editor, verified })}
                            />
                          )}
                          <p className={META}>
                            Confirm you received {billingAmount(editor.invoice.amount_minor)}.{" "}
                            {!editor.draft.reference.trim() &&
                              "Kaata will use the invoice number as the payment reference."}
                          </p>
                        </>
                      ) : (
                        <p role="alert">
                          This invoice no longer matches a current Gold plan and price. Link an
                          existing payment or issue a new invoice.
                        </p>
                      )}
                    </>
                  ) : editor.kind === "apply" ? (
                    <>
                      <fieldset disabled={blocked} className="min-w-0 space-y-2">
                        <legend className={LABEL}>Matching payments</legend>
                        <History
                          query={payments}
                          resource="payments"
                          empty={
                            available.length
                              ? null
                              : payments.hasNextPage
                                ? "No match in the payments loaded so far."
                                : "No unused payments match this plan and amount."
                          }
                        >
                          <div className="max-h-64 space-y-2 overflow-y-auto">
                            {available.map((payment) => (
                              <label key={paymentKey(payment)} className={CHOICE}>
                                <input
                                  type="radio"
                                  name="invoice-payment"
                                  disabled={payments.isError}
                                  value={paymentKey(payment)}
                                  className="size-4 shrink-0 accent-neutral-900"
                                  required
                                  checked={editor.paymentKey === paymentKey(payment)}
                                  onChange={() =>
                                    setEditor({ ...editor, paymentKey: paymentKey(payment) })
                                  }
                                />
                                <PaymentInfo payment={payment} />
                              </label>
                            ))}
                          </div>
                        </History>
                      </fieldset>
                      <p className={META}>
                        Linking a recorded payment marks this invoice paid. It won’t charge the
                        customer or extend Gold again.
                      </p>
                    </>
                  ) : (
                    <>
                      <label className={LABEL}>
                        Reason for voiding
                        <Input
                          className="mt-1.5"
                          required
                          maxLength={240}
                          disabled={blocked}
                          value={editor.reason}
                          onChange={(event) => {
                            setEditor({ ...editor, reason: event.target.value });
                            setFormError("");
                          }}
                        />
                      </label>
                      <p className={META}>
                        Voiding is permanent. The invoice will stay in the history with a zero
                        balance.
                      </p>
                    </>
                  )}
                </>
              )}
              {invoices.error && (
                <div role="alert">
                  {invoices.error.message}{" "}
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => void invoices.refetch()}
                  >
                    Try again
                  </Button>
                </div>
              )}
              {stale && !uncertain && !invoices.error && (
                <p role="alert">
                  This invoice is no longer unpaid. Cancel to see the latest details.
                </p>
              )}
              {editor.kind !== "pay" && formError && <p role="alert">{formError}</p>}
              {saveError}
              {!uncertain && (
                <div className="flex flex-wrap justify-end gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={locked}
                    onClick={() => start(null)}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    disabled={
                      blocked ||
                      !!stale ||
                      !invoices.data ||
                      invoices.isError ||
                      paymentBlocked ||
                      (editor.kind === "issue" && !selectedPlan) ||
                      (editor.kind === "apply" && (!selectedPayment || payments.isError)) ||
                      (editor.kind === "void" && !editor.reason.trim())
                    }
                  >
                    {busy ? "Saving…" : SUBMIT[editor.kind]}
                  </Button>
                </div>
              )}
            </form>
          ) : (
            <>
              {saveError}
              {!!allInvoices.length && (
                <div
                  role="group"
                  aria-label="Filter invoices by status"
                  className="flex flex-wrap gap-1"
                >
                  {(Object.keys(STATE_LABELS) as (keyof typeof STATE_LABELS)[]).map((status) => (
                    <Button
                      key={status}
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="px-2.5 text-[13px] text-neutral-600 aria-pressed:bg-neutral-100 aria-pressed:text-neutral-900"
                      aria-pressed={filter === status}
                      onClick={() => setFilter(status)}
                    >
                      {STATE_LABELS[status]}
                    </Button>
                  ))}
                </div>
              )}
              <History
                query={invoices}
                resource="invoices"
                empty={
                  visible.length
                    ? null
                    : !allInvoices.length
                      ? "No invoices yet."
                      : invoices.hasNextPage
                        ? "No match in the invoices loaded so far."
                        : `No ${filter} invoices.`
                }
              >
                <ul className="divide-y divide-neutral-200 border-y border-neutral-200">
                  {visible.map((invoice) => (
                    <li key={invoice.invoice_id} className={ROW}>
                      <InvoiceInfo invoice={invoice} />
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="px-2.5"
                          aria-label={`View & share invoice ${invoice.invoice_number}`}
                          disabled={blocked || invoices.isError}
                          onClick={() => setPreview({ kind: "invoice", invoice })}
                        >
                          <FileText aria-hidden /> View &amp; share
                        </Button>
                        {invoice.status === "unpaid" && (
                          <>
                            <Button
                              type="button"
                              size="sm"
                              className="px-2.5"
                              disabled={blocked || invoices.isError}
                              onClick={() => startPayment(invoice)}
                            >
                              Mark as paid
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              className="px-2 text-neutral-600"
                              disabled={blocked || invoices.isError}
                              onClick={() => start({ kind: "void", invoice, reason: "" })}
                            >
                              Void
                            </Button>
                          </>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              </History>
            </>
          )}
        </>
      )}
      {previewDocument && !disabled && (
        <AdminProDocument
          key={accountPhone}
          data={previewDocument}
          accountPhone={accountPhone}
          language={language}
          paidExpiresAt={documentPaidThrough(previewDocument, billingStatus)}
          currentAccessUntil={
            unpaid && billingStatus.status === "active"
              ? billingStatus.subscription_expires_at
              : null
          }
          activatedAt={activation?.granted_at}
          recipient={unpaid ? billingStatus.gold_transfer_recipient : undefined}
          onMarkPaid={
            unpaid && !blocked && !invoices.isError ? () => startPayment(unpaid) : undefined
          }
          onClose={() => setPreview(null)}
        />
      )}
    </section>
  );
}
