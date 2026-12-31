// Everything here starts with a press by the owner. Kaata itself never sends the list.
import { Linking, Platform } from "react-native";
import { getEffectiveCalendar } from "./calendar";
import { getLocalSelf } from "./db";
import { getAppMetaInTx, getDb } from "./db-tx";
import { readDebtsSince, readMyDebts } from "./debts-after-list";
import { debtsFingerprint, readDebtsAfter } from "./debts-after-model";
import {
  currentDebtsAfter,
  DebtsAfterChanged,
  debtsAfterScope,
  saveDebtsAfter,
} from "./debts-after-store";
import {
  debtsAfterHtml,
  debtsAfterLink,
  debtsAfterMessage,
  type DebtsAfterLetter,
} from "./debts-after-text";
import { toAsciiDigits } from "./digits";
import type { ExportResult } from "./export";
import { getLocale } from "./i18n";
import { formatCalendarDate } from "./jalali";

/** The day in the owner's calendar, with 1 2 3 as in the whole app. */
export const debtsAfterDate = (ms: number) =>
  toAsciiDigits(formatCalendarDate(ms, getLocale(), getEffectiveCalendar()));

/** Who stood on the button when it was pressed. Only that person ever gets the list. */
export type DebtsAfterTo = { scope: string; name: string; phone: string };

function assertSame({ scope, name, phone }: DebtsAfterTo): void {
  const now = currentDebtsAfter();
  if (scope !== debtsAfterScope() || !name || name !== now.name || phone !== now.phone)
    throw new DebtsAfterChanged();
}

/** Everything that goes out. The person and the words come from one row, last, with a
 * read that fails loudly. */
async function readAll(to: DebtsAfterTo) {
  const { debts, waiting } = await readMyDebts();
  const from = (await getLocalSelf())?.name?.trim() ?? "";
  const { name, phone, words } = readDebtsAfter(await getAppMetaInTx(await getDb(), to.scope));
  assertSame(to);
  return { to: { name, phone }, from, debts, waiting, words };
}
type All = Awaited<ReturnType<typeof readAll>>;
/** A tally, a seat in a kaata or a word can change while the letter is made. */
async function assertUnchanged(to: DebtsAfterTo, first: All): Promise<void> {
  if (JSON.stringify(await readAll(to)) !== JSON.stringify(first)) throw new DebtsAfterChanged();
}
const letterOf = (all: All): DebtsAfterLetter => ({
  ...all,
  locale: getLocale(),
  date: debtsAfterDate(Date.now()),
});

/** False when no WhatsApp opened. An error could quote the address with the whole
 * list in it, so it is never logged. */
export async function openDebtsAfterInWhatsApp(to: DebtsAfterTo): Promise<boolean> {
  const all = await readAll(to);
  const text = debtsAfterMessage(letterOf(all));
  await assertUnchanged(to, all);
  try {
    await Linking.openURL(debtsAfterLink(to.phone, text));
  } catch {
    return false;
  }
  const sentList = debtsFingerprint(all.debts);
  await saveDebtsAfter(to.scope, (now) =>
    now.name === to.name && now.phone === to.phone
      ? { ...now, sentAt: Date.now(), sentList }
      : now,
  ).catch(() => undefined);
  return true;
}

export async function saveDebtsAfterPdf(to: DebtsAfterTo): Promise<ExportResult> {
  const [{ renderHtmlPdf, vazirmatnCss }, { exportFileName, saveExportFile }] = await Promise.all([
    import("./export/pdf"),
    import("./export/data"),
  ]);
  const all = await readAll(to);
  const [days, fontCss] = await Promise.all([readDebtsSince(all.debts), vazirmatnCss()]);
  const since = new Map([...days].map(([debt, at]) => [debt, debtsAfterDate(at)] as const));
  // No name in the file name: it can end up in a list of downloads.
  const fileName = exportFileName("debts", Date.now(), "pdf");
  const source = await renderHtmlPdf(
    debtsAfterHtml(letterOf(all), since, {
      fontCss,
      margin: Platform.OS === "ios" ? "0" : "16mm 14mm 18mm",
    }),
    fileName,
  );
  let outcome: ExportResult = null;
  try {
    await assertUnchanged(to, all);
    outcome = await saveExportFile({
      fileName,
      kind: "pdf",
      source,
      assertCurrent: () => assertSame(to),
    });
    return outcome;
  } finally {
    // The page to share still needs the file. Otherwise no copy stays in the cache.
    if (outcome?.via !== "share") {
      try {
        source.delete();
      } catch {
        /* The next one takes its place. */
      }
    }
  }
}
