// One line of the cash book. A line that came from somewhere else opens in place:
// whether it was cash, where it came from, and the button that leads there. An own
// income, expense or exchange opens its form instead.
import { Ionicons } from "@expo/vector-icons";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Pressable, StyleSheet, Text, View, type ViewInstance } from "react-native";
import { billNumber } from "../lib/bill-book";
import { billBookCopy } from "../lib/bill-book-copy";
import type { CashMovement } from "../lib/cash-book-model";
import { cashCopy } from "../lib/cash-copy";
import { colors } from "../lib/colors";
import { getCurrencyLabel } from "../lib/currency";
import { bringBack, useDeletion } from "../lib/deletions";
import { ltrIsolate, rowDir, textDir, useIsRTL } from "../lib/direction";
import { editText } from "../lib/edit-text";
import { formatTime } from "../lib/format";
import { hawalaCopy } from "../lib/hawala-copy";
import { getLocale } from "../lib/i18n";
import { radius, space, TOUCH_MIN, typography } from "../lib/tokens";
import { transactionCopy } from "../lib/transaction-copy";
import { formatTransactionAmount, needsReview } from "../lib/transaction-view";
import type { DeletedLine } from "../lib/use-deleted-lines";
import { BookLine } from "./BookLine";
import { deletedWord, RecordActions, recordBarButton } from "./RecordActions";

const money = (amount: number | bigint) => ltrIsolate(formatTransactionAmount(amount));

/** The hawala's own number, which the book writes behind its name. */
export const hawalaNumber = (row: CashMovement) => row.name.split("#")[1]?.trim() ?? "";

/** What the line is: "Bill #24", "Expense", "Cash received". */
export function lineLabel(row: CashMovement): string {
  const locale = getLocale();
  if (row.exchange) return cashCopy[locale].exchange;
  if (row.source === "hawala") return `${hawalaCopy[locale].title} #${hawalaNumber(row)}`;
  const { transaction, kind } = row;
  if (transaction?.bill)
    return `${billBookCopy[locale].bill} #${billNumber(row.id, transaction.bill)}`;
  return transaction ? transactionCopy[locale][transaction.kind] : cashCopy[locale][kind];
}

/** Where a tap leads. A line without a page of its own opens in place. */
export const lineOpens = ({ exchange, transaction, canClassify }: CashMovement) =>
  exchange || (transaction && !transaction.bill && !canClassify) ? "form" : "here";

export function CashBookLine({
  row,
  open = false,
  deleted = false,
  onPress,
  onShown,
  details,
}: {
  row: CashMovement;
  open?: boolean;
  /** Just deleted: struck through, with its own last line in `details`. */
  deleted?: boolean;
  onPress?: () => void;
  onShown?: (line: ViewInstance) => void;
  details?: ReactNode;
}) {
  const dir = textDir(useIsRTL());
  const c = cashCopy[getLocale()];
  const incoming = row.kind === "received" || row.kind === "income" || row.kind === "exchangeIn";
  const grey = deleted || row.cash !== true;
  const ink = grey ? colors.textSubtle : incoming ? colors.collectText : colors.payText;
  const label = lineLabel(row);
  const name = row.source === "hawala" ? "" : row.name;
  const question = incoming ? c.receivedQuestion : c.givenQuestion;
  const note = row.cash === null ? question : !row.cash ? c.noncash : name ? label : "";
  const { exchange } = row;
  const counterpart =
    exchange &&
    (incoming
      ? money(exchange.from_minor) + " " + ltrIsolate(getCurrencyLabel(exchange.from_currency))
      : money(exchange.to_minor) + " " + ltrIsolate(getCurrencyLabel(exchange.to_currency)));
  const description = [
    note,
    counterpart,
    row.occurredAt === null ? null : formatTime(row.occurredAt),
  ]
    .filter(Boolean)
    .join("  ");
  return (
    <BookLine
      testID={"cash-line-" + row.source + ":" + row.id}
      opens={deleted ? null : lineOpens(row)}
      open={open && !deleted}
      onPress={onPress}
      onShown={onShown}
      details={details}
    >
      <View
        style={[
          s.glyph,
          { backgroundColor: grey ? colors.bgSubtle : incoming ? colors.collectBg : colors.payBg },
        ]}
      >
        <Ionicons
          name={
            exchange
              ? "swap-horizontal-outline"
              : row.cash === null
                ? "help"
                : row.cash === false
                  ? "remove"
                  : incoming
                    ? "arrow-down"
                    : "arrow-up"
          }
          size={20}
          color={ink}
        />
      </View>
      <View style={s.grow}>
        <Text style={[s.label, dir, deleted && s.strike]} numberOfLines={2}>
          {name || label}
        </Text>
        {!!description && <Text style={[s.note, dir]}>{description}</Text>}
        {!deleted && (row.problem || (row.transaction && needsReview(row.transaction))) && (
          <Text style={[s.note, dir]}>{transactionCopy[getLocale()].review}</Text>
        )}
      </View>
      <Text
        style={[s.amount, { color: ink }, deleted && s.strike]}
        numberOfLines={1}
        adjustsFontSizeToFit
      >
        {ltrIsolate(
          (row.cash ? (incoming ? "+" : "−") : "") + formatTransactionAmount(row.amount),
        )}
      </Text>
    </BookLine>
  );
}

/** "Was it cash?" with both answers beside it. The one that counts is filled. */
export function CashQuestion({
  answer,
  disabled,
  onAnswer,
}: {
  answer: boolean | null;
  disabled: boolean;
  onAnswer: (cash: boolean) => void;
}) {
  const rtl = useIsRTL();
  return (
    <View
      accessibilityRole="radiogroup"
      accessibilityLabel={editText("cashIsCash")}
      style={[s.question, rowDir(rtl)]}
    >
      <Text style={[s.ask, textDir(rtl)]}>{editText("cashIsCash")}</Text>
      {([true, false] as const).map((cash) => {
        const chosen = answer === cash;
        return (
          <Pressable
            key={String(cash)}
            testID={cash ? "cash-yes" : "cash-no"}
            accessibilityRole="radio"
            accessibilityState={{ checked: chosen, disabled }}
            disabled={disabled}
            onPress={() => {
              if (!chosen) onAnswer(cash);
            }}
            style={({ pressed }) => [s.pill, chosen && s.chosen, pressed && s.pressed]}
          >
            <Text style={[s.pillText, chosen && s.chosenText]}>
              {editText(cash ? "cashYes" : "cashNo")}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** The last line of a deleted one: Undo while it works, and the word "Deleted". */
export function DeletedCashBar({ line, onBack }: { line: DeletedLine; onBack: () => void }) {
  const step = useDeletion(line.undo);
  const [busy, setBusy] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const undo = () => {
    if (!line.undo) return;
    setBusy(true);
    void bringBack(line.undo)
      .then((back) => {
        if (back) onBack();
      })
      .finally(() => {
        if (mounted.current) setBusy(false);
      });
  };
  return (
    <RecordActions
      testID="deleted-cash-line"
      start={step === "open" ? recordBarButton({ action: "undo" }, undo, { busy }) : null}
      end={deletedWord()}
    />
  );
}

const s = StyleSheet.create({
  grow: { flex: 1, minWidth: 0 },
  glyph: {
    height: 36,
    width: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
  },
  label: { ...typography.labelBold, color: colors.textDefault },
  note: { ...typography.bodySm, color: colors.textSubtle },
  amount: { ...typography.numRow, color: colors.textDefault, maxWidth: "50%" },
  strike: { textDecorationLine: "line-through", color: colors.textSubtle },
  question: {
    alignItems: "center",
    flexWrap: "wrap",
    gap: space.sm,
    paddingHorizontal: 14,
    paddingBottom: 10,
  },
  ask: { ...typography.label, color: colors.textDefault, flexGrow: 1 },
  pill: {
    minHeight: TOUCH_MIN,
    justifyContent: "center",
    paddingHorizontal: space.lg,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.borderDefault,
    backgroundColor: colors.bgDefault,
  },
  chosen: { backgroundColor: colors.textEmphasis, borderColor: colors.textEmphasis },
  pillText: { ...typography.label, color: colors.textDefault, textAlign: "center" },
  chosenText: { color: colors.textInverted },
  pressed: { opacity: 0.62 },
});
