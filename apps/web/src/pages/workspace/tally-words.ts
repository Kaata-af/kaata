// The words of editing and deleting, written out for this browser: its language,
// the shop's own names for the two sides, and every value kept in its own reading
// direction. The texts are the phone's (`edit-copy.ts`) and so is what to say
// (`record-view.ts`). This file only says how, like `edit-text.ts` on the phone.
import {
  amountInSentence,
  dateInSentence,
  questionLead,
  sentenceValue,
} from "../../../../mobile/lib/bidi";
import { formatBillDate } from "../../lib/customer-dates";
import { useI18n, type Lang } from "../../lib/i18n";
import {
  editCopy,
  fillEditCopy,
  formatQuantity,
  metalUnitLabel,
  type CompareLine,
  type EditKey,
  type RecordButton,
  type RecordPill,
  type RecordQuestion,
  type RecordText,
  type RecordValue,
  type Side,
  type StockFact,
} from "../../lib/mobile-domain";
import { useWebEntryLabels } from "../../lib/web-entry-action-labels";
import { workspaceCopy } from "./copy";
import { eventTime, money } from "./model";
import { unsentCopy } from "./unsent-copy";

type Values = Readonly<Record<string, string | number>>;

// The phone's sentences speak of "this phone". Here it may be a computer.
const here: Record<Lang, Partial<Record<EditKey, string>>> = {
  en: {
    whySending: "Not sent yet. It goes out when there is internet.",
    whyDeleting: "It will be deleted when there is internet. Until then it stays.",
    deleteLater: "{count} will be deleted when there is internet",
    undoAdjustLater: "Not undone yet. Try again when there is internet.",
    undoLater: "Not saved in the account yet. You can undo it when there is internet.",
    answerOffline: "To answer, you need internet.",
  },
  fa: {
    undoLater: "هنوز در حساب ذخیره نشده است. وقتی انترنت باشد، می‌توانید آن را برگردانید.",
  },
  ps: {
    undoLater: "لا په حساب کې نه دی خوندي شوی. کله چې انټرنېټ وي، بېرته یې ګرځولی شئ.",
  },
};

/** A private tally of a settled account says so too. */
export type TallyMark = RecordPill | "settled";
type Status = Extract<TallyMark, "pending" | "accepted" | "rejected" | "recorded" | "settled">;
// The first three are the phone app's, where they belong to lib/i18n.ts.
const status: Record<Lang, Record<Status, string>> = {
  en: {
    pending: "Pending",
    accepted: "Accepted",
    rejected: "Rejected",
    recorded: "Recorded",
    settled: "Settled",
  },
  fa: {
    pending: "در انتظار",
    accepted: "پذیرفته شده",
    rejected: "رد شده",
    recorded: "ثبت شده",
    settled: "تصفیه‌شده",
  },
  ps: {
    pending: "په تمه",
    accepted: "ومنل شو",
    rejected: "رد شو",
    recorded: "ثبت شوی",
    settled: "تصفیه شوی",
  },
};
const pillKeys = {
  corrected: "statusCorrected",
  undone: "statusUndone",
  fix: "statusFix",
  drop: "statusDrop",
  notSent: "statusNotSent",
} as const;

export type QuestionWords = {
  title: string;
  /** Which tally it is, and then what happens. */
  lines: readonly string[];
  confirm: string;
  keep: string;
  red: boolean;
};

const sentence = (text: string) => (/[.?!؟…]$/.test(text) ? text : `${text}.`);

function makeWords(lang: Lang, labels: { incoming: string; outgoing: string }) {
  const comma = lang === "en" ? ", " : "، ";

  /** One of the texts. A value put into a sentence keeps its own direction. */
  const edit = (key: EditKey, values?: Values): string =>
    here[lang][key]?.replace(/\{(\w+)\}/g, (part, name) =>
      values?.[name] == null ? part : sentenceValue(values[name]),
    ) ??
    fillEditCopy(
      lang,
      key,
      values &&
        Object.fromEntries(
          Object.entries(values).map(([name, value]) => [name, sentenceValue(value)]),
        ),
    );
  /** "5,000 AFN", read from left to right in every language. */
  const amount = (minor: number, currency: string): string =>
    amountInSentence(money(BigInt(minor)), currency && metalUnitLabel(currency, lang));
  /** "I gave", or the words the shop has chosen for it. */
  const side = (which: Side): string => (which === "gave" ? labels.outgoing : labels.incoming);
  const date = (ms: number): string =>
    dateInSentence(formatBillDate(ms, lang, "gregorian"), lang !== "en");

  const value = (part: RecordValue): string => {
    if ("text" in part) return part.text;
    if ("money" in part) return amount(part.money.minor, part.money.currency);
    if ("tally" in part)
      return `${side(part.tally.side)} ${amount(part.tally.minor, part.tally.currency)}`;
    if ("side" in part) return side(part.side);
    if ("date" in part) return date(part.date);
    if ("moment" in part) return dateInSentence(eventTime(part.moment, lang), lang !== "en");
    return edit(part.word);
  };
  const text = ({ key, values }: RecordText): string =>
    edit(
      key,
      values &&
        Object.fromEntries(Object.entries(values).map(([name, part]) => [name, value(part)])),
    );

  return {
    lang,
    edit,
    amount,
    side,
    date,
    value,
    text,
    /** The word on a button. "Open bill" without a number that is not known. */
    action({ action, values }: RecordButton): string {
      const number = values?.number;
      const known = !!number && "text" in number && number.text !== "";
      return (action === "openBill" || action === "openHawala") && !known
        ? editCopy[lang][action].replace("{number}", "").trim()
        : text({ key: action, values });
    },
    /** "Edit, I gave 5,000 AFN": what a screen reader says on a button. */
    about: (label: string, what: string): string => `${label}${comma}${what}`,
    list: (parts: readonly string[]): string => parts.join(comma),
    pill(pill: TallyMark): string {
      if (pill === "sending") return unsentCopy[lang].notSent;
      return pill in pillKeys
        ? edit(pillKeys[pill as keyof typeof pillKeys])
        : status[lang][pill as Status];
    },
    /** One line of a comparison, as a screen reader says it. */
    change({ field, before, after }: CompareLine): string {
      const say = (part: RecordValue | null) => (part ? value(part) : edit("nothing"));
      return edit("a11yChanged", { field: edit(field), old: say(before), new: say(after) });
    },
    /** "2 bag rice", with the unit as it was typed for the product. */
    stock: ({ name, qty_milli, unit }: StockFact): string =>
      sentenceValue([formatQuantity(qty_milli), unit, name].filter(Boolean).join(" ")),
    /** The words of a question. They are written once and never change while it is open. */
    question({ title, about, body, confirm, red }: RecordQuestion): QuestionWords {
      const which = about
        ? questionLead(
            [...(about.lead ?? []).map(value), date(about.date), about.note],
            lang !== "en",
          )
        : "";
      return {
        title: text(title),
        lines: [which, body.map((line) => sentence(text(line))).join(" ")].filter(Boolean),
        confirm: edit(confirm),
        keep: edit("keep"),
        red,
      };
    },
  };
}

export type TallyWords = ReturnType<typeof makeWords>;

const made = new Map<string, TallyWords>();
/** The same object for the same words, so that a row can stay memo. */
export function tallyWords(lang: Lang, labels: { incoming: string; outgoing: string }): TallyWords {
  const key = JSON.stringify([lang, labels.incoming, labels.outgoing]);
  let words = made.get(key);
  if (!words) made.set(key, (words = makeWords(lang, labels)));
  return words;
}

/** Ask once in the list, and hand it to the rows. */
export function useTallyWords(): TallyWords {
  const { lang } = useI18n();
  return tallyWords(lang, useWebEntryLabels(lang, workspaceCopy[lang]));
}

// Forms of address that are no name on their own: "Haji owes you" says nothing.
// The phone has the same list (lib/edit-text.ts), and a test compares them.
const titles = new Set(
  (
    "haji haaji hajji ustad ostad dr doctor mr mrs engineer eng qari mullah mulla mawlawi sayed sayyed said " +
    "mohammad mohammed muhammad abdul khalifa sufi " +
    "حاجی حاجي استاد داکتر دوکتور انجنیر انجینر قاری قاري ملا مولوی مولوي سید سيد محمد عبدال عبد خلیفه خليفه صوفی صوفي بی بي"
  ).split(" "),
);

/** The first name, for sentences on a page that already shows the full one. */
export function shortName(name: string): string {
  const words = name.trim().split(/\s+/);
  let last = 0;
  while (last < words.length - 1 && titles.has(words[last].toLowerCase().replace(/\.$/, "")))
    last++;
  return words.slice(0, last + 1).join(" ");
}
