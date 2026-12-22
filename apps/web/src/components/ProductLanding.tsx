import type { ReactNode } from "react";
import { ArrowUpRight, ChevronDown } from "lucide-react";
import { SiteFooter, SiteHeader } from "./SiteChrome";
import { useI18n } from "../lib/i18n";
import { WORKSPACE_PATHS } from "../lib/web-routes";
import "./Marketing.css";
import "./ProductLanding.css";

type Product = "hawala" | "inventory";

export function OpenProduct({ product, children }: { product: Product; children: ReactNode }) {
  return (
    <a className="market-download" href={WORKSPACE_PATHS[product]}>
      {children} <ArrowUpRight className="rtl:-scale-x-100" aria-hidden />
    </a>
  );
}

export function ProductLanding({
  product,
  copy,
  children,
}: {
  product: Product;
  copy: {
    title: string;
    intro: string;
    heading: string;
    about: string;
    start: string;
    questions: string[][];
  };
  children: ReactNode;
}) {
  const { lang, isRTL } = useI18n();
  return (
    <div className={`marketing ${product}-landing`} lang={lang} dir={isRTL ? "rtl" : "ltr"}>
      <SiteHeader marketing product={product} />
      <main>
        <section className="counter-scene">
          <div className="market-intro">
            <h1>{copy.title}</h1>
            <p>{copy.intro}</p>
          </div>
          <div className="counter-street" aria-hidden />
          {children}
        </section>
        <section className="counter-guide" id="journal">
          <div>
            <h2 className="market-title">{copy.heading}</h2>
            <p>{copy.about}</p>
            <OpenProduct product={product}>{copy.start}</OpenProduct>
          </div>
          <div>
            {copy.questions.map(([question, answer], index) => (
              <details key={index}>
                <summary>
                  {question}
                  <ChevronDown aria-hidden />
                </summary>
                <p>{answer}</p>
              </details>
            ))}
          </div>
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}
