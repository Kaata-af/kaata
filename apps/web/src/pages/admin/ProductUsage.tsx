import { Search } from "lucide-react";
import { useMemo, useState } from "react";
import { WhatsAppGlyph } from "../../components/WhatsApp";
import { CustomerContact, type Contact } from "./CustomerContact";
import {
  customerURL,
  PRODUCT_NAMES,
  PRODUCTS,
  useProductUsage,
  type Product,
  type UsageStage,
} from "./customers";
import { reportingDay } from "./dates";
import { ago, count, dayWords, plural, shortDay } from "./format";
import { TimeChart, WeekBars } from "./kit/chart";
import { Delta, Head, Loading, Segments } from "./kit/parts";
import { leadMessage, personName, quietMessage } from "./messages";
import { searchable, searchFor } from "./search";
import { ErrorCard } from "./ui";

const STAGES: Record<UsageStage, { label: string; help: string }> = {
  active: { label: "Active", help: "Used it in the last 7 days" },
  new: { label: "New", help: "First used it in the last 14 days" },
  quiet: { label: "Gone quiet", help: "Last used it 8 to 30 days ago" },
  stopped: { label: "Stopped", help: "Not used for more than 30 days" },
  tried: { label: "Only tried it", help: "Used it on one or two days, then left" },
};
const PAGE = 50;

/** Who uses Inventory, Roznamcha and Hawala, and who to write to about it. */
export function ProductUsagePage() {
  const report = useProductUsage();
  const [product, setProduct] = useState<Product>("inventory");
  const [stage, setStage] = useState<UsageStage | "all">("all");
  const [query, setQuery] = useState("");
  const [shown, setShown] = useState(PAGE);
  const [contact, setContact] = useState<Contact | null>(null);
  const data = report.data;
  const texts = useMemo(
    () =>
      new Map(
        Object.entries(data?.people ?? {}).map(([id, p]) => [
          id,
          searchable([p.name, p.shop, p.email, p.account_number], p.phone),
        ]),
      ),
    [data],
  );
  if (report.isPending) return <Loading />;
  if (!data)
    return (
      <ErrorCard
        message={
          report.isError
            ? "Product usage couldn’t be loaded."
            : "The server doesn’t have this report yet. Try again in a few minutes."
        }
        onRetry={() => void report.refetch()}
      />
    );
  const totals = data.products.find((item) => item.product === product);
  const matches = searchFor(query);
  const rows = data.rows
    .filter(
      (row) =>
        row.product === product &&
        (stage === "all" || row.stage === stage) &&
        (!query.trim() || matches(texts.get(row.account_id)!)),
    )
    .sort((a, b) => b.last_at.localeCompare(a.last_at));
  const days = (totals?.daily ?? []).map((_, i, all) =>
    reportingDay(Date.parse(data.today + "T12:00:00+04:30") - (all.length - 1 - i) * 86_400_000),
  );
  return (
    <div className="ka-stack">
      <Head title="Product usage" />
      <div
        className="ka-metrics"
        role="group"
        aria-label="Product"
        style={{ "--ka-metric-count": 3 } as React.CSSProperties}
      >
        {PRODUCTS.map((id) => {
          const item = data.products.find((row) => row.product === id);
          return (
            <button
              key={id}
              type="button"
              className="ka-metric"
              aria-pressed={id === product}
              onClick={() => {
                setProduct(id);
                setStage("all");
                setShown(PAGE);
              }}
            >
              <span className="ka-metric-label">{PRODUCT_NAMES[id]}</span>
              <span className="ka-metric-value">
                {count(item?.active_7)} <small>this week</small>
              </span>
              <span className="ka-metric-note">
                <Delta now={item?.active_7 ?? 0} before={item?.active_7_before} />{" "}
                {count(item?.active_30)} in 30 days · {count(item?.ever)} ever
              </span>
            </button>
          );
        })}
      </div>
      {totals && (
        <div className="ka-metrics-chart">
          <TimeChart
            label={`People who used ${PRODUCT_NAMES[product]} each day`}
            points={days.map((day) => shortDay(day))}
            series={[{ label: "People", values: totals.daily }]}
            height={200}
            partial
          />
        </div>
      )}
      <div className="ka-toolbar">
        <Segments
          label="Stage"
          value={stage}
          options={[
            { value: "all" as const, label: "All", count: totals?.ever },
            ...(Object.keys(STAGES) as UsageStage[]).map((id) => ({
              value: id,
              label: STAGES[id].label,
              count: totals?.stages[id] ?? 0,
            })),
          ]}
          onChange={(next) => {
            setStage(next);
            setShown(PAGE);
          }}
        />
        <label className="ka-search">
          <Search aria-hidden="true" />
          <input
            type="search"
            aria-label="Search people"
            placeholder="Name, shop, phone or email"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
      </div>
      {stage !== "all" && <p className="ka-muted">{STAGES[stage].help}</p>}
      <div className="ka-list">
        {!rows.length && <p className="ka-empty">Nobody here.</p>}
        <ul className="ka-rows">
          {rows.slice(0, shown).map((row) => {
            const person = data.people[row.account_id];
            if (!person) return null;
            const gold = person.gold_until > new Date().toISOString();
            const quiet = row.stage !== "active" && row.stage !== "new";
            return (
              <li key={row.account_id} className="ka-row">
                <div className="ka-row-main">
                  <a className="ka-person-name" href={customerURL(row.account_id)}>
                    <bdi>{personName(person) || person.email || "No name"}</bdi>
                    {gold && (
                      <span className="ka-pill" data-tone="gold">
                        {person.gold_kind === "gift" ? "Free Gold" : "Gold"}
                      </span>
                    )}
                    <span className="ka-pill">{STAGES[row.stage].label}</span>
                  </a>
                  <span className="ka-person-sub">
                    Last used {ago(row.last_at)} · {plural(row.days_30, "day")} and{" "}
                    {plural(row.records_30, "entry", "entries")} in 30 days
                  </span>
                  {(person.follow_up_on || person.messaged_at) && (
                    <span className="ka-person-sub">
                      {person.follow_up_on && `Follow up ${dayWords(person.follow_up_on)}`}
                      {person.follow_up_on && person.messaged_at && " · "}
                      {person.messaged_at && `Messaged ${ago(person.messaged_at)}`}
                    </span>
                  )}
                </div>
                <span className="ka-weeks">
                  <WeekBars
                    values={row.weeks}
                    label={`Entries per week, last 12 weeks: ${row.weeks.join(", ")}`}
                  />
                </span>
                <div className="ka-row-tools">
                  <button
                    type="button"
                    className="ka-btn"
                    data-small
                    onClick={() =>
                      setContact({
                        id: row.account_id,
                        person,
                        kind: quiet
                          ? quietMessage(product)
                          : gold || row.days_30 < 8
                            ? "hello"
                            : leadMessage(product),
                      })
                    }
                  >
                    <WhatsAppGlyph /> Follow up
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      </div>
      {rows.length > shown && (
        <button
          type="button"
          className="ka-btn justify-self-center"
          onClick={() => setShown(shown + PAGE)}
        >
          Show more ({count(rows.length - shown)})
        </button>
      )}
      {contact && (
        <CustomerContact key={contact.id} contact={contact} onClose={() => setContact(null)} />
      )}
    </div>
  );
}
