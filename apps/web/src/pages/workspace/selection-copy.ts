import type { Lang } from "../../lib/i18n";

// The phone app's own words for selecting.
const en = {
  select: "Select",
  count: "{count} selected",
  all: "Select all",
  none: "Deselect all",
  done: "Done",
  empty: "Tap items to select them",
  removeMany: "Remove {count} customers from your list?",
  removeHelp: "Their tallies stay, and you can bring them back.",
  back: "{name} is back in your list",
  backMany: "{count} customers are back in your list",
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
    removeMany: "{count} مشتری از فهرست شما حذف شود؟",
    removeHelp: "ثبت‌ها می‌ماند و می‌توانید آن‌ها را دوباره بیاورید.",
    back: "{name} دوباره در فهرست شما است",
    backMany: "{count} مشتری دوباره در فهرست شما است",
  },
  ps: {
    select: "غوره کړئ",
    count: "{count} غوره شوي",
    all: "ټول غوره کړئ",
    none: "د ټولو ټاکنه لرې کړئ",
    done: "بشپړ شو",
    empty: "د توکو د غوره کولو لپاره پرې ټک وکړئ",
    removeMany: "{count} پېرودونکي ستاسو له لېسته لرې شي؟",
    removeHelp: "ثبتونه پاتې کېږي او بېرته یې راوستلی شئ.",
    back: "{name} بېرته ستاسو په لېست کې دی",
    backMany: "{count} پېرودونکي بېرته ستاسو په لېست کې دي",
  },
};
export function counted(count: number, one: string, many: string) {
  return count === 1 && one ? one : many.replace("{count}", String(count));
}
