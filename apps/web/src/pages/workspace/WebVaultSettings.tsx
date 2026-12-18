import { useEffect, useId, useRef, useState } from "react";
import { openWebRouteDialog } from "../../lib/web-route-dialog";
import { useI18n } from "../../lib/i18n";
import { WebApiError } from "../../lib/web-auth";
import { canManageBills, type WebBillSettingsUpdate } from "../../lib/web-bill-settings";
import type { WebLedger } from "../../lib/web-ledger";
import { inventoryGrantsForRole, type InventoryGrant } from "../../lib/web-inventory-access";
import { canActInWebBook } from "../../lib/web-visibility";
import { BillSettings } from "./BillSettings";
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
    gold: "Kaata Gold",
    noMembers: "Member details are unavailable.",
    accessHint:
      "Choose who can see income and expenses. Each member’s role still limits what they can change.",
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
    hideActivity: "Hide team activity",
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
      vault_archived: "Kaata archived",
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
      transaction_permission_changed: "Income and expenses access changed",
      inventory_access_changed: "Inventory access changed",
    },
  },
  fa: {
    title: "تنظیمات کاتا",
    name: "نام کاتا",
    yourRole: "نقش شما",
    members: "اعضا",
    gold: "کاتا گولد",
    noMembers: "جزئیات اعضا در دسترس نیست.",
    accessHint: "انتخاب کنید چه کسی دخل و خرچ را ببیند. صلاحیت تغییرات به نقش هر عضو بستگی دارد.",
    accessFailed: "تغییر دسترسی تأیید نشد. صفحه را تازه کنید و دوباره کوشش کنید.",
    inventory: "دسترسی به موجودی",
    inventoryHint:
      "انتخاب کنید چه کسی موجودی را ببیند، از اجناس استفاده کند یا موجودی را مدیریت کند. تغییر موجودی به اشتراک کاتا گلد خود عضو نیاز دارد.",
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
    hideActivity: "پنهان کردن فعالیت اعضا",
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
      vault_archived: "کاتا بایگانی شد",
      vault_unarchived: "کاتا از بایگانی خارج شد",
      role_changed: "نقش تغییر کرد",
      invite_issued: "دعوت ارسال شد",
      invite_accepted: "دعوت پذیرفته شد",
      invite_declined: "دعوت رد شد",
      member_revoked: "عضو حذف شد",
      member_left: "عضو خارج شد",
      transfer_completed: "مالکیت منتقل شد",
      ownership_transferred: "مالکیت منتقل شد",
      credit_permission_changed: "اجازهٔ نسیه تغییر کرد",
      transaction_permission_changed: "اجازهٔ دسترسی به دخل و خرچ تغییر کرد",
      inventory_access_changed: "دسترسی به موجودی تغییر کرد",
    },
  },
  ps: {
    title: "د کاټې تنظیمات",
    name: "د کاټې نوم",
    yourRole: "ستاسو رول",
    members: "غړي",
    gold: "کاټه ګولډ",
    noMembers: "د غړو معلومات نشته.",
    accessHint: "وټاکئ چې څوک عاید او لګښت لیدلی شي. د هر غړي رول د هغه د بدلونونو واک ټاکي.",
    accessFailed: "د لاسرسي بدلون تایید نه شو. پاڼه تازه کړئ او بیا هڅه وکړئ.",
    inventory: "زېرمو ته لاسرسی",
    inventoryHint:
      "وټاکئ چې څوک زېرمه لیدلی شي، توکي کارولی شي او یا یې اداره کولی شي. د زېرمې بدلون د غړي خپل کاټا ګولډ ګډون ته اړتیا لري.",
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
    hideActivity: "د غړو فعالیت پټ کړئ",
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
      vault_archived: "کاټه ارشیف شوه",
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
      transaction_permission_changed: "د عاید او لګښتونو لاسرسی بدل شو",
      inventory_access_changed: "زېرمو ته لاسرسی بدل شو",
    },
  },
};

export function WebVaultSettings({
  vault,
  ledger,
  online,
  onSaveBills,
  onTransactionAccess,
  onInventoryAccess,
  onClose,
  onRename,
}: {
  vault: WebVaultSettingsBook;
  ledger: WebLedger;
  online: boolean;
  onSaveBills?: (value: WebBillSettingsUpdate) => Promise<void>;
  onTransactionAccess?: (accountID: string, allowed: boolean) => Promise<void>;
  onInventoryAccess?: (accountID: string, access: InventoryGrant) => Promise<void>;
  onClose: () => void;
  onRename: (name: string, expectedName: string) => Promise<void>;
}) {
  const { lang } = useI18n();
  const c = copy[lang];
  const title = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const submitting = useRef(false);
  const [draft, setDraft] = useState<{ base: string; name: string } | null>(null);
  const [notice, setNotice] = useState<"saved" | "stale" | "renameError" | null>(null);
  const [saving, setSaving] = useState<"name" | "bills" | "access" | null>(null);
  const [accessFailed, setAccessFailed] = useState(false);
  const busy = saving !== null;
  const [auditOpen, setAuditOpen] = useState(false);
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

  useEffect(() => {
    if (dialog.current) return openWebRouteDialog(dialog.current);
  }, []);

  return (
    <dialog
      ref={dialog}
      className="workspace-dialog"
      aria-labelledby={title}
      onCancel={(event) => {
        event.preventDefault();
        if (!submitting.current) onClose();
      }}
    >
      <div className="workspace-dialog-heading">
        <h2 id={title}>{c.title}</h2>
        <button
          type="button"
          className="workspace-icon-button"
          aria-label={c.close}
          disabled={busy}
          onClick={onClose}
        >
          ×
        </button>
      </div>
      {canRename ? (
        <form
          className="grid gap-2"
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
          <label>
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
        </form>
      ) : (
        <p className="break-words font-medium">
          <bdi>{vault.name}</bdi>
        </p>
      )}
      {canManageBills(ledger) && (
        <BillSettings
          ledger={ledger}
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
      )}
      <section className="mt-5 border-t border-neutral-200 pt-4" aria-label={c.members}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">
            {c.members}{" "}
            <span className="font-normal text-neutral-500">
              {new Intl.NumberFormat(lang).format(vault.members_count)}
            </span>
          </h3>
          <span className="workspace-dialog-description">
            {c.yourRole} · {c.roles[vault.role]}
          </span>
        </div>
        {manageAccess && members.some((member) => member.role !== "owner") && (
          <p className="workspace-dialog-description mt-2">{c.accessHint}</p>
        )}
        {manageInventory &&
          members.some(
            (member) => member.role !== "owner" && member.inventory_access !== undefined,
          ) && <p className="workspace-dialog-description mt-2">{c.inventoryHint}</p>}
        {accessFailed && (
          <p className="workspace-form-error" role="alert">
            {c.accessFailed}
          </p>
        )}
        {members.length ? (
          <ul className="mt-2 divide-y divide-neutral-200">
            {members.map((member) => (
              <li
                key={member.account_id}
                className="flex items-start justify-between gap-3 py-2.5 text-sm"
              >
                <div className="min-w-0 break-words">
                  <div className="flex items-center gap-2">
                    {member.is_gold === true && (
                      <span
                        role="img"
                        aria-label={c.gold}
                        className="grid size-6 shrink-0 place-items-center rounded-full p-[2px]"
                        style={{
                          background:
                            "linear-gradient(145deg, #946B0C, #E5AF38 32%, #F5D677 48%, #BB8214 75%, #946B0C)",
                        }}
                      >
                        <span
                          aria-hidden="true"
                          className="grid size-full place-items-center rounded-full bg-white text-[10px] font-medium text-neutral-800"
                        >
                          {Array.from(member.name?.trim() || c.unnamed)[0]?.toUpperCase()}
                        </span>
                      </span>
                    )}
                    <bdi className="font-medium">{member.name?.trim() || c.unnamed}</bdi>
                  </div>
                  {member.email && (
                    <div className="text-xs text-neutral-500">
                      <bdi dir="ltr">{member.email}</bdi>
                    </div>
                  )}
                  {manageAccess && member.role !== "owner" && (
                    <label className="workspace-group-check">
                      <input
                        type="checkbox"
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
                      {transactionsCopy[lang].title}
                    </label>
                  )}
                  {manageInventory &&
                    member.role !== "owner" &&
                    member.inventory_access !== undefined && (
                      <label className="workspace-group-check">
                        {c.inventory}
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
                      </label>
                    )}
                </div>
                <span className="shrink-0 text-xs text-neutral-600">{c.roles[member.role]}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="workspace-dialog-description mt-2">{c.noMembers}</p>
        )}
      </section>
      {canReadAudit && (
        <section className="mt-4 border-t border-neutral-200 pt-4" aria-label={c.activity}>
          <button
            type="button"
            className="workspace-inline-link"
            aria-expanded={auditOpen}
            onClick={() => setAuditOpen((open) => !open)}
          >
            {auditOpen ? c.hideActivity : c.activity}
          </button>
          {auditOpen && (
            <VaultAudit
              key={`${vault.vault_id}:${vault.role}:${vault.name}`}
              vault={vault}
              online={online}
            />
          )}
        </section>
      )}
    </dialog>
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

  const dates = new Intl.DateTimeFormat(lang, { dateStyle: "medium", timeStyle: "short" });
  return (
    <div className="mt-2">
      {vault.role !== "owner" && <p className="workspace-dialog-description">{c.scopedActivity}</p>}
      {!!entries.length && (
        <ol className="divide-y divide-neutral-200">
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
                    {dates.format(entry.occurred_at_ms)}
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
