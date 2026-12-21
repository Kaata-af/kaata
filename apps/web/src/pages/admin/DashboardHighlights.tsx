import { ArrowUpRight, Network } from "lucide-react";
import { afn, quantity, useBigNetworks, useRevenue } from "./admin-insights";
import { networkSummary } from "./network-model";
import "./insights.css";

export function DashboardHighlights() {
  const sales = useRevenue(30);
  const networks = useBigNetworks();
  const revenue = sales.data;
  const high = Math.max(1, ...(revenue?.points.map((point) => point.amount_minor) ?? []));
  const activity = networks.data && networkSummary(networks.data);
  return (
    <section aria-label="Business overview" className="ai-highlights">
      <a href="#revenue">
        <span className="ai-caption">
          Gold revenue · 30 days
          <ArrowUpRight size={15} aria-hidden />
        </span>
        {revenue ? (
          <div className="ai-headline">
            <div>
              <strong>{afn(revenue.amount_minor)}</strong>
              <span>
                {sales.isError ? "Last available report" : quantity(revenue.payments, "payment")}
              </span>
            </div>
            {!!revenue.payments && (
              <span className="ai-trend" aria-hidden>
                {revenue.points.map((p) => (
                  <i key={p.from} style={{ height: (p.amount_minor / high) * 100 + "%" }} />
                ))}
              </span>
            )}
          </div>
        ) : (
          <Pending failed={sales.isError} />
        )}
      </a>
      <a href="#big-networks">
        <span className="ai-caption">
          <span>
            <Network size={15} aria-hidden />
            Big networks
          </span>
          <ArrowUpRight size={15} aria-hidden />
        </span>
        {activity ? (
          <div className="ai-headline" role="status">
            <div>
              <strong>
                {activity.books || activity.accounts
                  ? quantity(activity.books, "kaata") +
                    " · " +
                    quantity(activity.accounts, "account")
                  : "No large networks"}
              </strong>
              <span>
                {networks.isError
                  ? "Last available report"
                  : activity.books
                    ? "Largest has " +
                      quantity(activity.largest, "member") +
                      (activity.growing ? " · " + activity.growing + " growing fast" : "")
                    : activity.accounts
                      ? "Review accounts across multiple kaatas"
                      : "No kaatas or accounts meet the thresholds"}
              </span>
            </div>
          </div>
        ) : (
          <Pending failed={networks.isError} />
        )}
      </a>
    </section>
  );
}
function Pending({ failed }: { failed: boolean }) {
  return (
    <div className="ai-headline">
      <span>{failed ? "Report unavailable" : "Loading…"}</span>
    </div>
  );
}
