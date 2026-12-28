// Activity is read by the whole team. Only display known fields of known events.
import { getCurrencyLabel } from "./currency";
import { isValidCurrencyCode } from "./currency-scope";
import { numberText } from "./customer-number-copy";
import { normalizeCustomerNumber } from "./customer-numbers";
import { customerNumberLabel } from "./customer-reference";
import { bidiIsolate, ltrIsolate } from "./direction";
import { formatAmount } from "./format";
import { getLocale, t } from "./i18n";
import { memberRoleName } from "./members-copy";
import { transactionCopy } from "./transaction-copy";

function roleName(role: unknown): string {
  switch (role) {
    case "owner":
    case "manager":
    case "editor":
    case "clerk":
    case "viewer":
      return memberRoleName(role);
    default:
      return "";
  }
}

/** "#25", or nothing for a text that no kaata gives as a number. */
const givenNumber = (value: unknown) =>
  customerNumberLabel(typeof value === "string" ? normalizeCustomerNumber(value) : null);
const isNumberKey = (key: unknown): boolean =>
  typeof key === "string" && key.startsWith("customer_number:");

export function humanizeKind(kind: string, payload: Record<string, unknown> | null): string {
  switch (kind) {
    // ----- server audit kinds -----
    case "invite_issued":
      return t("auditLog.kind.inviteIssued");
    case "invite_accepted":
      return t("auditLog.kind.inviteAccepted");
    case "role_changed":
      return t("auditLog.kind.roleChanged");
    case "transaction_permission_changed":
      return transactionCopy[getLocale()].accessSaved;
    case "member_revoked":
      return t("auditLog.kind.memberRevoked");
    case "member_left":
      return t("auditLog.kind.memberLeft");
    case "vault_archived":
      return t("auditLog.kind.vaultArchived");
    case "transfer_initiated":
      return t("auditLog.kind.transferInitiated");
    case "transfer_completed":
      return t("auditLog.kind.transferCompleted");
    // ----- local-CA raw event types -----
    case "vault_member_added": {
      const role = roleName(payload?.role);
      return role
        ? t("auditLog.kind.local.addedMemberAs", { role })
        : t("auditLog.kind.local.addedMember");
    }
    case "vault_member_role_changed": {
      const role = roleName(payload?.role);
      return role
        ? t("auditLog.kind.local.roleChangedTo", { role })
        : t("auditLog.kind.roleChanged");
    }
    case "vault_member_removed":
      return t("auditLog.kind.memberRevoked");
    case "vault_settings_updated":
    case "vault_setting_set": {
      const k = payload && typeof payload.key === "string" ? payload.key : "";
      const v = payload && typeof payload.value === "string" ? payload.value : "";
      if (k === "share_bill_links" && !v) return t("vaultSettings.billLinks.saved");
      if (k === "share_bill_links")
        return t(
          v === "false" ? "vaultSettings.billLinks.disabled" : "vaultSettings.billLinks.enabled",
        );
      if (isNumberKey(k)) return numberText(v ? "given" : "cleared");
      if (k === "auto_customer_numbers") return numberText(v === "true" ? "autoOn" : "autoOff");
      if (k === "bill_language") return t("settings.messageLang.changed");
      if (k.startsWith("bill_language:")) return t("vaultSettings.billCustomers.saved");
      if (k === "bill_message_en" || k === "bill_message_fa" || k === "bill_message_ps")
        return t("vaultSettings.billMessage.saved");
      if (k === "currency")
        return isValidCurrencyCode(v)
          ? t("auditLog.kind.local.currencyChangedTo", { value: getCurrencyLabel(v) })
          : t("auditLog.kind.local.currencyChanged");
      if (k === "name")
        return v
          ? t("auditLog.kind.local.renamedTo", { value: bidiIsolate(v) })
          : t("auditLog.kind.local.renamed");
      if (k === "archived_at")
        return v && v.trim() !== ""
          ? t("auditLog.kind.vaultArchived")
          : t("auditLog.kind.vaultUnarchived");
      return t("auditLog.kind.local.settingChanged");
    }
    case "shop_profile_updated":
      return t("auditLog.kind.local.shopProfileUpdated");
    case "entry_created":
      return t("auditLog.kind.local.entryAdded");
    case "entry_amended":
      return t("auditLog.kind.local.entryEdited");
    case "entry_deleted":
      return t("auditLog.kind.local.entryDeleted");
    case "person_added":
      return t("auditLog.kind.local.personAdded");
    case "person_renamed":
      return t("auditLog.kind.local.personRenamed");
    case "person_note_set":
      return t("auditLog.kind.local.personNoteUpdated");
    case "person_default_currency_set":
      return isValidCurrencyCode(payload?.currency)
        ? t("auditLog.kind.local.personDefaultCurrencySet", { code: getCurrencyLabel(payload.currency) })
        : t("auditLog.kind.local.personDefaultCurrencyReset");
    case "person_archived":
      return t("auditLog.kind.local.personArchived");
    case "person_unarchived":
      return t("auditLog.kind.local.personUnarchived");
    default:
      return t("auditLog.title");
  }
}

export function activityDetail(kind: string, p: Record<string, unknown> | null): string {
  if (!p) return "";
  if (kind === "person_added" || kind === "person_renamed")
    return [
      typeof p.name === "string" ? bidiIsolate(p.name) : "",
      kind === "person_added" ? givenNumber(p.customer_number) : "",
    ]
      .filter(Boolean)
      .join(" · ");
  if (kind === "entry_created" || kind === "entry_amended") {
    const fields = kind === "entry_created" ? p : p.changes;
    if (!fields || typeof fields !== "object") return "";
    const { amount_afn, currency, type } = fields as Record<string, unknown>;
    const direction = type === "debt" ? t("export.col.gave")
      : type === "payment" ? t("export.col.received") : "";
    // Older changes may omit the currency. Never infer it from today's selection.
    if (typeof amount_afn !== "number" || !isValidCurrencyCode(currency)) return direction;
    try {
      const money = ltrIsolate(`${formatAmount(amount_afn)} ${getCurrencyLabel(currency)}`);
      return [direction, money].filter(Boolean).join(" ");
    } catch {
      return direction;
    }
  }
  if (kind !== "vault_setting_set" && kind !== "vault_settings_updated") return "";
  if (isNumberKey(p.key)) return givenNumber(p.value);
  // A language identifies the edited template without showing the whole
  // message or an internal setting key in the collapsed activity list.
  if (
    p.key === "bill_language" ||
    (typeof p.key === "string" && p.key.startsWith("bill_language:")) ||
    (typeof p.key === "string" && p.key.startsWith("bill_message_"))
  ) {
    const language = p.key.startsWith("bill_message_")
      ? p.key.slice("bill_message_".length)
      : p.value;
    if (language === "default") return t("vaultSettings.billCustomers.default");
    if (language === "en" || language === "fa" || language === "ps")
      return t(`settings.language.option.${language}`);
    if (language === "auto" || language === "ask")
      return t(`settings.messageLang.option.${language}`);
    return "";
  }
  return "";
}
