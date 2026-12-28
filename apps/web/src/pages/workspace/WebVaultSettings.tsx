import { ChevronDown } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { WorkspaceToolDialog } from "./WorkspaceToolDialog";
import "./WebVaultSettings.css";
import { useI18n } from "../../lib/i18n";
import { webCustomerNumbersAvailable } from "../../lib/web-customer-numbers";
import { customerNumberCopy } from "../../lib/mobile-domain";
import { WebApiError } from "../../lib/web-auth";
import { canManageBills, type WebBillSettingsUpdate } from "../../lib/web-bill-settings";
import type { WebLedger } from "../../lib/web-ledger";
import { inventoryGrantsForRole, type InventoryGrant } from "../../lib/web-inventory-access";
import { canActInWebBook, limitedWebBook } from "../../lib/web-visibility";
import { BillSettings } from "./BillSettings";
import { eventTime } from "./model";
import { transactionsCopy } from "./transactions-copy";
import {
  canReadWebVaultAudit,
  canRenameWebVault,
  getWebVaultAudit,
  type WebVaultSettingsBook,
} from "../../lib/web-vault-settings";

const copy = {
  en: {
    title: "Kaata settings",
    name: "Kaata name",
    yourRole: "Your role",
    members: "Members",
    accessDetails: "How member access works",
    gold: "Kaata Gold",
    noMembers: "Member details are unavailable.",
    accessHint:
      "Daybook access includes cash, bills, income and expenses, and hawalas. Each member’s role determines what they can change.",
    accessFailed: "Couldn’t confirm this permission. Refresh and try again.",
    inventory: "Inventory access",
    inventoryHint:
      "Choose who can view stock, use existing products, or manage inventory. Stock changes require the member’s own Kaata Gold plan.",
    inventoryGrants: {
      legacy: "Previous access",
      hidden: "No access",
      view: "View only",
      use: "Use products",
      manage: "Manage inventory",
    },
    unnamed: "Kaata member",
    roles: {
      owner: "Owner",
      manager: "Manager",
      editor: "Editor",
      clerk: "Clerk",
      viewer: "Viewer",
    },
    save: "Save name",
    saving: "Saving…",
    saved: "Name saved.",
    stale: "The name changed on another device. Load the latest name before saving.",
    reload: "Load latest name",
    renameError: "The name could not be saved. Try again.",
    close: "Close",
    activity: "Team activity",
    general: "General",
    scopedActivity: "Shows activity involving your account.",
    emptyActivity: "No activity to show.",
    loading: "Loading activity…",
    older: "Load older activity",
    activityError: "Activity could not be loaded.",
    activityUnavailable: "Activity is unavailable for this kaata.",
    offline: "Connect to the internet to load activity.",
    retry: "Try again",
    otherActivity: "Kaata activity",
    actions: {
      vault_settings_updated: "Settings changed",
      vault_archived: "Kaata deleted",
      vault_unarchived: "Kaata restored",
      role_changed: "Role changed",
      invite_issued: "Invitation sent",
      invite_accepted: "Invitation accepted",
      invite_declined: "Invitation declined",
      member_revoked: "Member removed",
      member_left: "Member left",
      transfer_completed: "Ownership transferred",
      ownership_transferred: "Ownership transferred",
      credit_permission_changed: "Credit permission changed",
      transaction_permission_changed: "Daybook access changed",
      inventory_access_changed: "Inventory access changed",
    },
  },
  fa: {
    title: "تنظیمات کاتا",
    name: "نام کاتا",
    yourRole: "نقش شما",
    members: "اعضا",
    accessDetails: "راهنمای دسترسی اعضا",
    gold: "کاتا گولد",
    noMembers: "جزئیات اعضا در دسترس نیست.",
    accessHint:
      "دسترسی به روزنامچه شامل دفتر نقدی، بل‌ها، دخل و خرچ و حواله‌ها است. صلاحیت تغییرات به نقش هر عضو بستگی دارد.",
    accessFailed: "تغییر دسترسی تأیید نشد. صفحه را تازه کنید و دوباره کوشش کنید.",
    inventory: "دسترسی به موجودی",
    inventoryHint:
      "انتخاب کنید چه کسی موجودی را ببیند، از اجناس استفاده کند یا موجودی را مدیریت کند. تغییر موجودی به اشتراک کاتا گولد خود عضو نیاز دارد.",
    inventoryGrants: {
      legacy: "دسترسی قبلی",
      hidden: "بدون دسترسی",
      view: "فقط مشاهده",
      use: "استفاده از اجناس",
      manage: "مدیریت موجودی",
    },
    unnamed: "عضو کاتا",
    roles: {
      owner: "مالک",
      manager: "مدیر",
      editor: "ویرایشگر",
      clerk: "ثبت‌کننده",
      viewer: "بیننده",
    },
    save: "ذخیره نام",
    saving: "در حال ذخیره…",
    saved: "نام ذخیره شد.",
    stale: "نام در دستگاه دیگری تغییر کرده است. پیش از ذخیره، نام تازه را بار کنید.",
    reload: "بارگذاری نام تازه",
    renameError: "نام ذخیره نشد. دوباره کوشش کنید.",
    close: "بستن",
    activity: "فعالیت اعضا",
    general: "عمومی",
    scopedActivity: "فعالیت‌های مربوط به حساب شما را نشان می‌دهد.",
    emptyActivity: "فعالیتی برای نمایش وجود ندارد.",
    loading: "در حال بارگذاری فعالیت…",
    older: "بارگذاری فعالیت‌های قبلی",
    activityError: "فعالیت بارگذاری نشد.",
    activityUnavailable: "فعالیت این کاتا در دسترس نیست.",
    offline: "برای بارگذاری فعالیت به اینترنت وصل شوید.",
    retry: "دوباره کوشش کنید",
    otherActivity: "فعالیت کاتا",
    actions: {
      vault_settings_updated: "تنظیمات تغییر کرد",
      vault_archived: "کاتا حذف شد",
      vault_unarchived: "کاتا بازیابی شد",
      role_changed: "نقش تغییر کرد",
      invite_issued: "دعوت ارسال شد",
      invite_accepted: "دعوت پذیرفته شد",
      invite_declined: "دعوت رد شد",
      member_revoked: "عضو حذف شد",
      member_left: "عضو خارج شد",
      transfer_completed: "مالکیت منتقل شد",
      ownership_transferred: "مالکیت منتقل شد",
      credit_permission_changed: "اجازهٔ نسیه تغییر کرد",
      transaction_permission_changed: "دسترسی به روزنامچه تغییر کرد",
      inventory_access_changed: "دسترسی به موجودی تغییر کرد",
    },
  },
  ps: {
    title: "د کاټې تنظیمات",
    name: "د کاټې نوم",
    yourRole: "ستاسو رول",
    members: "غړي",
    accessDetails: "د غړو د لاسرسي لارښود",
    gold: "کاټه ګولډ",
    noMembers: "د غړو معلومات نشته.",
    accessHint:
      "ورځني دفتر ته لاسرسی د نغدو، بېلونو، عاید، لګښتونو او حوالو د لیدلو اجازه ورکوي. د هر غړي رول د هغه د بدلونونو واک ټاکي.",
    accessFailed: "د لاسرسي بدلون تایید نه شو. پاڼه تازه کړئ او بیا هڅه وکړئ.",
    inventory: "زېرمو ته لاسرسی",
    inventoryHint:
      "وټاکئ چې څوک زېرمه لیدلی شي، توکي کارولی شي او یا یې اداره کولی شي. د زېرمې بدلون د غړي خپل کاټه ګولډ ګډون ته اړتیا لري.",
    inventoryGrants: {
      legacy: "مخکینی لاسرسی",
      hidden: "لاسرسی نشته",
      view: "یوازې کتل",
      use: "د توکو کارول",
      manage: "د زېرمې اداره",
    },
    unnamed: "د کاټې غړی",
    roles: {
      owner: "مالک",
      manager: "مدیر",
      editor: "سموونکی",
      clerk: "ثبتوونکی",
      viewer: "کتونکی",
    },
    save: "نوم خوندي کړئ",
    saving: "خوندي کېږي…",
    saved: "نوم خوندي شو.",
    stale: "نوم په بله وسیله بدل شوی. له خوندي کولو مخکې نوی نوم راواخلئ.",
    reload: "نوی نوم راواخلئ",
    renameError: "نوم خوندي نه شو. بیا هڅه وکړئ.",
    close: "تړل",
    activity: "د غړو فعالیت",
    general: "عمومي",
    scopedActivity: "ستاسو له حساب سره اړوند فعالیتونه ښکاره کوي.",
    emptyActivity: "د ښودلو لپاره فعالیت نشته.",
    loading: "فعالیت رااخیستل کېږي…",
    older: "پخوانی فعالیت راواخلئ",
    activityError: "فعالیت راوانه اخیستل شو.",
    activityUnavailable: "د دې کاټې فعالیت نشته.",
    offline: "د فعالیت لیدلو لپاره له انټرنېټ سره وصل شئ.",
    retry: "بیا هڅه وکړئ",
    otherActivity: "د کاټې فعالیت",
    actions: {
      vault_settings_updated: "تنظیمات بدل شول",
      vault_archived: "کاټه ړنګه شوه",
      vault_unarchived: "کاټه بېرته راوګرځول شوه",
      role_changed: "رول بدل شو",
      invite_issued: "بلنه ولېږل شوه",
      invite_accepted: "بلنه ومنل شوه",
      invite_declined: "بلنه رد شوه",
      member_revoked: "غړی لرې شو",
      member_left: "غړی ووت",
      transfer_completed: "مالکیت ولېږدول شو",
      ownership_transferred: "مالکیت ولېږدول شو",
      credit_permission_changed: "د پور اجازه بدله شوه",
      transaction_permission_changed: "ورځني دفتر ته لاسرسی بدل شو",
      inventory_access_changed: "زېرمو ته لاسرسی بدل شو",
    },
  },
};

export type VaultSettingsSection = "general" | "members" | "bills" | "activity";

export function vaultSettingsSections(
  vault: WebVaultSettingsBook,
  ledger: WebLedger,
): VaultSettingsSection[] {
  if (vault.vault_id !== ledger.vault_id || limitedWebBook(ledger)) return [];
  const sections: VaultSettingsSection[] = ["general", "members"];
  if (canManageBills(ledger)) sections.push("bills");
  if (canReadWebVaultAudit(vault.role)) sections.push("activity");
  return sections;
}

export function WebVaultSettings({
  vault,
  ledger,
  online,
  section,
  onSaveBills,
  onAutoNumbers,
  onTransactionAccess,
  onInventoryAccess,
  onClose,
  onRename,
}: {
  vault: WebVaultSettingsBook;
  ledger: WebLedger;
  online: boolean;
  section?: VaultSettingsSection;
  onSaveBills?: (value: WebBillSettingsUpdate) => Promise<void>;
  onAutoNumbers?: (enabled: boolean) => Promise<void>;
  onTransactionAccess?: (accountID: string, allowed: boolean) => Promise<void>;
  onInventoryAccess?: (accountID: string, access: InventoryGrant) => Promise<void>;
  onClose?: () => void;
  onRename: (name: string, expectedName: string) => Promise<void>;
}) {
  const { lang } = useI18n();
  const c = copy[lang];
  const submitting = useRef(false);
  const [draft, setDraft] = useState<{ base: string; name: string } | null>(null);
  const [notice, setNotice] = useState<"saved" | "stale" | "renameError" | null>(null);
  const [saving, setSaving] = useState<"name" | "bills" | "access" | "numbers" | null>(null);
  const [numberNotice, setNumberNotice] = useState<"autoOn" | "autoOff" | "autoFailed" | null>(null);
  const numbers = customerNumberCopy[lang];
  const [accessFailed, setAccessFailed] = useState(false);
  const busy = saving !== null;
  const [dialogSection, setDialogSection] = useState<"general" | "members" | "activity">("general");
  const inline = section !== undefined;
  const canRename = canRenameWebVault(vault) && canActInWebBook(ledger, "vault.settings");
  const canReadAudit = canReadWebVaultAudit(vault.role);
  const stale = notice === "stale" || (draft !== null && draft.base !== vault.name);
  const name = draft?.name.trim() ?? vault.name;
  const canSave = canRename && online && !busy && !stale && !!name && name !== vault.name;
  const members = Array.isArray(vault.members) ? vault.members : [];
  const manageAccess =
    vault.role === "owner" && vault.archived_at_ms == null && onTransactionAccess;
  const manageInventory =
    vault.role === "owner" && vault.archived_at_ms == null && onInventoryAccess;
  const explainDaybook = manageAccess && members.some((member) => member.role !== "owner");
  const explainInventory =
    manageInventory &&
    members.some((member) => member.role !== "owner" && member.inventory_access !== undefined);
  const accessNotes = (
    <>
      {explainDaybook && <p className="workspace-dialog-description mt-2">{c.accessHint}</p>}
      {explainInventory && <p className="workspace-dialog-description mt-2">{c.inventoryHint}</p>}
    </>
  );

  const hasBills = canManageBills(ledger);
  const hasGeneral = canRename || hasBills;
  const sections = inline ? vaultSettingsSections(vault, ledger) : [];
  const active = inline
    ? sections.includes(section)
      ? section
      : sections[0]
    : (dialogSection === "general" && !hasGeneral) ||
        (dialogSection === "activity" && !canReadAudit)
      ? "members"
      : dialogSection;
  if (!active) return null;

  const content = (
    <>
      {!inline && (hasGeneral || canReadAudit) && (
        <div className="vault-settings-sections" role="group" aria-label={c.title}>
          {(["general", "members", "activity"] as const).map((key) =>
            (key === "general" && !hasGeneral) || (key === "activity" && !canReadAudit) ? null : (
              <button
                key={key}
                type="button"
                aria-pressed={active === key}
                disabled={busy}
                onClick={() => setDialogSection(key)}
              >
                {c[key]}
              </button>
            ),
          )}
        </div>
      )}
      {/* Keep both forms mounted when checking team permissions mid-edit. */}
      <div className={inline ? "settings-card-stack" : undefined} hidden={active !== "general"}>
        {canRename && (
          <form
            className={inline ? "settings-card" : "vault-settings-name"}
            onSubmit={async (event) => {
              event.preventDefault();
              if (!canSave || !draft || submitting.current) return;
              submitting.current = true;
              setSaving("name");
              setNotice(null);
              try {
                await onRename(name, draft.base);
                setDraft(null);
                setNotice("saved");
              } catch (error) {
                setNotice(
                  error instanceof Error && "code" in error && error.code === "vault_name_changed"
                    ? "stale"
                    : "renameError",
                );
              } finally {
                submitting.current = false;
                setSaving(null);
              }
            }}
          >
            <label className={inline ? "settings-card-body vault-settings-name-field" : undefined}>
              {c.name}
              <input
                value={draft?.name ?? vault.name}
                disabled={busy || !online}
                dir="auto"
                required
                maxLength={120}
                onChange={(event) => {
                  const next = event.currentTarget.value;
                  setDraft((current) => ({ base: current?.base ?? vault.name, name: next }));
                  if (notice !== "stale") setNotice(null);
                }}
              />
            </label>
            <div
              className={inline ? "settings-card-footer vault-settings-name-footer" : "contents"}
            >
              {stale ? (
                <>
                  <p role="alert" className="workspace-form-error">
                    {c.stale}
                  </p>
                  <button
                    type="button"
                    className="workspace-inline-link justify-self-start"
                    onClick={() => {
                      setDraft(null);
                      setNotice(null);
                    }}
                  >
                    {c.reload}
                  </button>
                </>
              ) : (
                <>
                  {notice === "renameError" && (
                    <p role="alert" className="workspace-form-error">
                      {c.renameError}
                    </p>
                  )}
                  {notice === "saved" && (
                    <p role="status" className="workspace-dialog-description">
                      {c.saved}
                    </p>
                  )}
                  <button
                    type="submit"
                    className="workspace-button primary justify-self-end"
                    disabled={!canSave}
                  >
                    {saving === "name" ? c.saving : c.save}
                  </button>
                </>
              )}
            </div>
          </form>
        )}
        {inline && !canRename && (
          <section className="settings-card">
            <div className="settings-card-body">
              <h2>{c.name}</h2>
              <p>
                <bdi>{vault.name}</bdi>
              </p>
            </div>
          </section>
        )}
        {vault.vault_id === ledger.vault_id && webCustomerNumbersAvailable(ledger) &&
          canActInWebBook(ledger, "vault.settings") && (
            <section className="settings-card">
              <div className="settings-card-body">
                <label className="settings-switch">
                  <span>
                    <span className="vault-settings-field-title">{numbers.autoLabel}</span>
                    <small>{numbers.autoHint}</small>
                  </span>
                  <input
                    type="checkbox"
                    role="switch"
                    className="workspace-switch"
                    checked={!!ledger.auto_customer_numbers}
                    disabled={busy || !onAutoNumbers}
                    onChange={async (event) => {
                      if (!onAutoNumbers || submitting.current) return;
                      const enabled = event.target.checked;
                      submitting.current = true;
                      setSaving("numbers");
                      setNumberNotice(null);
                      try {
                        await onAutoNumbers(enabled);
                        setNumberNotice(enabled ? "autoOn" : "autoOff");
                      } catch {
                        setNumberNotice("autoFailed");
                      } finally {
                        submitting.current = false;
                        setSaving(null);
                      }
                    }}
                  />
                </label>
                {numberNotice && (
                  <p role={numberNotice === "autoFailed" ? "alert" : "status"}>
                    {numbers[numberNotice]}
                  </p>
                )}
              </div>
            </section>
          )}
      </div>
      {hasBills && (
        <div hidden={active !== (inline ? "bills" : "general")}>
          <BillSettings
            ledger={ledger}
            inline={inline}
            disabled={busy || !online || !onSaveBills}
            saving={saving === "bills"}
            onSave={async (value) => {
              if (!onSaveBills || submitting.current) throw new Error("Save unavailable");
              submitting.current = true;
              setSaving("bills");
              try {
                await onSaveBills(value);
              } finally {
                submitting.current = false;
                setSaving(null);
              }
            }}
          />
        </div>
      )}
      <section
        className={inline ? "settings-card" : undefined}
        hidden={active !== "members"}
        aria-label={c.members}
      >
        <div className={inline ? "settings-card-body" : undefined}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">
              {c.members}{" "}
              <span className="font-normal text-muted-foreground">
                {new Intl.NumberFormat(lang).format(vault.members_count)}
              </span>
            </h2>
            <span className="workspace-dialog-description">
              {c.yourRole} · {c.roles[vault.role]}
            </span>
          </div>
          {inline && (explainDaybook || explainInventory) ? (
            <details className="settings-more">
              <summary>{c.accessDetails}</summary>
              {accessNotes}
            </details>
          ) : (
            accessNotes
          )}
          {accessFailed && (
            <p className="workspace-form-error" role="alert">
              {c.accessFailed}
            </p>
          )}
          {inline && saving === "access" && (
            <p role="status" className="workspace-dialog-description">
              {c.saving}
            </p>
          )}
          {members.length ? (
            <ul className="vault-settings-members">
              {members.map((member) => (
                <li key={member.account_id} className="vault-settings-member">
                  <div className="vault-settings-member-overview min-w-0 break-words">
                    <div className="vault-settings-member-identity">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        {member.is_gold === true && (
                          <span
                            role="img"
                            aria-label={c.gold}
                            className="vault-settings-gold"
                            title={c.gold}
                          >
                            {c.gold}
                          </span>
                        )}
                        <bdi className="font-medium">{member.name?.trim() || c.unnamed}</bdi>
                      </div>
                      {member.email && (
                        <div className="text-xs text-[color:var(--neutral-600)]">
                          <bdi dir="ltr">{member.email}</bdi>
                        </div>
                      )}
                    </div>
                    {member.role !== "owner" &&
                      (manageAccess ||
                        (manageInventory && member.inventory_access !== undefined)) && (
                        <div className="vault-settings-member-permissions">
                          {manageAccess && (
                            <label className="vault-settings-control">
                              {transactionsCopy[lang].title}
                              <input
                                type="checkbox"
                                role="switch"
                                className="workspace-switch"
                                aria-label={`${transactionsCopy[lang].title} · ${member.name || member.email || c.unnamed}`}
                                checked={member.can_access_transactions === true}
                                disabled={busy || !online}
                                onChange={async (event) => {
                                  if (submitting.current) return;
                                  submitting.current = true;
                                  setSaving("access");
                                  setAccessFailed(false);
                                  try {
                                    await manageAccess(member.account_id, event.target.checked);
                                  } catch {
                                    setAccessFailed(true);
                                  } finally {
                                    submitting.current = false;
                                    setSaving(null);
                                  }
                                }}
                              />
                            </label>
                          )}
                          {manageInventory && member.inventory_access !== undefined && (
                            <label className="vault-settings-control">
                              {c.inventory}
                              <span className="workspace-select">
                                <select
                                  aria-label={`${c.inventory} · ${member.name || member.email || c.unnamed}`}
                                  value={member.inventory_access}
                                  disabled={busy || !online}
                                  onChange={async (event) => {
                                    const grant = inventoryGrantsForRole(member.role).find(
                                      (option) => option === event.currentTarget.value,
                                    );
                                    if (!grant || submitting.current) return;
                                    submitting.current = true;
                                    setSaving("access");
                                    setAccessFailed(false);
                                    try {
                                      await manageInventory(member.account_id, grant);
                                    } catch {
                                      setAccessFailed(true);
                                    } finally {
                                      submitting.current = false;
                                      setSaving(null);
                                    }
                                  }}
                                >
                                  {member.inventory_access === "legacy" && (
                                    <option value="legacy" disabled>
                                      {c.inventoryGrants.legacy}
                                    </option>
                                  )}
                                  {inventoryGrantsForRole(member.role).map((grant) => (
                                    <option key={grant} value={grant}>
                                      {c.inventoryGrants[grant]}
                                    </option>
                                  ))}
                                </select>
                                <ChevronDown aria-hidden="true" />
                              </span>
                            </label>
                          )}
                        </div>
                      )}
                  </div>
                  <span className="vault-settings-role">{c.roles[member.role]}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="workspace-dialog-description mt-2">{c.noMembers}</p>
          )}
        </div>
      </section>
      {canReadAudit && active === "activity" && (
        <section className={inline ? "settings-card" : undefined} aria-label={c.activity}>
          <div className={inline ? "settings-card-body" : undefined}>
            {inline && <h2>{c.activity}</h2>}
            <VaultAudit
              key={`${vault.vault_id}:${vault.role}:${vault.name}`}
              vault={vault}
              online={online}
            />
          </div>
        </section>
      )}
    </>
  );
  return inline ? (
    <div className="vault-settings vault-settings-inline">{content}</div>
  ) : (
    <WorkspaceToolDialog
      className="vault-settings"
      title={c.title}
      subject={vault.name}
      closeLabel={c.close}
      busy={busy}
      onClose={() => {
        if (!submitting.current) onClose?.();
      }}
    >
      {content}
    </WorkspaceToolDialog>
  );
}

function VaultAudit({ vault, online }: { vault: WebVaultSettingsBook; online: boolean }) {
  const { lang } = useI18n();
  const c = copy[lang];
  const [entries, setEntries] = useState<Awaited<ReturnType<typeof getWebVaultAudit>>["entries"]>(
    [],
  );
  const [nextCursor, setNextCursor] = useState<number | null>(null);
  const [request, setRequest] = useState<{ cursor: number | null } | null>({ cursor: null });
  const [failure, setFailure] = useState<{ cursor: number | null; denied: boolean } | null>(null);

  useEffect(() => {
    if (!online || !request) return;
    const controller = new AbortController();
    void getWebVaultAudit(vault.vault_id, request.cursor, controller.signal).then(
      (page) => {
        if (controller.signal.aborted) return;
        setEntries((previous) =>
          request.cursor === null ? page.entries : [...previous, ...page.entries],
        );
        setNextCursor(page.has_more ? page.next_since_id : null);
        setFailure(null);
        setRequest(null);
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        const denied = error instanceof WebApiError && [401, 403, 404, 410].includes(error.status);
        if (denied) {
          setEntries([]);
          setNextCursor(null);
        }
        setFailure({ cursor: request.cursor, denied });
        setRequest(null);
      },
    );
    return () => controller.abort();
  }, [online, request, vault.vault_id]);

  return (
    <div className="mt-2">
      {vault.role !== "owner" && <p className="workspace-dialog-description">{c.scopedActivity}</p>}
      {!!entries.length && (
        <ol className="divide-y divide-border">
          {entries.map((entry) => {
            const actor = Array.isArray(vault.members)
              ? vault.members.find((member) => member.account_id === entry.actor_id)?.name
              : undefined;
            const action = Object.hasOwn(c.actions, entry.kind)
              ? c.actions[entry.kind as keyof typeof c.actions]
              : c.otherActivity;
            return (
              <li key={entry.id} className="py-2 text-sm">
                <p>{action}</p>
                <p className="workspace-dialog-description">
                  {actor && (
                    <>
                      <bdi>{actor}</bdi> ·{" "}
                    </>
                  )}
                  <time dateTime={new Date(entry.occurred_at_ms).toISOString()}>
                    {eventTime(entry.occurred_at_ms, lang)}
                  </time>
                </p>
              </li>
            );
          })}
        </ol>
      )}
      {request && (
        <p role="status" className="workspace-dialog-description">
          {online ? c.loading : c.offline}
        </p>
      )}
      {failure && (
        <div className="grid gap-2">
          <p role="alert" className="workspace-dialog-description">
            {failure.denied ? c.activityUnavailable : c.activityError}
          </p>
          {!failure.denied && (
            <button
              type="button"
              className="workspace-inline-link justify-self-start"
              disabled={!online}
              onClick={() => {
                setRequest({ cursor: failure.cursor });
                setFailure(null);
              }}
            >
              {c.retry}
            </button>
          )}
        </div>
      )}
      {!request && !failure && !entries.length && (
        <p className="workspace-dialog-description">{c.emptyActivity}</p>
      )}
      {!request && !failure && nextCursor !== null && (
        <button
          type="button"
          className="workspace-inline-link mt-2"
          disabled={!online}
          onClick={() => setRequest({ cursor: nextCursor })}
        >
          {c.older}
        </button>
      )}
    </div>
  );
}
