import { useQuery } from "@tanstack/react-query";
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  FilePlus2,
  Gift,
  Plus,
  Search,
  X,
} from "lucide-react";
import { AdminNavigation } from "./admin-navigation";
import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { shownAccountNumber } from "../../lib/web-account";
import { useAdminToken, useUsers } from "./api";
import { AdminProPayments } from "./AdminProPayments";
import {
  billingAccount,
  billingRows,
  billingURL,
  filterRows,
  getBillingIndex,
  type BillingAction,
  type BillingFilter,
  type BillingRow,
} from "./billing-directory";
import { fmtDateTimeParts } from "./dates";
import { ErrorCard, Skeleton } from "./ui";
import "./billing.css";

const PAGE_SIZE = 25;
const actions = {
  payment: {
    label: "Record payment",
    help: "Choose the customer who paid. A confirmed payment activates or extends Gold.",
    icon: Plus,
  },
  invoice: {
    label: "Create invoice",
    help: "Choose the customer to bill. An invoice alone does not activate Gold.",
    icon: FilePlus2,
  },
  grant: {
    label: "Grant Gold",
    help: "Choose a customer for complimentary access. No payment will be recorded.",
    icon: Gift,
  },
};
const filters = {
  all: "All customers",
  unpaid: "Customers with unpaid invoices",
  overdue: "Overdue",
  active: "Active Gold",
  complimentary: "Complimentary",
};
const money = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const count = new Intl.NumberFormat("en-US");
export default function Billing() {
  const id = billingAccount(useContext(AdminNavigation)?.hash ?? "");
  const users = useUsers();
  const token = useAdminToken();
  const index = useQuery({
    queryKey: ["admin", "billing-index", token],
    queryFn: ({ signal }) => getBillingIndex(token, signal),
    enabled: !!token,
  });
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<BillingFilter>("all");
  const [page, setPage] = useState(0);
  const [picker, setPicker] = useState<BillingAction | null>(null);
  const [shortcut, setShortcut] = useState<{ account: string; action: BillingAction } | null>(null);
  const summary = index.isError ? null : index.data;
  const selectedFilter = summary ? filter : "all";
  const rows = useMemo(
    () => billingRows(users.data?.users ?? [], summary, Date.now()),
    [users.data, summary, index.dataUpdatedAt],
  );
  const matches = useMemo(
    () => filterRows(rows, search, selectedFilter),
    [rows, search, selectedFilter],
  );
  const current = Math.min(Math.max(0, Math.ceil(matches.length / PAGE_SIZE) - 1), page);
  const start = current * PAGE_SIZE;
  useEffect(() => {
    setPicker(null);
    if (id === null) setShortcut(null);
    window.scrollTo(0, 0);
  }, [id]);

  if (!users.data) {
    return users.isError ? (
      <ErrorCard message="Customers couldn’t be loaded." onRetry={() => void users.refetch()} />
    ) : (
      <div role="status" className="space-y-6">
        <span className="sr-only">Loading customers…</span>
        <Skeleton className="h-10 w-52" />
        <Skeleton className="h-24" />
        <Skeleton className="h-72" />
      </div>
    );
  }
  if (id !== null) {
    const row = rows.find((r) => r.id === id);
    if (!row)
      return (
        <>
          <a href="#billing" className="ka-admin-back">
            <ArrowLeft size={15} />
            Gold &amp; billing
          </a>
          <ErrorCard
            message="This account couldn’t be found. Check the customer list or try again."
            onRetry={() => void users.refetch()}
          />
        </>
      );
    return (
      <AdminProPayments
        key={id}
        accountID={id}
        accountName={row.name}
        accountContact={[row.email, row.phone, row.number && `ID ${shownAccountNumber(row.number)}`]
          .filter(Boolean)
          .join(" · ")}
        accountPhone={row.phone}
        shopName={row.shop}
        initialAction={shortcut?.account === id ? shortcut.action : undefined}
        summary={row.summary}
        initialSection={
          selectedFilter === "overdue" || selectedFilter === "unpaid"
            ? "invoices"
            : selectedFilter === "complimentary"
              ? "grants"
              : "payments"
        }
        directoryError={users.isError ? () => void users.refetch() : undefined}
      />
    );
  }

  function selectFilter(next: BillingFilter) {
    setFilter(next === filter ? "all" : next);
    setPage(0);
  }
  function go(next: number) {
    setPage(next);
    document.getElementById("billing-list")?.focus();
  }
  const ready = !!summary;
  return (
    <div className="ka-billing">
      <div className="kb-heading">
        <h1>Gold &amp; billing</h1>
        <div className="kb-actions">
          {(["payment", "invoice", "grant"] as const).map((action) => {
            const { label, icon: Icon } = actions[action];
            return (
              <Button
                key={action}
                variant={action === "payment" ? "default" : "outline"}
                onClick={() => setPicker(action)}
              >
                <Icon aria-hidden="true" />
                {label}
              </Button>
            );
          })}
        </div>
      </div>
      {users.isError && (
        <ErrorCard
          message="Customer details may be outdated. Reload them before making changes."
          onRetry={() => void users.refetch()}
        />
      )}
      {index.isPending ? (
        <Skeleton className="h-28" />
      ) : ready ? (
        <SummaryFilters rows={rows} filter={filter} onSelect={selectFilter} />
      ) : (
        <p role="status" className="kb-info">
          Billing totals are unavailable. Open a customer to check their current details.
        </p>
      )}
      <div id="billing-list" tabIndex={-1} className="kb-list">
        <div className="kb-toolbar">
          <div className="kb-list-title">
            <h2>{filters[selectedFilter]}</h2>
            <span aria-live="polite">{count.format(matches.length)}</span>
            {selectedFilter !== "all" && (
              <button type="button" onClick={() => selectFilter("all")} aria-label="Clear filter">
                <X size={15} />
              </button>
            )}
          </div>
          <SearchField
            value={search}
            onChange={(value) => {
              setSearch(value);
              setPage(0);
            }}
          />
        </div>
        <div className="kb-table">
          <div className="kb-row kb-columns" aria-hidden="true">
            <span>Customer</span>
            <span>Gold access</span>
            <span>Expires</span>
            <span>Last payment</span>
            <span>Unpaid</span>
          </div>
          {matches.slice(start, start + PAGE_SIZE).map((row) => (
            <CustomerRow key={row.id} row={row} ready={ready} />
          ))}
          {!matches.length && (
            <div className="kb-empty">
              {rows.length ? (
                <>
                  <p>No customers match this view.</p>
                  <Button
                    variant="outline"
                    onClick={() => {
                      setSearch("");
                      selectFilter("all");
                    }}
                  >
                    Show all customers
                  </Button>
                </>
              ) : (
                <p>No customer accounts yet.</p>
              )}
            </div>
          )}
        </div>
        {matches.length > PAGE_SIZE && (
          <nav className="kb-pages" aria-label="Customer pages">
            <span>
              {count.format(start + 1)}–{count.format(Math.min(start + PAGE_SIZE, matches.length))}{" "}
              of {count.format(matches.length)}
            </span>
            <Button
              variant="outline"
              size="icon"
              aria-label="Previous page"
              disabled={!current}
              onClick={() => go(current - 1)}
            >
              <ChevronLeft />
            </Button>
            <Button
              variant="outline"
              size="icon"
              aria-label="Next page"
              disabled={start + PAGE_SIZE >= matches.length}
              onClick={() => go(current + 1)}
            >
              <ChevronRight />
            </Button>
          </nav>
        )}
      </div>
      {picker && (
        <CustomerPicker
          rows={rows}
          action={picker}
          close={() => setPicker(null)}
          choose={(account) => {
            setShortcut({ account, action: picker });
            setPicker(null);
            window.location.hash = billingURL(account);
          }}
        />
      )}
    </div>
  );
}

function SummaryFilters({
  rows,
  filter,
  onSelect,
}: {
  rows: BillingRow[];
  filter: BillingFilter;
  onSelect: (next: BillingFilter) => void;
}) {
  const unpaid = rows.filter((r) => r.unpaid);
  const invoices = unpaid.reduce((total, r) => total + (r.summary?.open_invoices ?? 0), 0);
  const outstanding = unpaid.reduce((total, r) => total + (r.summary?.outstanding_minor ?? 0), 0);
  const metrics = [
    {
      key: "unpaid",
      label: "Outstanding",
      value: money.format(outstanding / 100) + " AFN",
      caption: count.format(invoices) + (invoices === 1 ? " unpaid invoice" : " unpaid invoices"),
    },
    {
      key: "overdue",
      label: "Overdue",
      value: count.format(unpaid.filter((r) => r.overdue).length),
      caption: "Accounts past due",
    },
    {
      key: "active",
      label: "Active Gold",
      value: count.format(rows.filter((r) => r.active).length),
      caption: "Including grants",
    },
    {
      key: "complimentary",
      label: "Complimentary",
      value: count.format(rows.filter((r) => r.grant).length),
      caption: "Active grants",
    },
  ] as const;
  return (
    <div className="kb-metrics" role="group" aria-label="Filter customers">
      {metrics.map(({ key, label, value, caption }) => (
        <button key={key} type="button" onClick={() => onSelect(key)} aria-pressed={filter === key}>
          <span>
            {label}
            <ChevronRight aria-hidden="true" size={14} />
          </span>
          <strong>{value}</strong>
          <small>{caption}</small>
        </button>
      ))}
    </div>
  );
}

function SearchField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <label className="kb-search">
      <Search size={16} aria-hidden="true" />
      <Input
        type="search"
        autoComplete="off"
        aria-label="Search customers"
        placeholder="Name, phone, email, shop or account ID"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}

function Identity({ row, detail = false }: { row: BillingRow; detail?: boolean }) {
  return (
    <span className="kb-person">
      <span aria-hidden="true">{Array.from(row.name.trim())[0]?.toUpperCase() || "?"}</span>
      <span>
        <bdi>{row.name}</bdi>
        <small>
          {(detail
            ? [row.email, row.phone, row.shop !== row.name ? row.shop : null]
                .filter(Boolean)
                .join(" · ")
            : row.email || row.phone) || row.id}
        </small>
      </span>
    </span>
  );
}

function CustomerRow({ row, ready }: { row: BillingRow; ready: boolean }) {
  const summary = row.summary;
  const state = row.grant
    ? row.paid
      ? "Paid Gold + grant"
      : "Complimentary"
    : row.paid
      ? "Paid Gold"
      : row.expires
        ? "Expired"
        : "Free";
  return (
    <a href={billingURL(row.id)} className="kb-row kb-customer">
      <Identity row={row} />
      <span className="kb-access">
        <span className="sr-only">Gold access </span>
        {ready ? <span data-active={row.active}>{state}</span> : "—"}
      </span>
      <span className="kb-expiry">
        <span className="sr-only">Expires </span>
        {ready && row.expires ? fmtDateTimeParts(row.expires).date : "—"}
      </span>
      <span className="kb-last">
        <span className="sr-only">Last payment </span>
        {summary?.last_payment_at ? fmtDateTimeParts(summary.last_payment_at).date : "—"}
      </span>
      <span className="kb-due">
        <span className="sr-only">Unpaid </span>
        {row.unpaid && summary ? (
          <>
            {money.format(summary.outstanding_minor / 100)} AFN
            {row.overdue ? (
              <small>Overdue</small>
            ) : (
              <small className="kb-unpaid-label">Unpaid</small>
            )}
          </>
        ) : (
          <span className="kb-none">—</span>
        )}
      </span>
      <ChevronRight size={15} aria-hidden="true" />
    </a>
  );
}

function CustomerPicker({
  rows,
  action,
  close,
  choose,
}: {
  rows: BillingRow[];
  action: BillingAction;
  close: () => void;
  choose: (id: string) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(12);
  const matches = filterRows(rows, search, "all");
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    el.querySelector("input")?.focus();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={ref}
      onCancel={close}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
      className="kb-picker"
      aria-labelledby="billing-action"
    >
      <div>
        <div className="flex items-center justify-between gap-2">
          <h2 id="billing-action">{actions[action].label}</h2>
          <Button size="icon" variant="ghost" aria-label="Close" onClick={close}>
            <X />
          </Button>
        </div>
        <p>{actions[action].help}</p>
        <SearchField
          value={search}
          onChange={(value) => {
            setSearch(value);
            setLimit(12);
          }}
        />
        <div className="kb-options">
          {matches.slice(0, limit).map((row) => (
            <button type="button" key={row.id} onClick={() => choose(row.id)}>
              <Identity row={row} detail />
              <ChevronRight aria-hidden="true" size={16} />
            </button>
          ))}
          {!matches.length && (
            <p className="kb-empty" role="status">
              No customers found.
            </p>
          )}
          {matches.length > limit && (
            <Button variant="outline" className="w-full my-2" onClick={() => setLimit(limit + 25)}>
              Show more customers
            </Button>
          )}
        </div>
      </div>
    </dialog>
  );
}
