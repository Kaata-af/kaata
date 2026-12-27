// The one question before something disappears or is sent. Everything in it is
// known before it opens, and nothing in it changes while it is open or while it
// closes. The words come from lib/record-view.ts and lib/edit-copy.ts.
import { useRef, useState } from "react";
import { questionText, type QuestionText } from "../lib/edit-text";
import type { RecordQuestion as Question } from "../lib/record-view";
import { ConfirmDialog } from "./ConfirmDialog";

export function RecordQuestion({
  question,
  onKeep,
  onConfirm,
}: {
  /** null closes it. A new object is a new question. */
  question: Question | null;
  onKeep: () => void;
  /** Gets the question it was asked with, so `undo` is what the person read. */
  onConfirm: (question: Question) => void;
}) {
  const [asked, setAsked] = useState<{ question: Question; words: QuestionText } | null>(() =>
    question ? { question, words: questionText(question) } : null,
  );
  // Two quick taps answer once, also when the first one was on Keep.
  const answered = useRef<Question | null>(null);
  if (question && question !== asked?.question)
    setAsked({ question, words: questionText(question) });
  if (!asked) return null;
  return (
    <ConfirmDialog
      visible={!!question}
      {...asked.words}
      guarded
      onCancel={() => {
        answered.current = question;
        onKeep();
      }}
      onConfirm={() => {
        if (!question || answered.current === question) return;
        answered.current = question;
        onConfirm(question);
      }}
    />
  );
}
