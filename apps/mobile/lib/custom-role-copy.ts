import { getLocale, t } from "./i18n";
import type { CustomRolePermission, CustomRolePreset } from "./vault-custom-roles";

const en = {
  title: "Custom roles",
  manageHint: "Set permissions for staff in this Kaata",
  intro:
    "Give staff a named role with only the permissions they need. Choose a built-in role as a starting point, then turn off any permissions they don't need.",
  roles: "Saved roles",
  empty: "No custom roles yet",
  add: "New role",
  edit: "Edit role",
  name: "Role name",
  placeholder: "For example, Cashier",
  preset: "Starting role",
  presetHelp:
    "A custom role can only use permissions from its starting role. Assign it to members with that same starting role.",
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
  members: "Assign to members",
  membersEmpty: "Custom roles can be assigned once a staff member joins this Kaata.",
  current: "Custom role",
  presetOnly: "Use built-in role",
  presetOnlyHint: "Restores the member's built-in permissions",
  noMatching: "Create a custom role that starts from {role} to assign one to this member.",
  memberUnavailable: "This member is no longer available for a custom role.",
  assigned: "{count} assigned · {role}",
  delete: "Delete role",
  deleteBody: "Delete {name}? This role will no longer be available to assign.",
  deleteAssigned: "Remove this role from members and pending invitations before deleting it.",
  pendingInvites: "This role has pending invitations. Cancel them or wait for them to expire before granting more access.",
  unavailable: "Couldn't load custom roles. Check your connection and try again.",
  ownerOnly: "An owner can manage custom roles for this Kaata when connected.",
  changed: "This change couldn't be confirmed. Refresh roles to check what saved.",
  saved: "Role saved",
  assignedSaved: "Member role updated",
  deleted: "Role deleted",
  duplicate: "A role with this name already exists.",
  limit: "This Kaata has reached its custom role limit.",
  "entry.create": "Add tallies",
  "entry.amend": "Edit, review and settle tallies",
  "entry.delete": "Delete or request removal of tallies",
  "person.add": "Add customers",
  "person.edit": "Edit and archive customers",
  "group.manage": "Manage customer groups",
  "tally_note.add": "Add tally notes",
  "tally_note.remove": "Delete tally notes",
  "vault.settings": "Change Kaata settings",
  "vault.members": "Manage members and invites",
} satisfies Record<CustomRolePermission, string> & Record<string, string>;

type Key = keyof typeof en;
const fa: Record<Key, string> = {
  title: "نقش‌های سفارشی",
  manageHint: "تعیین دسترسی کارکنان این کاته",
  intro:
    "برای کارکنان نقشی با نام و دسترسی‌های مورد نیازشان بسازید. یک نقش آماده را انتخاب کنید و دسترسی‌های اضافی را خاموش کنید.",
  roles: "نقش‌های ذخیره‌شده",
  empty: "هنوز نقش سفارشی ندارید",
  add: "نقش جدید",
  edit: "ویرایش نقش",
  name: "نام نقش",
  placeholder: "مثلاً صندوق‌دار",
  preset: "نقش پایه",
  presetHelp:
    "نقش سفارشی فقط می‌تواند از دسترسی‌های نقش پایه استفاده کند و به اعضایی داده شود که همان نقش پایه را دارند.",
  tally: "ثبت‌های مشتریان",
  visibility: "چه چیزهایی را ببیند",
  own_entries_only: "دیدن معامله‌های دیگر اعضا",
  hide_totals: "نمایش مانده و مجموع مبالغ",
  hide_members: "نمایش فهرست اعضا",
  limited: "دسترسی محدود",
  ownOnly: "فقط معامله‌های خودش",
  noTotals: "مانده و مجموع پنهان است",
  noMembers: "فهرست اعضا پنهان است",
  limitedHelp:
    "نقش‌های محدود با انترنت به مشتریان و معامله‌های شخصی دسترسی دارند. حساب مشترک، یادداشت تیم، خروجی و همگام‌سازی نزدیک در دسترس نیست. اطلاعاتی که قبلاً دریافت شده، پس گرفته نمی‌شود.",
  visibilityHelp:
    "با خاموش کردن معامله‌های دیگر اعضا فقط معامله‌های خود شخص نشان داده می‌شود و مجموع پنهان می‌شود. اگر فقط مجموع را پنهان کنید، مبلغ هر معامله دیده می‌شود.",
  customers: "مشتریان",
  notes: "یادداشت‌های معامله",
  kaata: "مدیریت کاته",
  members: "تعیین نقش اعضا",
  membersEmpty: "پس از پیوستن کارمند به این کاته می‌توانید به او نقش سفارشی بدهید.",
  current: "نقش سفارشی",
  presetOnly: "استفاده از نقش آماده",
  presetOnlyHint: "دسترسی‌های نقش آمادهٔ عضو را برمی‌گرداند",
  noMatching: "برای این عضو، نقشی سفارشی بر اساس «{role}» بسازید.",
  memberUnavailable: "دیگر نمی‌توان به این عضو نقش سفارشی داد.",
  assigned: "{count} عضو · {role}",
  delete: "حذف نقش",
  deleteBody: "«{name}» حذف شود؟ پس از حذف دیگر نمی‌توانید این نقش را به اعضا بدهید.",
  deleteAssigned: "پیش از حذف، این نقش را از اعضا و دعوت‌های در انتظار بردارید.",
  pendingInvites: "برای این نقش دعوت‌های در انتظار وجود دارد. پیش از افزایش دسترسی، آن‌ها را لغو کنید یا منتظر پایان اعتبارشان بمانید.",
  unavailable: "نقش‌های سفارشی بار نشدند. اتصال را بررسی کنید و دوباره تلاش کنید.",
  ownerOnly: "مالک می‌تواند با اتصال به اینترنت نقش‌های سفارشی این کاته را مدیریت کند.",
  changed: "تغییر تأیید نشد. نقش‌ها را تازه کنید تا ببینید چه چیزی ذخیره شده است.",
  saved: "نقش ذخیره شد",
  assignedSaved: "نقش عضو به‌روز شد",
  deleted: "نقش حذف شد",
  duplicate: "نقشی با این نام از قبل وجود دارد.",
  limit: "تعداد نقش‌های سفارشی این کاته به حد مجاز رسیده است.",
  "entry.create": "افزودن ثبت",
  "entry.amend": "ویرایش، بررسی و تصفیهٔ ثبت‌ها",
  "entry.delete": "حذف یا درخواست حذف ثبت‌ها",
  "person.add": "افزودن مشتری",
  "person.edit": "ویرایش و بایگانی مشتریان",
  "group.manage": "مدیریت گروه‌های مشتریان",
  "tally_note.add": "افزودن یادداشت معامله",
  "tally_note.remove": "حذف یادداشت معامله",
  "vault.settings": "تغییر تنظیمات کاته",
  "vault.members": "مدیریت اعضا و دعوت‌نامه‌ها",
};

const ps: Record<Key, string> = {
  title: "ځانګړي رولونه",
  manageHint: "د دې کاتې د کارکوونکو اجازې وټاکئ",
  intro:
    "کارکوونکو ته په نوم یو رول جوړ کړئ او یوازې اړینې اجازې ورکړئ. یو چمتو رول وټاکئ او ناضروري اجازې بندې کړئ.",
  roles: "خوندي شوي رولونه",
  empty: "تر اوسه ځانګړی رول نشته",
  add: "نوی رول",
  edit: "رول سمول",
  name: "د رول نوم",
  placeholder: "د بېلګې په توګه، خزانه‌دار",
  preset: "بنسټیز رول",
  presetHelp:
    "ځانګړی رول یوازې د بنسټیز رول اجازې لرلای شي او هغو غړو ته ورکول کېږي چې هماغه بنسټیز رول لري.",
  tally: "د پېرېدونکو راکړې ورکړې",
  visibility: "څه لیدلی شي",
  own_entries_only: "د نورو غړو راکړې ورکړې لیدل",
  hide_totals: "پاتې حساب او ټولې پیسې ښودل",
  hide_members: "د غړو لېست ښودل",
  limited: "محدود لاسرسی",
  ownOnly: "یوازې خپلې راکړې ورکړې",
  noTotals: "پاتې حساب او مجموعه پټ دي",
  noMembers: "د غړو لېست پټ دی",
  limitedHelp:
    "محدود رولونه په انټرنېټ کې له شخصي پېرېدونکو او راکړو ورکړو سره کار کوي. ګډ حسابونه، د ډلې یادښتونه، صادرول او نږدې همغږي نه لري. مخکې ترلاسه شوي معلومات بېرته نه شي اخیستل کېدای.",
  visibilityHelp:
    "که د نورو غړو راکړې ورکړې بندې کړئ، یوازې خپلې راکړې ورکړې به ویني او مجموعه پټېږي. یوازې د مجموعې پټول د هرې راکړې ورکړې مبلغ نه پټوي.",
  customers: "پېرېدونکي",
  notes: "د راکړې ورکړې یادښتونه",
  kaata: "د کاتې اداره",
  members: "غړو ته رول ورکول",
  membersEmpty: "کله چې یو کارکوونکی دې کاتې ته راشي، ځانګړی رول ورکولای شئ.",
  current: "ځانګړی رول",
  presetOnly: "چمتو رول کارول",
  presetOnlyHint: "د غړي د چمتو رول اجازې بېرته ورکوي",
  noMatching: "د دې غړي لپاره له «{role}» څخه ځانګړی رول جوړ کړئ.",
  memberUnavailable: "دې غړي ته اوس ځانګړی رول نه شي ورکول کېدای.",
  assigned: "{count} غړي · {role}",
  delete: "رول ړنګول",
  deleteBody: "«{name}» ړنګ کړئ؟ له ړنګولو وروسته دا رول غړو ته نه شئ ورکولای.",
  deleteAssigned: "تر ړنګولو مخکې دا رول له غړو او پاتې بلنو څخه لرې کړئ.",
  pendingInvites: "د دې رول لپاره بلنې پاتې دي. د لاسرسي له زیاتولو مخکې یې لغوه کړئ یا د اعتبار تر پای پورې انتظار وکړئ.",
  unavailable: "ځانګړي رولونه پورته نه شول. انټرنېټ وګورئ او بیا هڅه وکړئ.",
  ownerOnly: "د کاتې خاوند د انټرنېټ له لارې ځانګړي رولونه اداره کولای شي.",
  changed: "بدلون تایید نه شو. رولونه تازه کړئ چې وګورئ څه خوندي شول.",
  saved: "رول خوندي شو",
  assignedSaved: "د غړي رول تازه شو",
  deleted: "رول ړنګ شو",
  duplicate: "په دې نوم یو رول لا شته.",
  limit: "د دې کاتې ځانګړي رولونه تر ټاکلي حده رسېدلي دي.",
  "entry.create": "راکړې ورکړې زیاتول",
  "entry.amend": "راکړې ورکړې سمول، ارزول او تصفیه کول",
  "entry.delete": "راکړې ورکړې ړنګول یا یې د ړنګولو غوښتنه",
  "person.add": "پېرېدونکی زیاتول",
  "person.edit": "پېرېدونکي سمول او زېرمه کول",
  "group.manage": "د پېرېدونکو ډلې اداره کول",
  "tally_note.add": "د راکړې ورکړې یادښت زیاتول",
  "tally_note.remove": "د راکړې ورکړې یادښت ړنګول",
  "vault.settings": "د کاتې امستنې بدلول",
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
