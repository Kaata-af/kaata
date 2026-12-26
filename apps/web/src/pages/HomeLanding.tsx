import { ArrowUpRight, Check, Equal, House, PenLine, Plus } from "lucide-react";
import type { CSSProperties } from "react";
import { Link } from "react-router-dom";
import { BrandLogo } from "../components/BrandLogo";
import { DemoPlay, Sum, useExample, type Scene } from "../components/Demo";
import { GUIDE_URL } from "../components/DownloadDemo";
import { Closing, Gains, Landing, LandingHero, Steps } from "../components/Landing";
import { PhoneStatusBar } from "../components/Marketing";
import { Pricing } from "../components/Pricing";
import { ShopFeatures } from "../components/ShopFeatures";
import { useI18n } from "../lib/i18n";
import { formatMinorAmount } from "../../../mobile/lib/money";
import { homeCopy } from "./home-copy";
import "./Home.css";

type Goods = "flour" | "oil" | "pay";
type Visit = {
  taken: readonly Goods[];
  /** The phones have the last one as well. */
  sent: boolean;
};
const shelf: readonly Goods[] = ["flour", "oil", "pay"];
const OWED = 125000;
const prices: Record<Goods, number> = { flour: 170000, oil: 62000, pay: 200000 };

/** Each entry with its amount, and what is owed after all of them. */
function account(taken: readonly Goods[]) {
  let owed = OWED;
  const entries = taken.map((goods, index) => {
    // Nobody pays more than they owe.
    const change = goods === "pay" ? -Math.min(prices.pay, owed) : prices[goods];
    owed += change;
    return { id: index + 1, goods, change };
  });
  return { entries, owed };
}
const signed = (change: number) => (change < 0 ? "+" : "−") + formatMinorAmount(Math.abs(change));

const scenes: Scene<Visit>[] = shelf.map((_, index) => {
  const taken = shelf.slice(0, index + 1);
  return [
    { show: { taken, sent: false }, ms: 1300 },
    { show: { taken, sent: true }, ms: 3800 },
  ];
});

function CornerShop() {
  const { lang } = useI18n();
  const copy = homeCopy[lang].demo;
  const { stage, show, playing, change, toggle } = useExample(scenes);
  const { taken, sent } = show;
  const writing = sent ? undefined : taken[taken.length - 1];
  const { entries, owed } = account(sent ? taken : taken.slice(0, -1));
  const last = entries[entries.length - 1];
  const rows = [
    { id: 0, name: copy.before, change: OWED },
    ...entries.map(({ id, goods, change }) => ({ id, name: copy.goods[goods].name, change })),
  ];

  return (
    <section className="home-demo" id="home-demo" ref={stage} aria-label={copy.label}>
      <div className="home-shop money-paper" data-side="collect">
        <div className="home-title">
          <PenLine aria-hidden />
          <h2>{copy.writes}</h2>
          <DemoPlay playing={playing} onToggle={toggle} />
        </div>
        <div className="home-goods">
          {shelf.map((goods) => (
            <button
              key={goods}
              type="button"
              data-writing={goods === writing || undefined}
              disabled={goods === "pay" && account(taken).owed === 0}
              onClick={() => change((visit) => ({ taken: [...visit.taken, goods], sent: true }))}
            >
              <span>
                <strong>{copy.goods[goods].name}</strong>
                <small>{copy.goods[goods].amount}</small>
              </span>
              <bdi dir="ltr">{formatMinorAmount(prices[goods])}</bdi>
            </button>
          ))}
        </div>
        <p className="home-tap">{copy.tap}</p>
      </div>

      <div className="market-device home-phone">
        <div className="market-display">
          <PhoneStatusBar />
          <div className="home-screen">
            <p className="home-account">{copy.shop}</p>
            <div className="home-balance money-paper" data-side={owed ? "pay" : "collect"}>
              <span>{owed ? copy.owe : copy.settled}</span>
              <strong key={owed} className="demo-drop">
                <Sum minor={owed} />
              </strong>
            </div>
            <ul>
              {rows
                .slice(-3)
                .reverse()
                .map(({ id, name, change }) => (
                  <li key={id} data-fresh={(id > 0 && id === last?.id) || undefined}>
                    <span>{name}</span>
                    <bdi dir="ltr" className={change < 0 ? "gain-collect" : "gain-pay"}>
                      {signed(change)}
                    </bdi>
                  </li>
                ))}
            </ul>
          </div>
          <div aria-live={playing ? "off" : "polite"}>
            {sent && last && <Notice key={last.id} change={last.change} />}
          </div>
        </div>
      </div>

      <div className="home-family">
        <div className="home-title">
          <House aria-hidden />
          <h2>{copy.home}</h2>
        </div>
        <ul>
          {copy.family.map((name, index) => (
            <li key={name}>
              <span className="home-face" aria-hidden>
                {name[0]}
              </span>
              <strong>{name}</strong>
              {sent && last && (
                <span
                  key={last.id}
                  className="home-told"
                  style={{ "--turn": index } as CSSProperties}
                >
                  <Check aria-hidden />
                  {copy.told}
                </span>
              )}
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

/** Word for word what the app sends. */
function Notice({ change }: { change: number }) {
  const { lang, t } = useI18n();
  const [before, after] = homeCopy[lang].demo.notice.split("{amount}");
  return (
    <div className="home-notice">
      <BrandLogo />
      <p>
        <strong>{t("brand.wordmark").replace(".", "")}</strong>
        <small>{homeCopy[lang].demo.now}</small>
        <span>
          {before}
          <bdi dir="ltr">({signed(change)} AFN)</bdi>
          {after}
        </span>
      </p>
    </div>
  );
}

function ShopsPicture() {
  const { lang } = useI18n();
  const { shops } = homeCopy[lang].pictures;
  return (
    <div className="gain-card">
      {shops.map((name, index) => (
        <p key={name}>
          <span>{name}</span>
          <strong className="gain-pay">
            <Sum minor={[295000, 34000, 60000][index]} sign="−" />
          </strong>
        </p>
      ))}
    </div>
  );
}

function FamilyPicture() {
  const { lang } = useI18n();
  const { demo, pictures } = homeCopy[lang];
  return (
    <div className="gain-card">
      <p>
        <strong>{pictures.people}</strong>
        <span className="home-add">
          <Plus aria-hidden />
        </span>
      </p>
      <p className="home-people">
        {[pictures.you, ...demo.family].map((name) => (
          <span key={name}>
            <span className="home-face">{name[0]}</span>
            {name}
          </span>
        ))}
      </p>
    </div>
  );
}

function SamePicture() {
  const { lang } = useI18n();
  const { demo, pictures } = homeCopy[lang];
  return (
    <div className="home-same">
      <div className="money-paper" data-side="pay">
        <span>{pictures.you}</span>
        <bdi dir="ltr">−2,950</bdi>
      </div>
      <div className="money-paper" data-side="collect">
        <span>{demo.shop}</span>
        <bdi dir="ltr">+2,950</bdi>
      </div>
      <p>
        <Equal aria-hidden />
        {pictures.same}
      </p>
      <p>
        <span>{pictures.reject}</span>
        <span>{pictures.approve}</span>
      </p>
    </div>
  );
}

function Guide() {
  const { lang, t } = useI18n();
  const label = homeCopy[lang].guide;
  return (
    <a
      className="market-guide"
      href={GUIDE_URL}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`${label} · ${t("download.demo.youtube")}`}
    >
      <svg viewBox="0 0 32 32" fill="none" aria-hidden="true">
        <circle cx="16" cy="16" r="14" stroke="currentColor" strokeWidth="2.2" />
        <path d="M12.5 9.75 23 16l-10.5 6.25Z" fill="currentColor" />
      </svg>
      {label}
    </a>
  );
}

/** One person owes you, and you owe the other. */
function Slips() {
  const { lang } = useI18n();
  const [first, second] = homeCopy[lang].doors.personal.slips;
  return (
    <>
      <span className="home-slip money-paper" data-side="collect">
        {first}
        <bdi dir="ltr">+2,000</bdi>
      </span>
      <span className="home-slip money-paper" data-side="pay">
        {second}
        <bdi dir="ltr">−760</bdi>
      </span>
    </>
  );
}

function Doors() {
  const { lang } = useI18n();
  const { title, ...doors } = homeCopy[lang].doors;
  return (
    <section className="landing-section" id="for-you">
      <h2 className="market-title">{title}</h2>
      <div className="home-doors">
        {(["personal", "inventory", "hawala"] as const).map((page) => (
          <Link key={page} to={"/" + page} className={`home-door home-door-${page}`}>
            <span className="home-door-picture" aria-hidden>
              {page === "personal" && <Slips />}
            </span>
            <strong>
              {doors[page].title}
              <ArrowUpRight className="rtl:-scale-x-100" aria-hidden />
            </strong>
            <span>{doors[page].body}</span>
          </Link>
        ))}
      </div>
    </section>
  );
}

export function HomeLanding({ fromGoldBanner }: { fromGoldBanner: boolean }) {
  const { lang } = useI18n();
  const { title, ask, gains, steps, closing } = homeCopy[lang];
  return (
    <Landing page="home" ask={ask}>
      <LandingHero page="home" title={title} second={<Guide />}>
        <CornerShop />
      </LandingHero>
      <Gains
        {...gains}
        pictures={[
          <ShopsPicture key="shops" />,
          <FamilyPicture key="family" />,
          <SamePicture key="same" />,
        ]}
      />
      <Steps {...steps}>
        <div className="landing-more">
          <Guide />
        </div>
      </Steps>
      <Doors />
      <ShopFeatures />
      <Pricing fromGoldBanner={fromGoldBanner} />
      <Closing page="home" {...closing} ask={ask} />
    </Landing>
  );
}
