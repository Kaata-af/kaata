import { ArrowDownLeft, ArrowUpRight, BookOpen, Check, Wallet } from "lucide-react";
import {
  AmountField,
  DemoBar,
  Sheet,
  Sum,
  typing,
  useExample,
  type Scene,
  type SheetLine,
} from "../components/Demo";
import { Ask, Closing, Gains, Landing, LandingHero, Questions, Steps } from "../components/Landing";
import { useI18n } from "../lib/i18n";
import {
  sampleHawala,
  sampleHawalas,
  sampleSlip,
  type SampleAmounts,
  type SampleDirection,
} from "../lib/hawala-example";
import { fromTo } from "../../../mobile/lib/from-to";
import { formatMinorAmount } from "../../../mobile/lib/money";
import { counterCopy } from "./hawala-copy";
import "./Hawala.css";

const views = ["sent", "received", "day"] as const;
type Day = Record<SampleDirection, SampleAmounts> & {
  view: (typeof views)[number];
  /** Where today's hawalas have arrived: the till with 1 and 3, the account with 2 and 4. */
  arrived: number;
  /** How many parts of the sum are on the table at the end of the day. */
  counted: number;
  /** Half a number has no commission. */
  typing?: boolean;
};

const { sent, received } = sampleHawalas;
const blank: SampleAmounts = { pays: "", gets: "" };
const opened: Day = { view: "sent", sent: blank, received: blank, arrived: 0, counted: 0 };

function write(from: Day, direction: SampleDirection): Scene<Day> {
  const { pays, gets } = sampleHawalas[direction];
  const base = direction === "sent" ? 0 : 2;
  const show = (amounts: SampleAmounts, arrived = base, typing = false) => ({
    ...from,
    view: direction,
    [direction]: amounts,
    arrived,
    typing,
  });
  const keys = (text: string) => typing(Number(text.replace(/,/g, "")));
  return [
    { show: show(blank), ms: 800 },
    ...keys(pays).map((text) => ({ show: show({ pays: text, gets: "" }, base, true), ms: 130 })),
    { show: show({ pays, gets: "" }), ms: 350 },
    ...keys(gets).map((text) => ({ show: show({ pays, gets: text }, base, true), ms: 130 })),
    { show: show({ pays, gets }), ms: 800 },
    { show: show({ pays, gets }, base + 1), ms: 900 },
    { show: show({ pays, gets }, base + 2), ms: 3000 },
  ];
}
const closed: Day = { ...opened, view: "day", sent, received, arrived: 4 };
const scenes: Scene<Day>[] = [
  write(opened, "sent"),
  write({ ...opened, sent, arrived: 2 }, "received"),
  [
    { show: { ...closed, counted: 1 }, ms: 900 },
    { show: { ...closed, counted: 2 }, ms: 900 },
    { show: { ...closed, counted: 3 }, ms: 900 },
    { show: { ...closed, counted: 4 }, ms: 3800 },
  ],
];

function Counter() {
  const { lang } = useI18n();
  const copy = counterCopy[lang].demo;
  const { stage, show, own, playing, run, scene, settle, change, pick, toggle } =
    useExample(scenes);
  const { view, arrived, counted } = show;
  const results = {
    sent: sampleHawala("sent", show.sent),
    received: sampleHawala("received", show.received),
  };
  // An unfinished hawala is not in the books yet.
  const booked = (direction: SampleDirection, key: "cash" | "account", step: number) =>
    arrived >= step && !results[direction].error ? (results[direction][key] ?? 0) : 0;
  const cash = [booked("sent", "cash", 1), booked("received", "cash", 3)];
  const account = [booked("sent", "account", 2), booked("received", "account", 4)];
  const till = cash[0] + cash[1];
  const balance = account[0] + account[1];
  const line = (id: SampleDirection, text: string, minor: number): SheetLine[] =>
    minor
      ? [{ id, text, minor: Math.abs(minor), sign: minor < 0 ? "−" : "+", fresh: view === id }]
      : [];

  function choose(index: number) {
    const second = show.received.pays || show.received.gets ? show.received : received;
    const wrong = results.sent.error || sampleHawala("received", second).error;
    if (!own || wrong) return pick(index);
    // The visitor's own amounts stay for the rest of the day.
    change((day) => ({
      ...day,
      view: views[index],
      received: second,
      arrived: index ? 4 : 2,
      counted: 4,
    }));
  }

  return (
    <section className="demo" id="hawala-demo" ref={stage} aria-label={copy.label}>
      <div className="demo-paper hawala-paper">
        <div className={view === "day" ? "hawala-view hawala-day" : "hawala-view"}>
          {view === "day" ? (
            <>
              <div className="demo-row">
                <h2>{copy.day}</h2>
                {counted > 3 && (
                  <span className="hawala-closed">
                    <Check aria-hidden />
                    {copy.closed}
                  </span>
                )}
              </div>
              <dl>
                {(
                  [
                    [copy.till, till],
                    [`${balance < 0 ? copy.owe : copy.owed} · ${copy.herat}`, Math.abs(balance)],
                    [
                      copy.commission,
                      (results.sent.commission ?? 0) + (results.received.commission ?? 0),
                    ],
                  ] as const
                ).map(([label, minor], index) => (
                  <div key={index} className="demo-row" data-shown={counted > index || undefined}>
                    <dt>{label}</dt>
                    <dd>
                      <Sum minor={minor} sign={minor < 0 ? "−" : ""} />
                    </dd>
                  </div>
                ))}
              </dl>
              {till > 0 && balance < 0 && <p>{copy.equation}</p>}
            </>
          ) : (
            <Transfer
              direction={view}
              amounts={show[view]}
              result={results[view]}
              typing={!!show.typing}
              playing={playing}
              onStart={settle}
              onChange={(next) => change((day) => ({ ...day, [view]: { ...day[view], ...next } }))}
            />
          )}
        </div>
        <DemoBar
          label={copy.label}
          names={copy.scenes}
          scene={own ? views.indexOf(view) : scene}
          playing={playing}
          run={run}
          onPick={choose}
          onToggle={toggle}
        />
      </div>
      <Sheet
        place="start"
        icon={Wallet}
        title={copy.book}
        playing={playing}
        lines={[
          ...line("sent", copy.sent.who, cash[0]),
          ...line("received", copy.received.who, cash[1]),
        ]}
        total={{ label: copy.till, minor: till }}
      />
      <Sheet
        place="end"
        side={balance > 0 ? "collect" : balance < 0 ? "pay" : undefined}
        icon={BookOpen}
        title={copy.colleague}
        playing={playing}
        lines={[
          ...line("sent", `${copy.hawala} ${sent.number}`, account[0]),
          ...line("received", `${copy.hawala} ${received.number}`, account[1]),
        ]}
        total={{ label: balance > 0 ? copy.owed : copy.owe, minor: Math.abs(balance) }}
      />
      <p className="demo-note">{copy.note}</p>
    </section>
  );
}

function Transfer({
  direction,
  amounts,
  result,
  typing,
  playing,
  onStart,
  onChange,
}: {
  direction: SampleDirection;
  amounts: SampleAmounts;
  result: ReturnType<typeof sampleHawala>;
  typing: boolean;
  /** An empty field is no mistake while the example fills it in. */
  playing: boolean;
  onStart: () => void;
  onChange: (next: Partial<SampleAmounts>) => void;
}) {
  const { lang } = useI18n();
  const copy = counterCopy[lang].demo;
  const route = direction === "sent" ? [copy.kabul, copy.herat] : [copy.herat, copy.kabul];
  const error = playing ? undefined : result.error;
  const field = (key: "pays" | "gets") => ({
    label: copy[direction][key],
    value: amounts[key],
    invalid: error === key || (error === "excess" && key === "gets"),
    describedBy: "hawala-error",
    onStart,
    onChange: (text: string) => onChange({ [key]: text }),
  });
  return (
    <>
      <div className="demo-row">
        <h2>
          {copy.hawala} <bdi dir="ltr">{sampleHawalas[direction].number}</bdi>
        </h2>
        <span className="hawala-route">
          {route[0]}
          <ArrowUpRight aria-hidden />
          {route[1]}
        </span>
      </div>
      <div className="demo-amounts">
        <AmountField icon={ArrowDownLeft} {...field("pays")} />
        <AmountField icon={ArrowUpRight} {...field("gets")} />
      </div>
      <p className="demo-row demo-total">
        <span>{copy.commission}</span>
        <output>
          {result.error || typing ? (
            "—"
          ) : (
            <strong key={result.commission} className="demo-drop">
              <Sum minor={result.commission} />
            </strong>
          )}
        </output>
      </p>
      <p className="hawala-error" id="hawala-error" role="alert">
        {error && copy.errors[error]}
      </p>
    </>
  );
}

function CommissionPicture() {
  const { lang } = useI18n();
  const { demo, pictures } = counterCopy[lang];
  const earned = { sent: sampleHawala("sent", sent), received: sampleHawala("received", received) };
  const total = (earned.sent.commission ?? 0) + (earned.received.commission ?? 0);
  return (
    <div className="gain-card">
      {(["sent", "received"] as const).map((direction) => (
        <p key={direction}>
          <span>
            {demo.hawala} <bdi dir="ltr">{sampleHawalas[direction].number}</bdi>
          </span>
          <bdi dir="ltr">+{formatMinorAmount(earned[direction].commission ?? 0)}</bdi>
        </p>
      ))}
      <p>
        <strong>{pictures.commission}</strong>
        <strong>
          <Sum minor={total} />
        </strong>
      </p>
    </div>
  );
}

function AccountsPicture() {
  const { lang } = useI18n();
  const { accounts, dollar } = counterCopy[lang].pictures;
  const [herat, mazar, dubai] = accounts;
  return (
    <div className="gain-card">
      <p>
        <span>{herat}</span>
        <strong className="gain-pay">
          <Sum minor={1485000} sign="−" />
        </strong>
      </p>
      <p>
        <span>{mazar}</span>
        <strong className="gain-collect">
          <Sum minor={820000} sign="+" />
        </strong>
      </p>
      <p>
        <span>{dubai}</span>
        <strong className="gain-collect">
          <bdi dir="ltr">+1,200</bdi> <small>{dollar}</small>
        </strong>
      </p>
    </div>
  );
}

// The slip a customer takes home is always in Dari, as in the app.
function SlipPicture() {
  const slip = sampleSlip();
  return (
    <div className="gain-card hawala-slip" lang="fa" dir="rtl">
      <p>
        <strong>{slip.title}</strong>
        <bdi dir="ltr">{slip.number}</bdi>
      </p>
      <p className="hawala-payout">
        <span>
          <bdi dir="ltr">{slip.displayAmount}</bdi> {slip.currencyName}
        </span>
      </p>
      <p>
        {fromTo.map(({ party, place, receipt }) => (
          <span key={party}>
            {receipt} · <bdi>{slip[party].name}</bdi> · <bdi>{slip[place]}</bdi>
          </span>
        ))}
      </p>
    </div>
  );
}

export function Hawala() {
  const { lang } = useI18n();
  const { title, ask, gains, steps, questions, closing } = counterCopy[lang];
  return (
    <Landing page="hawala" ask={ask}>
      <LandingHero page="hawala" title={title} second={<Ask text={ask} />}>
        <Counter />
      </LandingHero>
      <Gains
        {...gains}
        pictures={[
          <CommissionPicture key="commission" />,
          <AccountsPicture key="accounts" />,
          <SlipPicture key="slip" />,
        ]}
      />
      <Steps {...steps} />
      <Questions questions={questions} />
      <Closing page="hawala" {...closing} ask={ask} />
    </Landing>
  );
}
