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
import { useContext, useEffect, useMemo, useState } from "react";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { shownAccountNumber } from "../../lib/web-account";
import { useAdminToken, useUsers } from "./api";
import { AdminProPayments } from "./AdminProPayments";
import { useAdminDirectory, type DirectoryAccount } from "./directory";
import { Dialog, Head } from "./kit/parts";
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
import { goldUseMark, useGoldUse, type GoldUseLevel } from "./gold-use";
import { ErrorCard, Skeleton } from "./ui";
import "./billing.css";

const PAGE_SIZE = 25;
const actions = {
  payment: {
    label: "Record payment",
    icon: Plus,
  },
  invoice: {
    label: "Create invoice",
    icon: FilePlus2,
  },
  grant: {
    label: "Grant Gold",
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
  const directory = useAdminDirectory();
  if (directory.data === null) return <LegacyBilling />;
  return (
    <BillingView
      accounts={directory.data?.accounts}
      failed={directory.isError}
      onRetry={() => void directory.refetch()}
    />
  );
}

function LegacyBilling() {
  const users = useUsers();
  return (
    <BillingView
      accounts={users.data?.users}
      failed={users.isError}
      onRetry={() => void users.refetch()}
    />
  );
}

function BillingView({ accounts, failed, onRetry }: {
  accounts?: DirectoryAccount[];
  failed: boolean;
  onRetry: () => void;
}) {
  const navigation = useContext(AdminNavigation);
  const id = billingAccount(navigation?.url ?? "");
  const token = useAdminToken();
  const index = useQuery({
    queryKey: ["admin", "billing-index", token],
    queryFn: ({ signal }) => getBillingIndex(token, signal),
    enabled: !!token,
  });
  const goldUse = useGoldUse();
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<BillingFilter>("all");
  const [page, setPage] = useState(0);
  const [picker, setPicker] = useState<BillingAction | null>(null);
  const [shortcut, setShortcut] = useState<{ account: string; action: BillingAction } | null>(null);
  const summary = index.isError ? null : index.data;
  const selectedFilter = summary ? filter : "all";
  const rows = useMemo(
    () => billingRows(accounts ?? [], summary, Date.now()),
    [accounts, summary, index.dataUpdatedAt],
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
    document.getElementById("admin-main")?.scrollTo(0, 0);
    window.scrollTo(0, 0);
  }, [id]);

  if (!accounts) {
    return failed ? (
      <ErrorCard message="Customers couldn’t be loaded." onRetry={onRetry} />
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
          <a href="/billing" className="ka-admin-back">
            <ArrowLeft size={15} />
            Gold &amp; billing
          </a>
          <ErrorCard
            message="This account couldn’t be found. Check the customer list or try again."
            onRetry={onRetry}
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
        firstActiveOn={row.firstActiveOn}
        initialAction={shortcut?.account === id ? shortcut.action : undefined}
        summary={row.summary}
        initialSection={
          selectedFilter === "overdue" || selectedFilter === "unpaid"
            ? "invoices"
            : selectedFilter === "complimentary"
              ? "grants"
              : "payments"
        }
        directoryError={failed ? onRetry : undefined}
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
      <Head title="Gold & billing">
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
      </Head>
      {failed && (
        <ErrorCard
          message="Customer details may be outdated. Reload them before making changes."
          onRetry={onRetry}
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
      {goldUse.isError && !goldUse.data && (
        <p role="status" className="kb-info">
          Gold use couldn’t be loaded, so the list doesn’t show it.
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
        <div>
          <div className="kb-row kb-columns" aria-hidden="true">
            <span>Customer</span>
            <span>Gold access</span>
            <span title="Last 30 days">Gold use</span>
            <span>Expires</span>
            <span>Last payment</span>
            <span>Unpaid</span>
          </div>
          {matches.slice(start, start + PAGE_SIZE).map((row) => (
            <CustomerRow
              key={row.id}
              row={row}
              ready={ready}
              use={goldUseMark(row, goldUse.data)}
            />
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
            navigation?.open(billingURL(account));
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

function SearchField({ value, onChange, autoFocus = false }: {
  value: string;
  onChange: (value: string) => void;
  autoFocus?: boolean;
}) {
  return (
    <label className="kb-search">
      <Search size={16} aria-hidden="true" />
      <Input
        type="search"
        autoComplete="off"
        autoFocus={autoFocus}
        aria-label="Search customers"
        placeholder="Name, phone, email or ID"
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
        <strong title={row.name}><bdi>{row.name}</bdi></strong>
        <small>
          <bdi>{(detail
            ? [row.email, row.phone, row.shop !== row.name ? row.shop : null]
                .filter(Boolean)
                .join(" · ")
            : row.phone || row.email || row.shop) || "—"}</bdi>
        </small>
      </span>
    </span>
  );
}

function CustomerRow({
  row,
  ready,
  use,
}: {
  row: BillingRow;
  ready: boolean;
  use: GoldUseLevel | null;
}) {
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
      <span className="kb-use-mark" data-use={use ?? undefined}>
        <span className="sr-only max-[620px]:not-sr-only">Gold use: </span>
        {use ?? "—"}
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
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(12);
  const matches = filterRows(rows, search, "all");
  return (
    <Dialog title={actions[action].label} sub="Choose a customer" onClose={close}>
      <div className="ka-dialog-body kb-picker-body">
        <SearchField
          autoFocus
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
    </Dialog>
  );
}
