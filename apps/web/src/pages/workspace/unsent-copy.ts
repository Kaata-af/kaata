import type { Lang } from "../../lib/i18n";
import { cashCopy, editCopy, hawalaCopy, metalUnitLabel } from "../../lib/mobile-domain";
import { WebLedgerError } from "../../lib/web-ledger-protocol";
import type { WebOperation } from "../../lib/web-operations";
import { recordConflict } from "../../lib/web-outbox";
import type { RecordsOperation } from "../../lib/web-records";
import { workspaceCopy } from "./copy";
import { inventoryCopy } from "./inventory-copy";
import { posCopy } from "./inventory-pos-copy";
import { sharedTalliesCopy } from "./shared-tallies-copy";
import { transactionsCopy } from "./transactions-copy";

const en = {
  offline: "You are offline. New work is kept on this device and sent when there is internet.",
  unreachable:
    "Kaata does not answer right now. New work is kept on this device and sent when it does.",
  checked: "Last updated {time}.",
  waitingOne: "1 change is waiting to be sent.",
  waitingMany: "{count} changes are waiting to be sent.",
  refusedOne: "1 change was not saved.",
  refusedMany: "{count} changes were not saved.",
  view: "View",
  why: "See why",
  clock: "This device’s date or time is wrong. Correct it, and Kaata sends your changes.",
  update: "Kaata was updated. Reload the page to send your changes.",
  reload: "Reload",
  newVersion: "A new version of Kaata is ready.",
  notOpened: "This part did not open",
  notOpenedHelp:
    "Kaata was updated, or there is no internet. Save what you are writing, then reload the page.",
  week: "This browser deletes unsent work if you do not open Kaata for seven days.",
  storage: "This browser cannot keep your changes right now. Free some space, or close other tabs.",
  notSent: "Not sent yet",
  title: "Changes not sent yet",
  refused: "Not saved",
  refusedHelp: "These changes do not count in your balances.",
  waiting: "Waiting to be sent",
  uncertain: "Checking whether it was saved",
  answerMissing: "Kaata may have saved this already. Check the account before you remove it.",
  sendNow: "Send now",
  noInternet: "There is still no internet. Kaata sends your changes when it is back.",
  noServer: "Kaata does not answer right now. It sends your changes later.",
  notYet: "Not everything could be sent yet. Kaata tries again by itself.",
  signIn: "Sign in again to send your changes. They stay on this device.",
  signInButton: "Sign in again",
  bookDeleted: "The owner deleted this kaata. This change is sent if they restore it.",
  limitWaits:
    "This customer has a strict credit limit. The amount counts once Kaata has checked it.",
  again: "Record again",
  remove: "Remove",
  openKaata: "Open “{kaata}” to record it again.",
  edited: "Edited entry",
  removedEntry: "Deleted entry",
  newPerson: "New person",
  person: "Name or phone number",
  archived: "Archived person",
  restored: "Restored person",
  settled: "Settled account",
  note: "Customer note",
  groups: "Customer’s groups",
  group: "Customer group",
  transfer: "Transfer",
  needsEarlier: "It belongs to an earlier change that was not saved.",
  balanceChanged: "The balance changed before this was sent. Check it and try again.",
  maybeSaved: "Your access ended before the answer arrived. It may have been saved. Ask the owner.",
  noAccess: "You no longer have access to this kaata.",
  personGone: "This customer was archived or is now a shared account.",
  changedFirst:
    "Somebody changed this first on another device. Look at it, then do it again if needed.",
  sizeLost:
    "This was changed on an old page that did not know trays and cartons yet. Open it and change it again.",
  leaving: "If you leave now, work that is not sent is deleted from this device.",
  media: "Photos and voice notes need internet. Remove them to save this entry now.",
  missing:
    "This part is not on this device yet. Open it once with internet, and it also works without.",
  goldEnded: "This change needs Kaata Gold. It is sent once Gold is active again.",
  currencyOff:
    "This currency is no longer in use in this kaata. Switch it on in the settings, then record this again.",
  sharedClosed: "This shared account was closed in the meantime.",
  on: "Offline work is on in this browser.",
  off: "Offline work is off in this browser.",
};
type Copy = { [K in keyof typeof en]: string };
const fa: Copy = {
  offline: "انترنت ندارید. کارهای تازه در همین دستگاه نگهداری و با وصل‌شدن انترنت فرستاده می‌شوند.",
  unreachable:
    "کاتا فعلاً جواب نمی‌دهد. کارهای تازه در همین دستگاه نگهداری و بعداً فرستاده می‌شوند.",
  checked: "آخرین تازه‌سازی: {time}.",
  waitingOne: "یک تغییر هنوز فرستاده نشده است.",
  waitingMany: "{count} تغییر هنوز فرستاده نشده است.",
  refusedOne: "یک تغییر ذخیره نشد.",
  refusedMany: "{count} تغییر ذخیره نشد.",
  view: "دیدن",
  why: "دیدن دلیل",
  clock: "تاریخ یا ساعت این دستگاه درست نیست. آن را درست کنید تا کاتا تغییرهای شما را بفرستد.",
  update: "کاتا تازه شده است. برای فرستادن تغییرها، صفحه را دوباره باز کنید.",
  reload: "بازکردن دوباره",
  newVersion: "نسخۀ تازۀ کاتا آماده است.",
  notOpened: "این بخش باز نشد",
  notOpenedHelp:
    "کاتا تازه شده یا انترنت قطع است. اول کار خود را ذخیره کنید، بعد صفحه را دوباره باز کنید.",
  week: "اگر هفت روز کاتا را باز نکنید، این مرورگر کارهای فرستاده‌نشده را پاک می‌کند.",
  storage:
    "این مرورگر فعلاً نمی‌تواند تغییرهای شما را نگه دارد. کمی جا خالی کنید یا صفحه‌های دیگر را ببندید.",
  notSent: "هنوز فرستاده نشده",
  title: "تغییرهای فرستاده‌نشده",
  refused: "ذخیره نشده",
  refusedHelp: "این تغییرها در بیلانس‌ها حساب نمی‌شوند.",
  waiting: "در انتظار فرستادن",
  uncertain: "در حال بررسی این‌که ذخیره شده یا نه",
  answerMissing: "شاید کاتا این را پیشتر ذخیره کرده باشد. پیش از حذف، حساب را ببینید.",
  sendNow: "همین حالا بفرست",
  noInternet: "انترنت هنوز وصل نیست. با وصل‌شدن آن، کاتا تغییرهای شما را می‌فرستد.",
  noServer: "کاتا فعلاً جواب نمی‌دهد. تغییرهای شما بعداً فرستاده می‌شوند.",
  notYet: "همۀ تغییرها هنوز فرستاده نشدند. کاتا خودش دوباره کوشش می‌کند.",
  signIn: "برای فرستادن تغییرها دوباره وارد شوید. آن‌ها در همین دستگاه می‌مانند.",
  signInButton: "ورود دوباره",
  bookDeleted: "صاحب کاتا آن را حذف کرده است. اگر بازگردانده شود، این تغییر فرستاده می‌شود.",
  limitWaits: "این مشتری حد اعتبار سخت دارد. مبلغ پس از بررسی کاتا حساب می‌شود.",
  again: "ثبت دوباره",
  remove: "حذف",
  openKaata: "برای ثبت دوباره، «{kaata}» را باز کنید.",
  edited: "ویرایش ثبت",
  removedEntry: "حذف ثبت",
  newPerson: "شخص تازه",
  person: "نام یا شمارۀ تلفون",
  archived: "بایگانی شخص",
  restored: "بازگرداندن شخص",
  settled: "تصفیۀ حساب",
  note: "یادداشت شخص",
  groups: "گروه‌های مشتری",
  group: "گروه مشتریان",
  transfer: "انتقال",
  needsEarlier: "به تغییر پیشتری مربوط است که ذخیره نشد.",
  balanceChanged: "پیش از فرستادن، بیلانس تغییر کرد. آن را ببینید و دوباره کوشش کنید.",
  maybeSaved: "دسترسی شما پیش از رسیدن جواب پایان یافت. شاید ذخیره شده باشد. از صاحب کاتا بپرسید.",
  noAccess: "شما دیگر به این کاتا دسترسی ندارید.",
  personGone: "این مشتری بایگانی شده یا حسابش حالا مشترک است.",
  changedFirst:
    "پیش از شما، این در دستگاه دیگری تغییر کرده است. آن را ببینید و اگر لازم بود دوباره انجام دهید.",
  sizeLost:
    "این تغییر در صفحهٔ کهنه‌ای ثبت شد که هنوز کارتن و دانه را نمی‌شناخت. آن را باز کنید و دوباره تغییر دهید.",
  leaving: "اگر حالا خارج شوید، کارهای فرستاده‌نشده از این دستگاه پاک می‌شوند.",
  media: "عکس و پیام صوتی انترنت می‌خواهد. برای ثبت در همین حالا، آن‌ها را حذف کنید.",
  missing: "این بخش هنوز در این دستگاه نیست. یک بار با انترنت بازش کنید تا بدون انترنت هم کار کند.",
  goldEnded: "این تغییر به کاتا گولد نیاز دارد. وقتی گولد دوباره فعال شد، فرستاده می‌شود.",
  currencyOff: "این واحد پول دیگر در این کاتا فعال نیست. در تنظیمات فعالش کنید و دوباره ثبت کنید.",
  sharedClosed: "این حساب مشترک در این میان بسته شده است.",
  on: "کار بدون انترنت در این مرورگر روشن شد.",
  off: "کار بدون انترنت در این مرورگر خاموش شد.",
};
const ps: Copy = {
  offline: "انټرنېټ نه لرئ. نوی کار په همدې وسیله کې ساتل کېږي او چې انټرنېټ راشي، لېږل کېږي.",
  unreachable: "کاټه اوس ځواب نه ورکوي. نوی کار په همدې وسیله کې ساتل کېږي او وروسته لېږل کېږي.",
  checked: "وروستی تازه کول: {time}.",
  waitingOne: "یو بدلون لا نه دی لېږل شوی.",
  waitingMany: "{count} بدلونونه لا نه دي لېږل شوي.",
  refusedOne: "یو بدلون خوندي نه شو.",
  refusedMany: "{count} بدلونونه خوندي نه شول.",
  view: "کتل",
  why: "دلیل کتل",
  clock: "د دې وسیلې نېټه یا وخت سم نه دی. سم یې کړئ، بیا به کاټه ستاسو بدلونونه ولېږي.",
  update: "کاټه نوې شوې ده. د بدلونونو د لېږلو لپاره پاڼه بیا پرانیزئ.",
  reload: "بیا پرانیستل",
  newVersion: "د کاټې نوې نسخه چمتو ده.",
  notOpened: "دا برخه پرانیستل نه شوه",
  notOpenedHelp:
    "کاټه نوې شوې یا انټرنېټ نشته. لومړی خپل کار خوندي کړئ، وروسته پاڼه له سره پرانیزئ.",
  week: "که اووه ورځې کاټه پرانه نیزئ، دا براوزر نالېږل شوی کار پاکوي.",
  storage: "دا براوزر اوس ستاسو بدلونونه نه شي ساتلی. لږ ځای خالي کړئ یا نورې پاڼې وتړئ.",
  notSent: "لا نه دی لېږل شوی",
  title: "نالېږل شوي بدلونونه",
  refused: "نه دي خوندي شوي",
  refusedHelp: "دا بدلونونه په بیلانسونو کې نه حسابېږي.",
  waiting: "د لېږلو په تمه",
  uncertain: "کتل کېږي چې خوندي شوی که نه",
  answerMissing: "کېدای شي کاټې دا لا مخکې خوندي کړی وي. له لرې کولو مخکې حساب وګورئ.",
  sendNow: "اوس یې ولېږئ",
  noInternet: "انټرنېټ لا نشته. چې وصل شي، کاټه ستاسو بدلونونه لېږي.",
  noServer: "کاټه اوس ځواب نه ورکوي. ستاسو بدلونونه وروسته لېږل کېږي.",
  notYet: "ټول بدلونونه لا نه دي لېږل شوي. کاټه پخپله بیا هڅه کوي.",
  signIn: "د بدلونونو د لېږلو لپاره بیا ننوځئ. بدلونونه په همدې وسیله کې پاتې کېږي.",
  signInButton: "بیا ننوتل",
  bookDeleted: "د کاټې خاوند هغه ړنګه کړې ده. که بېرته راوګرځول شي، دا بدلون لېږل کېږي.",
  limitWaits: "دا پېرودونکی د پور سخت حد لري. مبلغ د کاټې له کتلو وروسته حسابېږي.",
  again: "بیا یې ثبت کړئ",
  remove: "لرې کول",
  openKaata: "د بیا ثبتولو لپاره «{kaata}» پرانیزئ.",
  edited: "ثبت سمول",
  removedEntry: "ثبت ړنګول",
  newPerson: "نوی کس",
  person: "نوم یا د تلفون شمېره",
  archived: "د کس ارشیفول",
  restored: "د کس بېرته راګرځول",
  settled: "د حساب تصفیه",
  note: "د شخص یادښت",
  groups: "د پېرودونکي ډلې",
  group: "د پېرودونکو ډله",
  transfer: "لېږد",
  needsEarlier: "له یوه پخواني بدلون سره تړلی دی چې خوندي نه شو.",
  balanceChanged: "له لېږلو مخکې بیلانس بدل شو. ویې ګورئ او بیا هڅه وکړئ.",
  maybeSaved:
    "ستاسو لاسرسی د ځواب له رسېدو مخکې پای ته ورسېد. کېدای شي خوندي شوی وي. د کاټې له خاوند وپوښتئ.",
  noAccess: "تاسو نور دې کاټې ته لاسرسی نه لرئ.",
  personGone: "دا پېرودونکی ارشیف شوی یا یې حساب اوس ګډ دی.",
  changedFirst: "دا له تاسو مخکې په بله وسیله کې بدل شوی دی. ویې ګورئ، او که اړتیا وي بیا یې وکړئ.",
  sizeLost:
    "دا بدلون په زړه پاڼه کې شوی، چې کارتن او دانه یې لا نه پېژندل. ویې پرانیزئ او بیا یې بدل کړئ.",
  leaving: "که اوس ووځئ، نالېږل شوی کار له دې وسیلې پاکېږي.",
  media: "انځور او غږیز پیغام انټرنېټ غواړي. د اوس ثبتولو لپاره یې لرې کړئ.",
  missing:
    "دا برخه لا په دې وسیله کې نشته. یو ځل یې له انټرنېټ سره پرانیزئ، بیا بې انټرنېټه هم کار کوي.",
  goldEnded: "دا بدلون کاټه ګولډ ته اړتیا لري. چې ګولډ بیا فعال شي، لېږل کېږي.",
  currencyOff:
    "دا اسعار نور په دې کاټه کې فعال نه دي. په تنظیماتو کې یې فعال کړئ او بیا یې ثبت کړئ.",
  sharedClosed: "دا ګډ حساب په دې منځ کې تړل شوی دی.",
  on: "بې انټرنېټه کار په دې براوزر کې چالان شو.",
  off: "بې انټرنېټه کار په دې براوزر کې بند شو.",
};
export const unsentCopy: Record<Lang, Copy> = { en, fa, ps };

export function unsentCount(count: number, lang: Lang, kind: "waiting" | "refused"): string {
  const t = unsentCopy[lang];
  return count === 1
    ? t[`${kind}One`]
    : t[`${kind}Many`].replace("{count}", new Intl.NumberFormat(lang).format(count));
}

/** Why nothing goes out, in the words of a notice. */
export function problemText(problem: string | undefined, lang: Lang): string {
  const t = unsentCopy[lang];
  switch (problem) {
    case "network":
      return navigator.onLine ? t.noServer : t.noInternet;
    case "clock":
      return t.clock;
    case "reload":
      return t.update;
    case "close_other_tab":
      return workspaceCopy[lang].closeOtherTab;
    case "storage":
    case "secure_storage":
      return t.storage;
    case "session_expired":
    case "signing_key_missing":
      return t.signIn;
    default:
      return t.notYet;
  }
}

/** Why a form could keep nothing at all, neither here nor on the server. */
export function notKept(cause: unknown, lang: Lang): string | undefined {
  if (!(cause instanceof WebLedgerError)) return;
  if (cause.code === "secure_storage") return unsentCopy[lang].storage;
  if (cause.code === "session_expired" || cause.code === "signing_key_missing")
    return workspaceCopy[lang].sessionEnded;
}

/** What leaving would delete, or nothing. */
export function unsentWarning(count: number, lang: Lang): string {
  return count ? `${unsentCount(count, lang, "waiting")} ${unsentCopy[lang].leaving}` : "";
}

/** New tallies are named by their direction instead. */
export function operationTitle(op: WebOperation, lang: Lang): string | undefined {
  const t = unsentCopy[lang];
  switch (op.action) {
    case "entry-create":
      return;
    case "entry-edit":
      return t.edited;
    case "entries-delete":
      return t.removedEntry;
    case "person-create":
    case "person-discovered":
      return t.newPerson;
    case "person-edit":
      return t.person;
    case "people-archive":
      return t.archived;
    case "people-restore":
      return t.restored;
    case "person-settle":
      return `${t.settled} · ${metalUnitLabel(op.currency, lang)}`;
    case "person-note":
      return t.note;
    case "person-groups":
      return t.groups;
    case "group-save":
    case "group-archive":
      return t.group;
    case "transfer":
      return t.transfer;
    case "hawala":
      // The number is on the slip, which the customer may already have.
      return `${hawalaCopy[lang].title} \u2068#${op.input.number}\u2069`;
    case "records":
      return recordTitle(op, lang);
    case "shared": {
      const c = sharedTalliesCopy[lang];
      const { kind } = op.change;
      if (kind === "append") return;
      if (kind === "replace" || kind === "remove")
        return `${c.title} · ${kind === "replace" ? t.edited : t.removedEntry}`;
      if (kind === "void") return `${c.title} · ${t.removedEntry}`;
      return `${c.title} · ${editCopy[lang][kind === "accept" ? "accept" : "reject"]}`;
    }
  }
}

function recordTitle(op: RecordsOperation, lang: Lang): string {
  const t = unsentCopy[lang];
  const cash = cashCopy[lang];
  const stock = inventoryCopy[lang];
  if (op.feed === "sales") {
    const [{ record, base }] = op.changes;
    const kind = transactionsCopy[lang][record.kind];
    return base === null ? kind : `${record.deleted ? t.removedEntry : t.edited} · ${kind}`;
  }
  if (op.feed === "stock") {
    const [{ record, base }] = op.changes;
    if (record.kind === "product") return base === null ? stock.add : stock.product;
    return record.kind === "adjustment" ? stock.adjust : stock.title;
  }
  const [{ record }] = op.changes;
  if (record.kind === "day") return cash.count;
  if (record.kind === "exchange") return record.voided ? cash.exchangeVoid : cash.exchange;
  return cash.title;
}

/** Undefined for a reason that the forms explain already. */
export function refusalText(
  reason: string | undefined,
  lang: Lang,
  action?: WebOperation["action"],
): string | undefined {
  const t = unsentCopy[lang];
  if (action === "records") {
    if (reason === "sku_in_use") return inventoryCopy[lang].duplicate;
    if (reason === "product_missing") return posCopy[lang].unavailable;
    if (reason === "inventory_forbidden") return inventoryCopy[lang].accessDenied;
    if (reason === "transaction_forbidden") return workspaceCopy[lang].forbidden;
    if (reason === "cashbook_currency_disabled") return t.currencyOff;
    if (/^(customer_missing|bill_requires_private_customer)$/.test(reason ?? ""))
      return t.personGone;
    if (reason === "size_conflict") return t.sizeLost;
    if (reason === "tally_missing" || recordConflict(reason)) return t.changedFirst;
  }
  if (action === "shared") {
    const c = sharedTalliesCopy[lang];
    if (reason === "tab_closed") return t.sharedClosed;
    if (reason === "join_required") return c.notJoined;
    if (/^(tab_not_found|role_insufficient|not_vault_member|one_way_read_only)$/.test(reason ?? ""))
      return c.permission;
    if (/_final$|^(entry_not_found|stale_review|already_voided|settled_record)$/.test(reason ?? ""))
      return t.changedFirst;
  }
  if (reason === "needs_earlier") return t.needsEarlier;
  if (reason === "maybe_saved") return t.maybeSaved;
  if (reason === "hawala_number_taken") return hawalaCopy[lang].duplicate;
  if (reason === "hawala_conflict") return hawalaCopy[lang].changed;
  if (reason === "transaction_forbidden") return hawalaCopy[lang].access;
  if (/^(balance_changed|settlement_|person_changed)/.test(reason ?? "")) return t.balanceChanged;
  if (/^(not_member|vault_unknown|visibility_restricted|device_removed)$/.test(reason ?? ""))
    return t.noAccess;
  if (/^(entry_read_only|stale_)/.test(reason ?? "")) return t.changedFirst;
  if (/^(person_read_only|person_shared|person_missing|transfer_requires)/.test(reason ?? ""))
    return t.personGone;
}
