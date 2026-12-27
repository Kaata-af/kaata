// Deleting and undoing in the stock and the cash book, for every test that opens one
// of their pages or forms: the real words, the real questions, the real buttons.
import type { LocaleCode } from "../i18n";
import type { RecordQuestion } from "../record-view";
import { recordBar } from "./bill-fixture";
import { editWords, plain } from "./edit-words-fixture";
import { compileUI, nodes } from "./ui-fixture";

const questions = new Map<LocaleCode, typeof import("../book-questions")>();

export function bookQuestions(locale: LocaleCode): typeof import("../book-questions") {
  const known = questions.get(locale);
  if (known) return known;
  const made = compileUI("../book-questions", {
    "./edit-text": editWords(locale),
    "./i18n": { getLocale: () => locale },
    "./transaction-copy": require("../transaction-copy"),
    "./transaction-view": require("../transaction-view"),
  }) as typeof import("../book-questions");
  questions.set(locale, made);
  return made;
}

/** What a form or a page of these books imports for its buttons and questions. */
export const bookParts = (locale: LocaleCode) => ({
  "../lib/book-questions": bookQuestions(locale),
  "../lib/edit-text": editWords(locale),
  "./RecordActions": recordBar(locale),
  "./RecordQuestion": { RecordQuestion: "RecordQuestion" },
});

/** The question on the screen as a person reads it, or null. */
export function askedIn(tree: unknown, locale: LocaleCode) {
  const props = nodes(tree).find((node) => node.type === "RecordQuestion")?.props;
  const question = props?.question as RecordQuestion | null | undefined;
  if (!props || !question) return null;
  const words = editWords(locale).questionText(question);
  return {
    question,
    title: plain(words.title),
    text: plain(words.description),
    yes: words.confirmLabel,
    red: words.destructive,
    keep: () => props.onKeep(),
    confirm: () => props.onConfirm(question),
  };
}

/** The real rule from lib/transactions.ts, without the hooks around it. */
export const { canUndoTransaction } = compileUI(
  "../transactions",
  new Proxy({} as Record<string, unknown>, {
    has: () => true,
    get: (_, name) => (name === "./transaction-model" ? require("../transaction-model") : {}),
  }),
) as typeof import("../transactions");
