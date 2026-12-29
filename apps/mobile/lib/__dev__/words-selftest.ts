// One word for one thing, in the whole app. A person who reads "Archive" on one
// screen and "Remove from list" on the next looks for two different things.
// edit-delete-spec.md, section 10.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { pdfCopy } from "../export/pdf-copy";
import { billBookCopy } from "../bill-book-copy";
import { editCopy, fillEditCopy, type EditKey } from "../edit-copy";
import { hawalaCopy } from "../hawala-copy";
import type { LocaleCode, t } from "../i18n";
import { liveLinkCopy } from "../live-link-copy";
import { compileUI } from "./ui-fixture";

const locales = ["en", "fa", "ps"] as const;
type StringKey = Parameters<typeof t>[0];
type Rules = Record<LocaleCode, Record<string, string>>;

/** Old spelling, and what stands there now. For all texts of the app. */
const spelling: Rules = {
  en: {},
  fa: {
    پیشین: "قبلی",
    اینترنت: "انترنت",
    تیلفون: "تلفون",
    گوشی: "تلفون",
    تلفن: "تلفون",
    "بیل(?![آ-ی])": "بل",
    لیست: "فهرست",
    "حد اعتبار": "حد قرض",
    کاته: "کاتا",
    // «لغو» beside it is the answer that stays.
    "لغو تغییرات": "نادیده گرفتن تغییرات",
  },
  ps: {
    پېرېدونک: "پېرودونک",
    انټرنټ: "انټرنېټ",
    لیست: "لېست",
    خاوند: "مالک",
    "راکړ[هېو]+ ?ورکړ": "ثبت",
    کاته: "کاټه",
    "کات[اېو]|کاټا": "کاټه",
    "بدلونونه لغوه": "بدلونونه پرېږدئ",
  },
};
/** These words have a second meaning elsewhere, so they are only wrong here. */
const rejected: Rules = {
  en: {
    "\\bvoid": "delete",
    "\\barchive": "remove from list",
    "\\bwithdraw": "take back",
    "\\bdispute": "reject",
    "\\bapprove": "accept",
    "\\bdecline": "reject",
    "\\bdiscard": "delete",
    "\\bentr(y|ies)\\b": "tally",
  },
  fa: { برداشت: "حذف از فهرست", آرشیف: "حذف از فهرست", برنمی‌گرد: "پیدا کرده نمی‌توانید" },
  ps: { آرشیف: "له لېسته لرې کول" },
};

const i18n = compileUI("../i18n", {
  "expo-localization": { getLocales: () => [{ languageCode: "en" }] },
  "./db": { getAppMeta: async () => null },
}) as typeof import("../i18n");
const { membersCopy } = compileUI("../members-copy", {
  "./direction": { bidiIsolate: (text: string) => text },
  "./i18n": i18n,
}) as typeof import("../members-copy");

const { customerNumberCopy } = compileUI("../customer-number-copy", {
  "./bidi": require("../bidi"),
  "./i18n": i18n,
}) as typeof import("../customer-number-copy");

const source = ts.createSourceFile(
  "i18n.ts",
  readFileSync(require.resolve("../i18n"), "utf8"),
  ts.ScriptTarget.Latest,
  true,
);
const keys: StringKey[] = [];
for (const statement of source.statements) {
  if (!ts.isVariableStatement(statement)) continue;
  for (const item of statement.declarationList.declarations) {
    if (item.name.getText(source) !== "en") continue;
    let table = item.initializer!;
    while (ts.isAsExpression(table) || ts.isSatisfiesExpression(table)) table = table.expression;
    assert.ok(ts.isObjectLiteralExpression(table));
    for (const line of table.properties)
      keys.push((line.name as ts.StringLiteral).text as StringKey);
  }
}
assert.ok(keys.length > 2000, "every text of the app is read");

const appCopy = Object.fromEntries(
  locales.map((locale) => [
    locale,
    Object.fromEntries(keys.map((key) => [key, i18n.tIn(locale, key)])),
  ]),
) as Record<LocaleCode, Record<string, string>>;

let texts = 0;
const wrong: string[] = [];
function check(name: string, copy: Record<LocaleCode, Record<string, string>>, rules: Rules[]) {
  for (const locale of locales)
    for (const [key, text] of Object.entries(copy[locale])) {
      texts++;
      for (const rule of rules)
        for (const [bad, good] of Object.entries(rule[locale]))
          if (new RegExp(bad, "i").test(text))
            wrong.push(`${name}, ${locale}, ${key}: "${good}" instead of ${bad}`);
    }
}
check("edit-copy", editCopy, [spelling, rejected]);
check("live-link-copy", liveLinkCopy, [spelling, rejected]);
check("members-copy", membersCopy, [spelling]);
check("customer-number-copy", customerNumberCopy, [spelling, rejected]);
check("bill-book-copy", billBookCopy, [spelling]);
check("hawala-copy", hawalaCopy, [spelling]);
check("i18n", appCopy, [spelling]);
assert.deepEqual(wrong, [], "one spelling in the whole app");

for (const locale of locales) {
  const account = { en: "this account", fa: "این حساب", ps: "دې حساب" }[locale];
  for (const key of ["perspective", "collect", "pay"] as const)
    assert.ok(pdfCopy(locale, key).includes(account), locale + " " + key);
}

// ─── The texts of editing and deleting ──────────────────────────────────────
const editKeys = Object.keys(editCopy.en) as EditKey[];
const values = (text: string) => [...new Set(text.match(/\{\w+\}/g) ?? [])].sort();
for (const locale of locales) {
  assert.deepEqual(Object.keys(editCopy[locale]), editKeys, `${locale}: the same texts`);
  for (const key of editKeys) {
    const text = editCopy[locale][key];
    const where = `${locale}, ${key}`;
    assert.equal(text, text.trim(), where);
    assert.ok(text.length > 1, where);
    assert.deepEqual(values(text), values(editCopy.en[key]), `${where}: the same values`);
    assert.doesNotMatch(text, /[—–]| {2}|\.\.\./, `${where}: no long dash, no double space`);
    if (locale === "fa") assert.doesNotMatch(text, /[يك]/, `${where}: a letter from Arabic`);
    if (locale !== "en") assert.doesNotMatch(text, /[,;?]/, `${where}: a mark from English`);
  }
}
// برگرداندن is Undo and nothing else.
for (const key of editKeys)
  if (editCopy.fa[key].includes("برگرد"))
    assert.match(
      `${key} ${editCopy.en[key]}`,
      /undo|undone|restore/i,
      `${key}: another word than Undo`,
    );
assert.equal(
  fillEditCopy("en", "transferWith", { name: "Karim" }).includes("{"),
  false,
  "a value takes its place",
);
assert.ok(fillEditCopy("en", "transferWith").includes("{name}"), "a missing one is seen in tests");

// The old keys that say the same thing say it with the same words.
const same: Partial<Record<StringKey, EditKey>> = {
  "personEdit.title": "editCustomer",
  "peopleRemoved.title": "removedList",
  "vaultSettings.row.removedPeople": "removedList",
  "peopleRemoved.restoreButton": "bringBack",
  "common.removed": "removed",
  "common.remove.title": "removeTitle",
  "selection.remove": "removeFromList",
  "selection.contactsRemoved": "removedMany",
  "selection.deleteTalliesTitle": "deleteMany",
  "selection.talliesDeleted": "deletedMany",
  "selection.delete": "delete",
  "person.sheet.edit": "edit",
  "person.sheet.delete": "delete",
  "tab.removal.request": "askDelete",
  "tab.removal.approve": "yesDelete",
  "tab.removal.decline": "keep",
};
for (const [key, edit] of Object.entries(same))
  for (const locale of locales)
    assert.equal(appCopy[locale][key], editCopy[locale][edit], `${locale}, ${key} is ${edit}`);

console.log(`words: ${texts} texts, one spelling and one word for one thing ok`);
