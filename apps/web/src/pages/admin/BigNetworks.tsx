import { ChevronDown, ExternalLink, Network, Search } from "lucide-react";
import { useContext, useMemo, useState } from "react";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { SelectField } from "../../components/ui/select-field";
import { AdminNavigation } from "./admin-navigation";
import { quantity, useBigNetworks } from "./admin-insights";
import { fmtDateTime, fmtDateTimeParts } from "./dates";
import { Head, Segments } from "./kit/parts";
import { ReportHelp } from "./report-ui";
import {
  findNetworks,
  networkSummary,
  type NetworkRow,
  type NetworkSort,
  type NetworkReport,
} from "./network-model";
import { ErrorCard, fmtInt, Skeleton } from "./ui";
import "./insights.css";
import "./big-networks.css";

export default function BigNetworks() {
  const report = useBigNetworks();
  const data = report.data;
  const hash = useContext(AdminNavigation)?.hash;
  const view = new URLSearchParams(hash?.split("?")[1]).get("view");
  const accounts =
    view === "accounts" || (!view && !data?.kaatas.length && !!data?.accounts.length);
  return (
    <div className="ai-report">
      <Head title="Big networks" />
      {report.isPending && (
        <div role="status" className="space-y-5">
          <span className="sr-only">Loading networks…</span>
          <Skeleton className="h-12" />
          <Skeleton className="h-80" />
        </div>
      )}
      {report.isError && (
        <ErrorCard
          message={
            data
              ? "Couldn’t update networks. Showing the last available report."
              : "The network report is unavailable."
          }
          onRetry={() => void report.refetch()}
        />
      )}
      {data && (
        <>
          <nav className="report-tabs an-tabs" aria-label="Network type">
            <a href="#big-networks?view=kaatas" aria-current={!accounts ? "page" : undefined}>
              Kaatas <span>{fmtInt(data.kaatas.length)}</span>
            </a>
            <a href="#big-networks?view=accounts" aria-current={accounts ? "page" : undefined}>
              Accounts <span>{fmtInt(data.accounts.length)}</span>
            </a>
          </nav>
          <Watchlist key={accounts ? "accounts" : "kaatas"} accounts={accounts} report={data} />
        </>
      )}
    </div>
  );
}

function Watchlist({ accounts, report }: { accounts: boolean; report: NetworkReport }) {
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<NetworkSort>("size");
  const [growth, setGrowth] = useState<"all" | "fast">("all");
  const [limit, setLimit] = useState(25);
  const [open, setOpen] = useState<string>();
  const { thresholds: t } = report;
  const rows = accounts ? report.accounts : report.kaatas;
  const summary = useMemo(() => networkSummary(report), [report]);
  const filtered = useMemo(
    () =>
      findNetworks(
        growth === "fast" ? rows.filter((row) => row.joins >= t.joins) : rows,
        search,
        sort,
      ),
    [growth, rows, search, sort, t.joins],
  );
  const options = accounts
    ? [
        { value: "size", label: "Most kaatas" },
        { value: "collaborators", label: "Most collaborators" },
        { value: "latest", label: "Latest join" },
      ]
    : [
        { value: "size", label: "Most members" },
        { value: "joins", label: "Most new members" },
        { value: "latest", label: "Latest join" },
      ];
  const max = rows.reduce(
    (size, row) => Math.max(size, "members" in row ? row.members : row.kaatas),
    1,
  );
  function resetRows() {
    setOpen(undefined);
    setLimit(25);
  }
  return (
    <section
      className="an-results"
      aria-label={accounts ? "Large accounts" : "Large and growing kaatas"}
    >
      {!accounts && !!rows.length && (
        <Segments
          label="Kaata growth"
          value={growth}
          options={[
            { value: "all", label: "All matches", count: summary.books },
            { value: "fast", label: "Fast growth", count: summary.growing },
          ]}
          onChange={(value) => {
            setGrowth(value);
            resetRows();
          }}
        />
      )}
      {(!!rows.length || search) && (
        <div className="an-controls">
          <label>
            <Search aria-hidden size={16} />
            <Input
              type="search"
              aria-label={accounts ? "Search accounts" : "Search kaatas"}
              placeholder={accounts ? "Account, kaata or ID" : "Kaata, owner or ID"}
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                resetRows();
              }}
            />
          </label>
          <SelectField
            aria-label="Sort networks"
            className="h-10 w-full rounded-lg sm:w-52"
            value={sort}
            options={options}
            onValueChange={(value) => {
              setSort(value as NetworkSort);
              resetRows();
            }}
          />
        </div>
      )}
      {filtered.length ? (
        <div className="an-table">
          <div className="an-row an-columns" aria-hidden>
            <span>{accounts ? "Account" : "Kaata"}</span>
            <span>{accounts ? "Kaatas" : "Members"}</span>
            <span>{accounts ? "Collaborators" : "New in " + t.days + " days"}</span>
            <span>{accounts ? "Owned" : "Last join"}</span>
          </div>
          {filtered.slice(0, limit).map((row) => {
            const id = "vault_id" in row ? row.vault_id : row.account_id;
            return (
              <NetworkItem
                key={id}
                id={id}
                row={row}
                max={max}
                thresholds={t}
                expanded={open === id}
                toggle={() => setOpen(open === id ? undefined : id)}
              />
            );
          })}
          <div className="an-footer">
            <p role="status">
              Showing {fmtInt(Math.min(filtered.length, limit))} of{" "}
              {quantity(filtered.length, accounts ? "account" : "kaata")}
            </p>
            {filtered.length > limit && (
              <Button variant="outline" onClick={() => setLimit(limit + 25)}>
                Show more
              </Button>
            )}
          </div>
        </div>
      ) : (
        <div className="ai-empty an-empty">
          <Network size={24} aria-hidden />
          {search ? (
            <>
              <h2>No matches</h2>
              <Button variant="outline" onClick={() => setSearch("")}>
                Clear search
              </Button>
            </>
          ) : (
            <>
              <h2>
                {growth === "fast"
                  ? "No kaatas gained enough members"
                  : `No ${accounts ? "accounts" : "kaatas"} meet these thresholds`}
              </h2>
              {growth === "fast" && (
                <p>
                  Fast growth starts at {t.joins} new members in {t.days} days.
                </p>
              )}
            </>
          )}
        </div>
      )}
      <ReportHelp title="Which networks qualify?">
        <p>
          {accounts ? (
            <>
              Accounts in <b>{t.kaatas} or more kaatas</b>, or owners of at least two kaatas with{" "}
              <b>{t.collaborators} or more distinct collaborators</b> across them.
            </>
          ) : (
            <>
              Kaatas with <b>{t.members} or more members</b> or <b>{t.joins} or more new members</b>{" "}
              in the last {t.days} days.
            </>
          )}
        </p>
        <p className="mt-1">
          {accounts
            ? "Each collaborator is counted once across the kaatas an account owns."
            : "Only current members count. New members exclude the owner."}{" "}
          Pending invitations, archived kaatas and test data are excluded. These thresholds never
          limit membership.
        </p>
      </ReportHelp>
    </section>
  );
}

function NetworkItem({
  id,
  row,
  max,
  thresholds: t,
  expanded,
  toggle,
}: {
  id: string;
  row: NetworkRow;
  max: number;
  thresholds: NetworkReport["thresholds"];
  expanded: boolean;
  toggle: () => void;
}) {
  const book = "vault_id" in row;
  const size = book ? row.members : row.kaatas;
  const recent = book && row.joins >= t.joins;
  const name = row.name.trim() || (book ? "Unnamed kaata" : "Unnamed account");
  const detailID = "details-" + id;
  const ownerID = book ? row.owner_id : row.account_id;
  return (
    <div className="an-item">
      <button
        type="button"
        className="an-row"
        aria-label={
          book
            ? [
                name,
                "Owner " + (row.owner_name || row.owner_id),
                quantity(row.members, "member"),
                row.joins + " new in " + t.days + " days",
                row.last_join_at && "Last join " + fmtDateTimeParts(row.last_join_at).date,
              ]
                .filter(Boolean)
                .join(", ")
            : [
                name,
                quantity(row.kaatas, "kaata"),
                quantity(row.collaborators, "collaborator"),
                row.owned + " owned",
              ].join(", ")
        }
        aria-expanded={expanded}
        aria-controls={detailID}
        onClick={toggle}
      >
        <span className="an-identity">
          <bdi title={name}>{name}</bdi>
          <small>
            {book ? (
              <>
                Owner · <bdi>{row.owner_name || row.owner_id}</bdi>
              </>
            ) : (
              <>ID · {id.slice(0, 8)}</>
            )}
          </small>
        </span>
        <span className="an-size">
          <span>
            {fmtInt(size)}
            <span className="an-mobile"> {book ? "members" : "kaatas"}</span>
          </span>
          <i aria-hidden>
            <i style={{ width: (100 * size) / max + "%" }} />
          </i>
        </span>
        <span className="an-secondary">
          {book ? (
            <>
              <span>
                {fmtInt(row.joins)}
                <span className="an-mobile"> new in {t.days} days</span>
              </span>
              {recent && <small>Fast growth</small>}
            </>
          ) : (
            <span>
              {fmtInt(row.collaborators)}
              <span className="an-mobile"> collaborators</span>
            </span>
          )}
        </span>
        <span className="an-tertiary">
          {book
            ? row.last_join_at
              ? fmtDateTimeParts(row.last_join_at).date
              : "—"
            : fmtInt(row.owned)}
        </span>
        <ChevronDown size={16} aria-hidden />
      </button>
      <div className="an-expanded" id={detailID} hidden={!expanded}>
        {expanded && (
          <>
            <div className="an-about">
              <div>
                <h3>
                  <bdi>{name}</bdi>
                </h3>
                <p>
                  {book ? (
                    <>
                      {quantity(row.members, "member")} including the owner.{" "}
                      {quantity(row.joins, "member")} joined in the last {t.days} days.
                    </>
                  ) : (
                    <>
                      Owns {fmtInt(row.owned)} of {quantity(row.kaatas, "kaata")}.{" "}
                      {quantity(row.collaborators, "distinct collaborator")} across owned kaatas.
                    </>
                  )}
                </p>
                <p>
                  {row.last_join_at
                    ? (book ? "Last member joined " : "Last kaata joined ") +
                      fmtDateTime(row.last_join_at) +
                      " Kabul time"
                    : "No recent join recorded"}
                </p>
              </div>
              <a href={"#users?account=" + ownerID + "&from=" + (book ? "kaatas" : "accounts")}>
                {book ? "View owner" : "View account"} <ExternalLink size={14} aria-hidden />
              </a>
            </div>
            {!book && !!row.largest_kaatas.length && (
              <div className="an-books">
                <h3>Largest kaatas</h3>
                {row.largest_kaatas.map((entry) => (
                  <div key={entry.vault_id}>
                    <bdi>{entry.name || entry.vault_id}</bdi>
                    <span>{quantity(entry.members, "member")}</span>
                  </div>
                ))}
              </div>
            )}
            <p className="an-id">
              {book ? "Kaata" : "Account"} ID <span>{id}</span>
            </p>
          </>
        )}
      </div>
    </div>
  );
}
