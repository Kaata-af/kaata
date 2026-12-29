import { ArrowUpRight, ChevronDown, Download } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { campaignDownloadPath, campaignStoreHref, fireStoreClick } from "../lib/analytics";
import { useI18n } from "../lib/i18n";
import { landingWorkspace, startingPoint, type LandingPage } from "../lib/landing";
import { currentPhonePlatform } from "../lib/web-phone";
import { siteCopy } from "../pages/site-copy";
import { SiteFooter, SiteHeader } from "./SiteChrome";
import { ContactLink, WhatsAppGlyph } from "./WhatsApp";
import "./Marketing.css";
import "./Landing.css";

export function Landing({
  page,
  ask,
  children,
}: {
  page: LandingPage;
  ask: string;
  children: ReactNode;
}) {
  const { lang, isRTL } = useI18n();
  return (
    <div className={`marketing landing-${page}`} lang={lang} dir={isRTL ? "rtl" : "ltr"}>
      <SiteHeader marketing page={page} />
      <main>{children}</main>
      <SiteFooter />
      <AskAnytime text={ask} />
    </div>
  );
}

// The first screen and the last have their own buttons. Between them, a small
// one keeps the question within reach. It never covers a price or what Gold has.
function AskAnytime({ text }: { text: string }) {
  const { lang } = useI18n();
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const inView = new Set<Element>();
    const watcher = new IntersectionObserver((changes) => {
      for (const { isIntersecting, target } of changes)
        if (isIntersecting) inView.add(target);
        else inView.delete(target);
      setShown(!inView.size);
    });
    for (const part of document.querySelectorAll(
      ".landing-hero, .price-table, .price-buy, .market-close, footer",
    ))
      watcher.observe(part);
    return () => watcher.disconnect();
  }, []);
  return (
    <ContactLink className="landing-ask" text={text} data-shown={shown}>
      <WhatsAppGlyph />
      <span>{siteCopy[lang].ask}</span>
    </ContactLink>
  );
}

/** What the reader gains, where to start, and an example that shows it. */
export function LandingHero({
  page,
  title,
  second,
  children,
}: {
  page: LandingPage;
  title: string;
  second: ReactNode;
  children: ReactNode;
}) {
  const { t } = useI18n();
  return (
    <section className="landing-hero">
      <div className="market-intro">
        <h1>{title}</h1>
        <p>{t(`${page}.sub`)}</p>
        <div className="market-actions">
          <Start page={page} />
          {second}
        </div>
      </div>
      <div className="landing-street" aria-hidden />
      {children}
    </section>
  );
}

/** The one button every page works toward. */
export function Start({ page }: { page: LandingPage }) {
  const { lang } = useI18n();
  const [phone] = useState(currentPhonePlatform);
  const copy = siteCopy[lang];
  const where = startingPoint(page, phone);
  if (where === "web")
    return (
      <a className="market-download" href={landingWorkspace(page)}>
        {page === "hawala" ? copy.hawala : copy.start}
        <ArrowUpRight className="rtl:-scale-x-100" aria-hidden />
      </a>
    );
  const label = (
    <>
      <Download aria-hidden />
      {copy.download}
    </>
  );
  if (where === "download")
    return (
      <Link className="market-download" to={campaignDownloadPath()}>
        {label}
      </Link>
    );
  return (
    <a
      className="market-download"
      href={campaignStoreHref(where)}
      target="_blank"
      rel="noopener noreferrer"
      referrerPolicy="no-referrer"
      onClick={() => fireStoreClick(where)}
    >
      {label}
    </a>
  );
}

/** A person answers. The first line says which page the question is about. */
export function Ask({ text }: { text: string }) {
  const { lang } = useI18n();
  return (
    <ContactLink className="market-guide" text={text}>
      <WhatsAppGlyph />
      {siteCopy[lang].ask}
    </ContactLink>
  );
}

type Point = { title: string; body: string };

/** Three things the reader gets, each with a picture of it. */
export function Gains({
  title,
  points,
  pictures,
}: {
  title: string;
  points: readonly Point[];
  pictures: readonly ReactNode[];
}) {
  return (
    <section className="landing-section" id="gains">
      <h2 className="market-title">{title}</h2>
      <ul className="landing-gains">
        {points.map((point, index) => (
          <li key={point.title}>
            <div className="gain-picture" aria-hidden>
              {pictures[index]}
            </div>
            <h3>{point.title}</h3>
            <p>{point.body}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function Steps({
  title,
  points,
  children,
}: {
  title: string;
  points: readonly Point[];
  children?: ReactNode;
}) {
  return (
    <section className="landing-band" id="how">
      <div className="landing-section">
        <h2 className="market-title">{title}</h2>
        <ol className="landing-steps">
          {points.map((point) => (
            <li key={point.title}>
              <h3>{point.title}</h3>
              <p>{point.body}</p>
            </li>
          ))}
        </ol>
        {children}
      </div>
    </section>
  );
}

export function Questions({
  questions,
  children,
}: {
  questions: readonly (readonly string[])[];
  children?: ReactNode;
}) {
  const { lang } = useI18n();
  return (
    <section className="landing-section landing-questions" id="questions">
      <div>
        <h2 className="market-title">{siteCopy[lang].questions}</h2>
        {children}
      </div>
      <div>
        {questions.map(([question, answer]) => (
          <details key={question}>
            <summary>
              {question}
              <ChevronDown aria-hidden />
            </summary>
            <p>{answer}</p>
          </details>
        ))}
      </div>
    </section>
  );
}

export function Closing({
  page,
  title,
  body,
  ask,
}: {
  page: LandingPage;
  title: string;
  body: string;
  ask: string;
}) {
  return (
    <section className="market-close">
      <h2 className="market-title">{title}</h2>
      <p className="mt-4 text-neutral-600">{body}</p>
      <div className="market-actions">
        <Start page={page} />
        <Ask text={ask} />
      </div>
    </section>
  );
}
