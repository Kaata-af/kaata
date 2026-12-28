import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ChevronRight, UserRound } from "lucide-react";
import { useAdminDraft } from "./admin-navigation";
import { useState } from "react";
import { useAdminToken } from "./api";
import { AdminProGrants } from "./AdminProGrants";
import { AdminProInvoices } from "./AdminProInvoices";
import { AdminRecordPayment } from "./AdminRecordPayment";
import {
  adminProKey,
  getAdminProStatus,
  type AdminProPayment,
  type AdminProStatus,
} from "./admin-pro";
import type { BillingAction, BillingRow } from "./billing-directory";
import { billingMethod } from "./gold-slip";
import { customerURL, useCustomer } from "./customers";
import { fmtDateTimeParts } from "./dates";
import { goldUseText, useGoldUse } from "./gold-use";
import { messageLang } from "./messages";
import { ReportHelp } from "./report-ui";
import { ErrorCard, fmtDateTime, Skeleton } from "./ui";

const sections = { payments: "Payments", invoices: "Invoices", grants: "Complimentary" };
type Section = keyof typeof sections;

export function AdminProPayments({
  accountID,
  accountName,
  accountContact,
  accountPhone,
  shopName,
  firstActiveOn,
  initialAction,
  initialSection = "payments",
  summary,
  directoryError,
}: {
  accountID: string;
  accountName: string;
  accountContact?: string;
  accountPhone?: string;
  shopName?: string;
  firstActiveOn?: string;
  initialAction?: BillingAction;
  initialSection?: Section;
  summary?: BillingRow["summary"];
  directoryError?: () => void;
}) {
  const token = useAdminToken();
  const query = useQuery({
    queryKey: adminProKey(token, accountID),
    queryFn: ({ signal }) => getAdminProStatus(token, accountID, signal),
    enabled: !!token,
    retry: false,
    refetchOnMount: "always",
  });
  // Invoices, receipts and grants start in the language this customer reads.
  const language = messageLang(useCustomer(accountID).data?.person.locale ?? "");
  const [section, setSection] = useState<Section>(
    initialAction === "grant"
      ? "grants"
      : initialAction === "invoice"
        ? "invoices"
        : initialAction === "payment"
          ? "payments"
          : initialSection,
  );
  const [shortcut, setShortcut] = useState(initialAction);
  const [paymentBusy, setPaymentBusy] = useState(false);
  const [grantBusy, setGrantBusy] = useState(false);
  const [documentBusy, setDocumentBusy] = useState(false);
  const editing = paymentBusy || grantBusy || documentBusy;
  useAdminDraft(editing);
  const status = query.data;
  const stale = query.isError || !!directoryError;
  const account = { accountID, accountName, accountContact };
  return (
    <div className="ka-billing kb-account">
      <a className="ka-admin-back" href="/billing">
        <ArrowLeft size={15} />
        Gold &amp; billing
      </a>
      <header className="kb-account-head">
        <div className="min-w-0">
          <h1><bdi>{accountName}</bdi></h1>
          <div className="kb-contacts">
            {shopName && shopName !== accountName && <bdi>{shopName}</bdi>}
            {accountContact && <bdi>{accountContact}</bdi>}
            <span title="Earliest recorded app opening or web workspace use">
              Active since {firstActiveOn ? (
                <time dateTime={firstActiveOn}>{fmtDateTimeParts(firstActiveOn).date}</time>
              ) : "—"}
            </span>
          </div>
          <GoldUseLine accountID={accountID} />
        </div>
        <a className="ka-btn" href={customerURL(accountID)}>
          <UserRound aria-hidden="true" /> Customer profile
        </a>
      </header>
      {directoryError && (
        <ErrorCard
          message="Reload customer details before making changes."
          onRetry={directoryError}
        />
      )}
      {query.isPending && (
        <div role="status" className="space-y-5">
          <span className="sr-only">Loading Gold details…</span>
          <Skeleton className="h-24" />
          <Skeleton className="h-44" />
        </div>
      )}
      {query.isError && (
        <ErrorCard message={query.error.message} onRetry={() => void query.refetch()} />
      )}
      {status && (
        <>
          <Access
            status={status}
            summary={summary}
            editing={editing}
            onInvoices={() => {
              setShortcut(undefined);
              setSection("invoices");
            }}
          />
          {status.pending_checkout && !paymentBusy && (
            <p role="status" className="kb-info">
              A HesabPay payment is still unconfirmed. Check the payment before recording it
              manually.
            </p>
          )}
          <div className="ka-segments kb-switch" role="group" aria-label="Billing sections">
            {(Object.keys(sections) as Section[]).map((key) => (
              <button
                type="button"
                key={key}
                aria-pressed={key === section}
                disabled={editing && key !== section}
                onClick={() => {
                  setShortcut(undefined);
                  setSection(key);
                }}
              >
                {sections[key]}
              </button>
            ))}
          </div>
          <div className="kb-body">
            {section === "grants" ? (
              <AdminProGrants
                {...account}
                accountPhone={accountPhone}
                language={language}
                status={status}
                disabled={stale}
                openEditor={shortcut === "grant" && !status.manual_grant}
                onBusyChange={setGrantBusy}
              />
            ) : (
              <>
                {section === "payments" && (
                  <AdminRecordPayment
                    {...account}
                    status={status}
                    disabled={stale || documentBusy}
                    openEditor={shortcut === "payment"}
                    onBusyChange={setPaymentBusy}
                  />
                )}
                {status.billing_documents_available ? (
                  <AdminProInvoices
                    key={accountID}
                    accountID={accountID}
                    accountName={accountName}
                    accountPhone={accountPhone}
                    language={language}
                    billingStatus={status}
                    view={section}
                    onBusyChange={setDocumentBusy}
                    disabled={stale || paymentBusy}
                    openEditor={shortcut === "invoice"}
                  />
                ) : section === "payments" ? (
                  <RecentPayments payments={status.payments} />
                ) : (
                  <p className="kb-info">Invoices are unavailable on this server.</p>
                )}
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}

// The rest of the page never waits for this line. When the numbers can't be
// loaded it says so, because silence would read as "not at all".
export function GoldUseLine({ accountID }: { accountID: string }) {
  const { data, isError } = useGoldUse();
  return (
    <div className="kb-use">
      <ReportHelp
        title={
          <span>
            Gold use, last 30 days:{" "}
            {data ? goldUseText(data.get(accountID)) : isError ? "couldn’t be loaded" : "loading…"}
          </span>
        }
      >
        A lot means 8 days or more, a little 1 to 7. A day counts when this person used Inventory
        or added a photo, a voice note or a PDF. That is as far as Kaata can count it: it can’t see
        who looks at the combined charts.
      </ReportHelp>
    </div>
  );
}

function Access({
  status,
  summary,
  editing,
  onInvoices,
}: {
  status: AdminProStatus;
  summary?: BillingRow["summary"];
  editing: boolean;
  onInvoices: () => void;
}) {
  const active = status.status === "active";
  const grant = status.manual_grant;
  return (
    <div className="kb-terms">
      <div>
        <h2>{!active ? "Free plan" : grant ? "Active Gold" : "Active Gold · Paid"}</h2>
        {active && status.subscription_expires_at && (
          <p>Access through {fmtDateTime(status.subscription_expires_at)} Kabul time</p>
        )}
      </div>
      {grant && (
        <div>
          <h3>Complimentary through</h3>
          <p>{fmtDateTime(grant.expires_at)}</p>
        </div>
      )}
      {status.paid_expires_at && (grant || !active) && (
        <div>
          <h3>Paid through</h3>
          <p>{fmtDateTime(status.paid_expires_at)}</p>
        </div>
      )}
      {summary && summary.open_invoices > 0 && (
        <button type="button" className="kb-open-invoices" onClick={onInvoices} disabled={editing}>
          <span>
            {summary.open_invoices} unpaid {summary.open_invoices === 1 ? "invoice" : "invoices"}
            <strong>{(summary.outstanding_minor / 100).toLocaleString("en-US")} AFN</strong>
          </span>
          <ChevronRight size={15} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

// Older servers include recent payments in the account status only.
function RecentPayments({ payments }: { payments: AdminProPayment[] }) {
  return (
    <section className="space-y-4 text-sm">
      <h3 className="text-base font-semibold">Recent payments</h3>
      <p>Receipts are unavailable on this server.</p>
      {!payments.length ? (
        <p>No confirmed payments yet.</p>
      ) : (
        <ul className="divide-y">
          {payments.map((payment) => (
            <li
              key={payment.method + payment.payment_id}
              className="flex flex-wrap justify-between gap-2 py-3"
            >
              <div>
                {billingMethod[payment.method]} · {payment.reference || payment.payment_id}
                <p className="text-neutral-600">{fmtDateTime(payment.recorded_at)}</p>
              </div>
              <strong>{(payment.amount_minor / 100).toLocaleString("en-US")} AFN</strong>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
