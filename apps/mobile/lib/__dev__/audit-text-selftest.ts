import assert from "node:assert/strict";
import { getCurrencyUnitForLocale } from "../currency-catalog";
import { formatMoneyAmount } from "../money";
import { compileUI } from "./ui-fixture";

const language = compileUI("../i18n", {
  "expo-localization": { getLocales: () => [{ languageCode: "en" }] },
  "./db": { getAppMeta: async () => null },
}) as typeof import("../i18n");
const direction = {
  ...require("../bidi"),
  bidiIsolate: (value: string) => `\u2068${value}\u2069`,
};
const { activityDetail, humanizeKind } = compileUI("../audit-text", {
  "./currency": { getCurrencyLabel: (code: string) => getCurrencyUnitForLocale(code, language.getLocale()) },
  "./currency-scope": require("../currency-scope"),
  "./direction": direction,
  "./format": { formatAmount: formatMoneyAmount },
  "./i18n": language,
  "./members-copy": compileUI("../members-copy", { "./direction": direction, "./i18n": language }),
  "./transaction-copy": require("../transaction-copy"),
}) as typeof import("../audit-text");

for (const locale of ["fa", "ps", "en"] as const) {
  language.setLocale(locale);
  const fields = {
    relationship_id: "hidden-id",
    type: "debt",
    currency: "AFN",
    amount_afn: 20.05,
    occurred_at_ms: 179832093045,
    note: "private",
  };
  assert.equal(activityDetail("entry_created", fields),
    language.t("export.col.gave") + " " + direction.ltrIsolate("20.05 AFN"));
  const changes = { ...fields, currency: "AUM", type: "payment" };
  assert.equal(activityDetail("entry_amended", { changes }),
    language.t("export.col.received") + " " +
      direction.ltrIsolate("20.05 " + getCurrencyUnitForLocale("AUM", locale)));
  assert.equal(activityDetail("entry_created", { ...fields, amount_afn: 0.001 }), language.t("export.col.gave"));
  assert.equal(activityDetail("person_added", { name: "Rahim Khan", relationship_context: "peer" }),
    direction.bidiIsolate("Rahim Khan"));
  assert.equal(activityDetail("person_note_set", fields), "");
  assert.equal(activityDetail("vault_setting_set", { key: "bill_message_fa", value: "private" }),
    language.t("settings.language.option.fa"));
  assert.equal(humanizeKind("vault_member_added", { role: "clerk" }),
    language.t("auditLog.kind.local.addedMemberAs", { role: language.t("vaultSettings.role.clerk") }));
  assert.equal(humanizeKind("vault_setting_set", { key: "unknown_key" }),
    language.t("auditLog.kind.local.settingChanged"));
  assert.equal(humanizeKind("unknownEvent", fields), language.t("auditLog.title"));
  assert.equal(activityDetail("unknownEvent", fields), "");
}
console.log("PASS activity descriptions in Dari, Pashto and English without internal fields");
