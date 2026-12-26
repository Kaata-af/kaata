import {
  ArrowDown,
  ArrowDownLeft,
  ArrowUp,
  ArrowUpRight,
  Fingerprint,
  Lock,
  NotebookPen,
} from "lucide-react";
import { DemoBar, Sheet, Sum, typing, useExample, type Scene } from "../components/Demo";
import { Ask, Closing, Gains, Landing, LandingHero, Questions, Steps } from "../components/Landing";
import { WhatsAppGlyph } from "../components/WhatsApp";
import { useI18n } from "../lib/i18n";
import { sortBalances, type Entry } from "../lib/personal-example";
import { formatMinorAmount } from "../../../mobile/lib/money";
import { personalCopy } from "./personal-copy";
import "./Personal.css";

type Notebook = {
  view: "write" | "remind";
  entries: readonly Entry[];
  /** How many of them the two sides have counted. */
  counted: number;
};

const sewing: Entry = { id: "sewing", who: "maryam", note: "sewing", gave: true, text: "2,000" };
const groceries: Entry = {
  id: "groceries",
  who: "shop",
  note: "groceries",
  gave: false,
  text: "760",
};
const fare: Entry = { id: "fare", who: "nargis", note: "fare", gave: true, text: "500" };
const back: Entry = { id: "back", who: "maryam", note: "back", gave: false, text: "1,000" };

/** The last entry appears, its amount gets typed, and then it counts. */
function write(before: readonly Entry[], next: Entry): Scene<Notebook> {
  const show = (text: string, counted = before.length): Notebook => ({
    view: "write",
    entries: [...before, { ...next, text }],
    counted,
  });
  const amount = Number(next.text.replace(/,/g, ""));
  return [
    { show: { view: "write", entries: before, counted: before.length }, ms: 700 },
    { show: show(""), ms: 700 },
    ...typing(amount).map((text) => ({ show: show(text), ms: 170 })),
    { show: show(next.text), ms: 500 },
    { show: show(next.text, before.length + 1), ms: 3400 },
  ];
}
const book = [sewing, groceries, fare, back];
const scenes: Scene<Notebook>[] = [
  write([sewing, groceries], fare),
  write([sewing, groceries, fare], back),
  [{ show: { view: "remind", entries: book, counted: book.length }, ms: 5200 }],
];

function NotebookDemo() {
  const { lang } = useI18n();
  const copy = personalCopy[lang].demo;
  const { stage, show, playing, run, scene, settle, change, pick, toggle } = useExample(scenes);
  const { view, entries, counted } = show;
  const { collect, pay } = sortBalances(entries.slice(0, counted));
  const newest = entries[counted - 1]?.who;
  const sum = (side: typeof collect) => side.reduce((total, { minor }) => total + minor, 0);
  const lines = (side: typeof collect) =>
    side.map(({ who, minor }) => ({
      // The line writes itself again when another entry counts.
      id: who + (who === newest ? counted : ""),
      text: copy.short[who],
      minor,
      fresh: who === newest,
    }));
  const edit = (id: string, next: Partial<Entry>) =>
    change((from) => ({
      ...from,
      entries: from.entries.map((entry) => (entry.id === id ? { ...entry, ...next } : entry)),
    }));

  return (
    <section className="demo" id="personal-demo" ref={stage} aria-label={copy.label}>
      <div className="demo-paper note-paper">
        {view === "remind" ? (
          <Reminder minor={collect.find(({ who }) => who === "maryam")?.minor ?? 0} />
        ) : (
          <>
            <div className="demo-row note-title">
              <h2>{copy.book}</h2>
              <NotebookPen aria-hidden />
            </div>
            <ul className="note-rows">
              {/* The last three, like a page that is nearly full. */}
              {entries.slice(-3).map((entry) => (
                <li key={entry.id}>
                  <p>
                    <strong>{copy.people[entry.who]}</strong>
                    <small>{copy.notes[entry.note]}</small>
                  </p>
                  <input
                    dir="ltr"
                    inputMode="decimal"
                    autoComplete="off"
                    maxLength={9}
                    aria-label={`${copy.amount} · ${copy.people[entry.who]}`}
                    value={entry.text}
                    onFocus={({ target }) => {
                      settle();
                      requestAnimationFrame(() => target.select());
                    }}
                    onChange={(event) => edit(entry.id, { text: event.target.value })}
                  />
                  <button
                    type="button"
                    className="note-way"
                    data-side={entry.gave ? "pay" : "collect"}
                    title={copy.flip}
                    onClick={() => edit(entry.id, { gave: !entry.gave })}
                  >
                    {entry.gave ? <ArrowUp aria-hidden /> : <ArrowDown aria-hidden />}
                    {entry.gave ? copy.gave : copy.received}
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
        <DemoBar
          label={copy.label}
          names={copy.scenes}
          scene={scene}
          playing={playing}
          run={run}
          onPick={pick}
          onToggle={toggle}
        />
      </div>
      <Sheet
        place="start"
        side="collect"
        icon={ArrowDownLeft}
        title={copy.collect}
        playing={playing}
        lines={lines(collect)}
        clear={copy.clear}
        total={{ label: copy.total, minor: sum(collect) }}
      />
      <Sheet
        place="end"
        side="pay"
        icon={ArrowUpRight}
        title={copy.pay}
        playing={playing}
        lines={lines(pay)}
        clear={copy.clear}
        total={{ label: copy.total, minor: sum(pay) }}
      />
      <p className="demo-note">{copy.note}</p>
    </section>
  );
}

/** The message Kaata writes, word for word as in the app. */
function Reminder({ minor }: { minor: number }) {
  const { lang } = useI18n();
  const copy = personalCopy[lang].demo;
  const words = { name: copy.short.maryam, me: copy.me, amount: formatMinorAmount(minor) };
  return (
    <div className="note-reminder">
      <div className="demo-row note-title">
        <h2>{copy.reminder}</h2>
        <WhatsAppGlyph />
      </div>
      <div className="note-message">
        {copy.message.map((line) => (
          <p key={line}>{line.replace(/\{(\w+)\}/g, (_, key: keyof typeof words) => words[key])}</p>
        ))}
      </div>
      <p className="note-send">{copy.send}</p>
    </div>
  );
}

function SidesPicture() {
  const { lang } = useI18n();
  const { demo } = personalCopy[lang];
  return (
    <div className="note-sides">
      <div className="money-paper" data-side="collect">
        <span>{demo.collect}</span>
        <strong>
          <Sum minor={250000} />
        </strong>
      </div>
      <div className="money-paper" data-side="pay">
        <span>{demo.pay}</span>
        <strong>
          <Sum minor={76000} />
        </strong>
      </div>
    </div>
  );
}

function MessagePicture() {
  const { lang } = useI18n();
  const { short, me, message } = personalCopy[lang].demo;
  const words = { name: short.maryam, me, amount: "1,000" };
  return (
    <div className="note-message">
      {message.map((line) => (
        <p key={line}>{line.replace(/\{(\w+)\}/g, (_, key: keyof typeof words) => words[key])}</p>
      ))}
    </div>
  );
}

function LockPicture() {
  const { lang } = useI18n();
  const { locked, unlock } = personalCopy[lang].pictures;
  return (
    <div className="note-lock">
      <p>
        <Lock aria-hidden />
        {locked}
      </p>
      <Fingerprint aria-hidden />
      <span>{unlock}</span>
    </div>
  );
}

export function Personal() {
  const { lang } = useI18n();
  const { title, uses, ask, gains, steps, questions, closing } = personalCopy[lang];
  return (
    <Landing page="personal" ask={ask}>
      <LandingHero page="personal" title={title} second={<Ask text={ask} />}>
        <NotebookDemo />
      </LandingHero>
      <Gains
        {...gains}
        pictures={[
          <SidesPicture key="sides" />,
          <MessagePicture key="message" />,
          <LockPicture key="lock" />,
        ]}
      />
      <Steps {...steps}>
        <p className="note-uses">{uses}</p>
      </Steps>
      <Questions questions={questions} />
      <Closing page="personal" {...closing} ask={ask} />
    </Landing>
  );
}
