import type { Lang } from "../../lib/i18n";

// The phone app's own words for selecting, and the web's for what is selected.
const en = {
  select: "Select",
  count: "{count} selected",
  all: "Select all",
  none: "Deselect all",
  done: "Done",
  empty: "Tap items to select them",
  remove: "Remove",
  removeOne: "Remove 1 person?",
  removeMany: "Remove {count} people?",
  removeHelp: "They leave your list with their history. You can restore them from Removed people.",
  removedOne: "1 person removed",
  removedMany: "{count} people removed",
  staying: "Shared accounts stay in the list: {names}. Close them first.",
  delete: "Delete",
  deleteOne: "Delete 1 entry?",
  deleteMany: "Delete {count} entries?",
  deleteHelp: "The balances will update. This can’t be undone.",
  deletedOne: "1 entry deleted",
  deletedMany: "{count} entries deleted",
};
export const selectionCopy: Record<Lang, typeof en> = {
  en,
  fa: {
    select: "انتخاب",
    count: "{count} انتخاب شده",
    all: "انتخاب همه",
    none: "لغو انتخاب همه",
    done: "تمام",
    empty: "برای انتخاب موارد، روی آن‌ها ضربه بزنید",
    remove: "برداشتن",
    removeOne: "1 شخص برداشته شود؟",
    removeMany: "{count} شخص برداشته شود؟",
    removeHelp:
      "با تاریخچه‌شان از فهرست شما برداشته می‌شوند. می‌توانید آن‌ها را از بخش اشخاص حذف‌شده برگردانید.",
    removedOne: "1 شخص برداشته شد",
    removedMany: "{count} شخص برداشته شد",
    staying: "حساب‌های مشترک در فهرست می‌مانند: {names}. اول آن‌ها را ببندید.",
    delete: "حذف",
    deleteOne: "1 ثبت حذف شود؟",
    deleteMany: "{count} ثبت حذف شود؟",
    deleteHelp: "بیلانس‌ها تغییر می‌کنند. این کار قابل برگشت نیست.",
    deletedOne: "1 ثبت حذف شد",
    deletedMany: "{count} ثبت حذف شد",
  },
  ps: {
    select: "غوره کړئ",
    count: "{count} غوره شوي",
    all: "ټول غوره کړئ",
    none: "د ټولو ټاکنه لرې کړئ",
    done: "بشپړ شو",
    empty: "د توکو د غوره کولو لپاره پرې ټک وکړئ",
    remove: "لرې کړئ",
    removeOne: "1 کس لرې شي؟",
    removeMany: "{count} کسان لرې شي؟",
    removeHelp:
      "له خپلې تاریخچې سره ستاسو له لېست څخه لرې کېږي. د «لرې شوي کسان» له برخې یې بېرته راوستلی شئ.",
    removedOne: "1 کس لرې شو",
    removedMany: "{count} کسان لرې شول",
    staying: "ګډ حسابونه په لېست کې پاتې کېږي: {names}. لومړی یې وتړئ.",
    delete: "ړنګ کړئ",
    deleteOne: "1 ثبت ړنګ شي؟",
    deleteMany: "{count} ثبتونه ړنګ شي؟",
    deleteHelp: "بیلانسونه به نوي شي. دا کار بېرته نه شي راګرځېدای.",
    deletedOne: "1 ثبت ړنګ شو",
    deletedMany: "{count} ثبتونه ړنګ شول",
  },
};
export function counted(count: number, one: string, many: string) {
  return count === 1 ? one : many.replace("{count}", String(count));
}
