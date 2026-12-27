import { getLocale, t } from "./i18n";
import type { CustomRolePermission, CustomRolePreset } from "./vault-custom-roles";

const en = {
  title: "Your own roles",
  manageHint: "Set permissions for staff in this Kaata",
  intro:
    "Give staff a named role with only the permissions they need. Choose a built-in role as a starting point, then turn off any permissions they don't need.",
  roles: "Saved roles",
  empty: "You have no roles of your own yet",
  add: "New role",
  edit: "Edit role",
  name: "Role name",
  placeholder: "For example, Cashier",
  preset: "Starting role",
  presetHelp:
    "Your own role can only use permissions from its starting role. Assign it to members with that same starting role.",
  tally: "Customer tallies",
  visibility: "What they can see",
  own_entries_only: "See other members’ tallies",
  hide_totals: "Show balances and totals",
  hide_members: "Show the member list",
  limited: "Limited access",
  ownOnly: "Only their own tallies",
  noTotals: "Balances and totals hidden",
  noMembers: "Member list hidden",
  limitedHelp:
    "Limited roles work online with private customers and tallies. Shared accounts, team notes, exports and nearby sync are unavailable. Earlier downloads cannot be recalled.",
  visibilityHelp:
    "Turn off other members’ tallies to show only this person’s entries and hide totals. Hiding totals alone keeps individual amounts visible.",
  customers: "Customers",
  notes: "Tally notes",
  kaata: "Kaata management",
  assigned: "{count} assigned · {role}",
  delete: "Delete role",
  deleteBody: "Delete {name}? This role will no longer be available to assign.",
  deleteAssigned: "Remove this role from members and pending invitations before deleting it.",
  pendingInvites: "This role has pending invitations. Cancel them or wait for them to expire before granting more access.",
  unavailable: "Couldn't load your own roles. Check your connection and try again.",
  ownerOnly: "Only the owner can change these roles, with internet.",
  changed: "This change couldn't be confirmed. Refresh roles to check what saved.",
  saved: "Role saved",
  deleted: "Role deleted",
  duplicate: "A role with this name already exists.",
  limit: "This kaata can't have more roles.",
  "entry.create": "Add tallies",
  "entry.amend": "Edit, review and settle tallies",
  "entry.delete": "Delete or request removal of tallies",
  "person.add": "Add customers",
  "person.edit": "Edit and remove customers",
  "group.manage": "Manage customer groups",
  "tally_note.add": "Add tally notes",
  "tally_note.remove": "Delete tally notes",
  "vault.settings": "Change Kaata settings",
  "vault.members": "Manage members and invites",
} satisfies Record<CustomRolePermission, string> & Record<string, string>;

type Key = keyof typeof en;
const fa: Record<Key, string> = {
  title: "نقش‌های دلخواه",
  manageHint: "تعیین دسترسی کارکنان این کاتا",
  intro:
    "برای کارکنان نقشی با نام و دسترسی‌های مورد نیازشان بسازید. یک نقش آماده را انتخاب کنید و دسترسی‌های اضافی را خاموش کنید.",
  roles: "نقش‌های ذخیره‌شده",
  empty: "هنوز نقش دلخواه نساخته‌اید",
  add: "نقش جدید",
  edit: "ویرایش نقش",
  name: "نام نقش",
  placeholder: "مثلاً صندوق‌دار",
  preset: "نقش پایه",
  presetHelp:
    "نقش دلخواه فقط می‌تواند از دسترسی‌های نقش پایه استفاده کند و به اعضایی داده شود که همان نقش پایه را دارند.",
  tally: "ثبت‌های مشتریان",
  visibility: "چه چیزهایی را ببیند",
  own_entries_only: "دیدن ثبت‌های دیگر اعضا",
  hide_totals: "نمایش مانده و مجموع مبالغ",
  hide_members: "نمایش فهرست اعضا",
  limited: "دسترسی محدود",
  ownOnly: "فقط ثبت‌های خودش",
  noTotals: "مانده و مجموع پنهان است",
  noMembers: "فهرست اعضا پنهان است",
  limitedHelp:
    "نقش‌های محدود با انترنت به مشتریان و ثبت‌های شخصی دسترسی دارند. حساب مشترک، یادداشت تیم، خروجی و همگام‌سازی نزدیک در دسترس نیست. اطلاعاتی که قبلاً دریافت شده، پس گرفته نمی‌شود.",
  visibilityHelp:
    "با خاموش کردن ثبت‌های دیگر اعضا فقط ثبت‌های خود شخص نشان داده می‌شود و مجموع پنهان می‌شود. اگر فقط مجموع را پنهان کنید، مبلغ هر ثبت دیده می‌شود.",
  customers: "مشتریان",
  notes: "یادداشت‌های ثبت",
  kaata: "مدیریت کاتا",
  assigned: "{count} عضو · {role}",
  delete: "حذف نقش",
  deleteBody: "«{name}» حذف شود؟ پس از حذف دیگر نمی‌توانید این نقش را به اعضا بدهید.",
  deleteAssigned: "پیش از حذف، این نقش را از اعضا و دعوت‌های در انتظار بردارید.",
  pendingInvites: "برای این نقش دعوت‌های در انتظار وجود دارد. پیش از افزایش دسترسی، آن‌ها را لغو کنید یا منتظر پایان اعتبارشان بمانید.",
  unavailable: "نقش‌های دلخواه بار نشدند. اتصال را بررسی کنید و دوباره کوشش کنید.",
  ownerOnly: "این نقش‌ها را فقط مالک و با انترنت تغییر داده می‌تواند.",
  changed: "تغییر تأیید نشد. نقش‌ها را تازه کنید تا ببینید چه چیزی ذخیره شده است.",
  saved: "نقش ذخیره شد",
  deleted: "نقش حذف شد",
  duplicate: "نقشی با این نام از قبل وجود دارد.",
  limit: "تعداد نقش‌های دلخواه این کاتا به حد مجاز رسیده است.",
  "entry.create": "افزودن ثبت",
  "entry.amend": "ویرایش، بررسی و تصفیهٔ ثبت‌ها",
  "entry.delete": "حذف یا درخواست حذف ثبت‌ها",
  "person.add": "افزودن مشتری",
  "person.edit": "ویرایش مشتریان و حذف از فهرست",
  "group.manage": "مدیریت گروه‌های مشتریان",
  "tally_note.add": "افزودن یادداشت ثبت",
  "tally_note.remove": "حذف یادداشت ثبت",
  "vault.settings": "تغییر تنظیمات کاتا",
  "vault.members": "مدیریت اعضا و دعوت‌نامه‌ها",
};

const ps: Record<Key, string> = {
  title: "خپل رولونه",
  manageHint: "د دې کاټې د کارکوونکو اجازې وټاکئ",
  intro:
    "کارکوونکو ته په نوم یو رول جوړ کړئ او یوازې اړینې اجازې ورکړئ. یو چمتو رول وټاکئ او ناضروري اجازې بندې کړئ.",
  roles: "خوندي شوي رولونه",
  empty: "تر اوسه مو خپل رول نه دی جوړ کړی",
  add: "نوی رول",
  edit: "رول سمول",
  name: "د رول نوم",
  placeholder: "د بېلګې په توګه، خزانه‌دار",
  preset: "بنسټیز رول",
  presetHelp:
    "خپل رول یوازې د بنسټیز رول اجازې لرلای شي او هغو غړو ته ورکول کېږي چې هماغه بنسټیز رول لري.",
  tally: "د پېرودونکو ثبتونه",
  visibility: "څه لیدلی شي",
  own_entries_only: "د نورو غړو ثبتونه لیدل",
  hide_totals: "پاتې حساب او ټولې پیسې ښودل",
  hide_members: "د غړو لېست ښودل",
  limited: "محدود لاسرسی",
  ownOnly: "یوازې خپل ثبتونه",
  noTotals: "پاتې حساب او مجموعه پټ دي",
  noMembers: "د غړو لېست پټ دی",
  limitedHelp:
    "محدود رولونه په انټرنېټ کې له شخصي پېرودونکو او ثبتونو سره کار کوي. ګډ حسابونه، د ډلې یادښتونه، صادرول او نږدې همغږي نه لري. مخکې ترلاسه شوي معلومات بېرته نه شي اخیستل کېدای.",
  visibilityHelp:
    "که د نورو غړو ثبتونه بند کړئ، یوازې خپل ثبتونه به ویني او مجموعه پټېږي. یوازې د مجموعې پټول د هر ثبت مبلغ نه پټوي.",
  customers: "پېرودونکي",
  notes: "د ثبتونو یادښتونه",
  kaata: "د کاټې اداره",
  assigned: "{count} غړي · {role}",
  delete: "رول ړنګول",
  deleteBody: "«{name}» ړنګ کړئ؟ له ړنګولو وروسته دا رول غړو ته نه شئ ورکولای.",
  deleteAssigned: "تر ړنګولو مخکې دا رول له غړو او پاتې بلنو څخه لرې کړئ.",
  pendingInvites: "د دې رول لپاره بلنې پاتې دي. د لاسرسي له زیاتولو مخکې یې لغوه کړئ یا د اعتبار تر پای پورې انتظار وکړئ.",
  unavailable: "خپل رولونه پورته نه شول. انټرنېټ وګورئ او بیا هڅه وکړئ.",
  ownerOnly: "دا رولونه یوازې مالک او په انټرنېټ بدلولای شي.",
  changed: "بدلون تایید نه شو. رولونه تازه کړئ چې وګورئ څه خوندي شول.",
  saved: "رول خوندي شو",
  deleted: "رول ړنګ شو",
  duplicate: "په دې نوم یو رول لا شته.",
  limit: "د دې کاټې خپل رولونه تر ټاکلي حده رسېدلي دي.",
  "entry.create": "ثبتونه زیاتول",
  "entry.amend": "ثبتونه سمول، ارزول او تصفیه کول",
  "entry.delete": "ثبتونه ړنګول یا یې د ړنګولو غوښتنه",
  "person.add": "پېرودونکی زیاتول",
  "person.edit": "پېرودونکي سمول او له لېسته لرې کول",
  "group.manage": "د پېرودونکو ډلې اداره کول",
  "tally_note.add": "د ثبت یادښت زیاتول",
  "tally_note.remove": "د ثبت یادښت ړنګول",
  "vault.settings": "د کاټې امستنې بدلول",
  "vault.members": "غړي او بلنې اداره کول",
};

const copy = { en, fa, ps };

export function visibilitySummary(v?: import("./vault-api").VaultVisibility): string {
  if (!v) return "";
  return [
    v.own_entries_only && customRoleText("ownOnly"),
    v.hide_totals && customRoleText("noTotals"),
    v.hide_members && customRoleText("noMembers"),
  ].filter(Boolean).join(" · ");
}

export function customRoleText(key: Key, vars?: Record<string, string | number>): string {
  const message = copy[getLocale()][key];
  return vars ? message.replace(/\{(\w+)\}/g, (part, name) => String(vars[name] ?? part)) : message;
}

export function customRolePresetName(preset: CustomRolePreset): string {
  return t(`vaultSettings.role.${preset}`);
}
