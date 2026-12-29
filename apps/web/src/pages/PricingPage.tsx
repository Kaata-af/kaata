import { Check, Minus } from "lucide-react";
import { Closing, Landing, Questions, Steps } from "../components/Landing";
import { GoldOffers, Plan, pricingQuestions } from "../components/Pricing";
import { useI18n } from "../lib/i18n";
import { pricingCopy } from "./pricing-copy";
import "./PricingPage.css";

/** What only Gold has, then everything that is in both. */
function PlanTable() {
  const { lang } = useI18n();
  const { table } = pricingCopy[lang];
  const included = (
    <>
      <Check aria-hidden />
      <span className="sr-only">{table.yes}</span>
    </>
  );
  return (
    <section className="landing-section" id="both">
      <h2 className="market-title">{table.title}</h2>
      <table className="price-table">
        <thead>
          <tr>
            <th scope="col">
              <span className="sr-only">{table.feature}</span>
            </th>
            <th scope="col">{table.free}</th>
            <th scope="col">{table.gold}</th>
          </tr>
        </thead>
        {table.groups.map(({ name, rows }) => (
          <tbody key={name}>
            <tr>
              <th scope="rowgroup" colSpan={2}>
                {name}
              </th>
              <td />
            </tr>
            {rows.map((row) => (
              <tr key={row.name}>
                <th scope="row">{row.name}</th>
                <td>
                  {row.gold ? (
                    <>
                      <Minus aria-hidden />
                      <span className="sr-only">{table.no}</span>
                    </>
                  ) : (
                    included
                  )}
                </td>
                <td>
                  {typeof row.gold === "number"
                    ? table.upTo.replace("{count}", String(row.gold))
                    : included}
                </td>
              </tr>
            ))}
          </tbody>
        ))}
      </table>
      <p className="price-note">{table.note}</p>
    </section>
  );
}

function GoldEnds() {
  const { lang } = useI18n();
  const { end } = pricingCopy[lang];
  return (
    <section className="landing-section" id="after-gold">
      <h2 className="market-title">{end.title}</h2>
      <div className="price-after">
        {([end.stays, end.waits] as const).map(({ title, points }, index) => (
          <div key={title}>
            <h3>{title}</h3>
            <ul>
              {points.map((point) => (
                <li key={point}>
                  {index === 0 ? <Check aria-hidden /> : <Minus aria-hidden />}
                  {point}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <p className="price-note">{end.note}</p>
    </section>
  );
}

export function PricingPage() {
  const { lang, t } = useI18n();
  const { title, ask, free, freeNote, gold, pay, trial, closing } = pricingCopy[lang];
  // The sentence about the year stands on a line of its own where there is room.
  const [first, ...year] = t("pricing.sub").split(". ");
  // Paying and the end of Gold have a part of their own on this page.
  const questions = pricingQuestions
    .filter(([key]) => key !== "pricing.faq.q4" && key !== "pricing.reassurance.title")
    .map(([question, answer]) => [t(question), t(answer)]);
  return (
    <Landing page="pricing" ask={ask}>
      <section className="landing-hero price-hero">
        <div className="market-intro">
          <h1>{title}</h1>
          <p>
            {first}
            {year.length > 0 && (
              <>
                {". "}
                <span>{year.join(". ")}</span>
              </>
            )}
          </p>
        </div>
        <div className="landing-street" aria-hidden />
        <div className="price-plans">
          <Plan tier="free" short={{ body: free, note: freeNote }} />
          <Plan tier="pro" short={{ body: gold, note: t("pricing.pro.payment") }} />
        </div>
      </section>
      <PlanTable />
      <Steps {...pay}>
        <div className="price-buy">
          <GoldOffers saved />
        </div>
        <p className="price-note">{pay.note}</p>
      </Steps>
      <GoldEnds />
      <div className="border-t border-neutral-200">
        <Questions questions={[...questions, trial]} />
      </div>
      <Closing page="pricing" {...closing} ask={ask} />
    </Landing>
  );
}
