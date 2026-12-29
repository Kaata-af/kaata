// The words of editing and deleting, written out for this phone: its language,
// calendar, the shop's own names for the two sides, and every value kept in its
// own reading direction. lib/record-view.ts says what to write, this file how.
import { amountInSentence, dateInSentence, phoneQuestionLead, questionLine, sentenceValue } from "./bidi";
import { getCurrencyLabel } from "./currency";
import { editCopy, fillEditCopy, type EditKey } from "./edit-copy";
import { getEntryActionLabels, getEntryActionPreset } from "./entry-action-labels";
import { formatDate, formatTimestamp } from "./format";
import { getLocale, t } from "./i18n";
import { formatMinorAmount } from "./money";
import type {
  CompareLine,
  RecordButton,
  RecordPill,
  RecordQuestion,
  RecordText,
  RecordValue,
  Side,
} from "./record-view";

/** One of the texts. A value put into a sentence keeps its own direction. */
export function editText(key: EditKey, values?: Readonly<Record<string, string | number>>): string {
  if (!values) return editCopy[getLocale()][key];
  return fillEditCopy(
    getLocale(),
    key,
    Object.fromEntries(
      Object.entries(values).map(([name, value]) => [name, sentenceValue(value)]),
    ),
  );
}

/** "5,000 AFN", read from left to right in every language. */
export function amountText(minor: number, currency: string): string {
  return amountInSentence(formatMinorAmount(minor), getCurrencyLabel(currency));
}

/** "I gave", or the words the shop has chosen for it. */
export function sideText(side: Side): string {
  const labels = getEntryActionLabels(getEntryActionPreset());
  return side === "gave" ? labels.outgoing : labels.incoming;
}

export function valueText(value: RecordValue): string {
  if ("text" in value) return value.text;
  if ("money" in value) return amountText(value.money.minor, value.money.currency);
  if ("tally" in value)
    return `${sideText(value.tally.side)} ${amountText(value.tally.minor, value.tally.currency)}`;
  if ("side" in value) return sideText(value.side);
  if ("date" in value) return dateInSentence(formatDate(value.date), getLocale() !== "en");
  if ("moment" in value) return dateInSentence(formatTimestamp(value.moment), getLocale() !== "en");
  return editText(value.word);
}

export function recordText({ key, values }: RecordText): string {
  if (!values) return editText(key);
  const words = Object.fromEntries(
    Object.entries(values).map(([name, value]) => [name, valueText(value)]),
  );
  return editText(key, words);
}

/** The word on a button. "Open bill" without a number that is not known. */
export function actionLabel({ action, values }: RecordButton): string {
  if ((action === "openBill" || action === "openHawala") && !hasNumber(values))
    return editCopy[getLocale()][action].replace("{number}", "").trim();
  return recordText({ key: action, values });
}

function hasNumber(values: RecordButton["values"]): boolean {
  const number = values?.number;
  return !!number && "text" in number && number.text !== "";
}

const pillKeys = {
  corrected: "statusCorrected",
  undone: "statusUndone",
  fix: "statusFix",
  drop: "statusDrop",
  notSent: "statusNotSent",
} as const;

/** The word in the pill of an opened row. */
export function pillText(pill: RecordPill): string {
  switch (pill) {
    case "sending":
    case "pending":
    case "accepted":
    case "recorded":
      return t(`tab.status.${pill}`);
    case "rejected":
      return t("tab.status.disputed");
    default:
      return editText(pillKeys[pill]);
  }
}

/** One line of a comparison, as a screen reader says it. */
export function changeLabel({ field, before, after }: CompareLine): string {
  const say = (value: RecordValue | null) => (value ? valueText(value) : editText("nothing"));
  return editText("a11yChanged", { field: editText(field), old: say(before), new: say(after) });
}

export const sentence = (text: string) => (/[.?!؟…]$/.test(text) ? text : `${text}.`);

export type QuestionText = {
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel: string;
  destructive: boolean;
};

/** The words of a question, ready for ConfirmDialog. */
export function questionText({ title, about, body, confirm, red }: RecordQuestion): QuestionText {
  const rtl = getLocale() !== "en";
  const first = about
    ? phoneQuestionLead(
        [...(about.lead ?? []).map(valueText), valueText({ date: about.date }), about.note],
        rtl,
      )
    : null;
  const rest = body.map((line) => sentence(recordText(line))).join(" ");
  return {
    title: questionLine(recordText(title), rtl),
    description: [first, questionLine(rest, rtl)].filter(Boolean).join("\n"),
    confirmLabel: editText(confirm),
    cancelLabel: editText("keep"),
    destructive: red,
  };
}

// Forms of address that are no name on their own: "Haji owes you" says nothing.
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

/** "Edit, I gave 5,000 AFN": what a screen reader says on a button of the bar. */
export function actionAbout(label: string, about: string): string {
  return `${label}${getLocale() === "en" ? ", " : "، "}${about}`;
}
