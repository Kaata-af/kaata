import type { LocaleCode } from "./i18n";

const en = {
  title: "Roles and feature access",
  roleHint:
    "Roles control what a member can do. The owner grants access to Books and Inventory separately.",
  inventory: "Inventory access",
  inventoryHint:
    "Limited roles can’t open Inventory. Stock changes and new product photos require the member’s own Gold plan.",
  legacyHint:
    "This member has the inventory access from their previous role. Choose a level to set it explicitly.",
  books: "Cash, bills and income & expenses",
  booksHint:
    "This setting controls access to all three books. The member’s role controls whether they can add, edit or delete entries.",
  booksSaved: "Book access updated.",
  inventorySaved: "Inventory access updated.",
  hidden: "Hidden",
  hiddenHint: "Keep the catalog and stock quantities private.",
  view: "View",
  viewHint: "See products and stock quantities.",
  use: "Record stock on entries",
  useHint: "View stock and use existing products on permitted tallies and bills with Gold.",
  manage: "Manage stock",
  manageHint: "Use products, add or edit products, and adjust quantities with Gold.",
};

export const featureAccessCopy: Record<LocaleCode, typeof en> = {
  en,
  fa: {
    title: "نقش‌ها و دسترسی‌ها",
    roleHint:
      "نقش عضو کارهایی را که می‌تواند انجام دهد تعیین می‌کند. مالک می‌تواند دسترسی به دفترها و موجودی را هم تعیین کند.",
    inventory: "دسترسی به موجودی",
    inventoryHint:
      "نقش‌های محدود موجودی را نمی‌بینند. برای تغییر موجودی و افزودن عکس محصول، اشتراک طلایی خود عضو لازم است.",
    legacyHint:
      "این عضو دسترسی موجودی نقش قبلی‌اش را دارد. برای تعیین دسترسی، یک سطح را انتخاب کنید.",
    books: "صندوق، بل‌ها و دخل و خرچ",
    booksHint:
      "این گزینه دسترسی به هر سه دفتر را تعیین می‌کند. نقش عضو اجازهٔ افزودن، ویرایش یا حذف ثبت‌ها را تعیین می‌کند.",
    booksSaved: "دسترسی به دفترها تغییر کرد.",
    inventorySaved: "دسترسی به موجودی تغییر کرد.",
    hidden: "پنهان",
    hiddenHint: "فهرست اجناس و مقدار موجودی پنهان می‌ماند.",
    view: "دیدن",
    viewHint: "اجناس و مقدار موجودی را ببیند.",
    use: "ثبت اجناس در معامله",
    useHint: "با اشتراک طلایی، اجناس موجود را در معامله‌ها و بل‌های مجاز ثبت کند.",
    manage: "مدیریت موجودی",
    manageHint: "با اشتراک طلایی، اجناس را ثبت، اضافه یا ویرایش کند و مقدار موجودی را تغییر دهد.",
  },
  ps: {
    title: "رولونه او لاسرسی",
    roleHint: "د غړي رول ټاکي چې څه کولای شي. مالک د دفترونو او زېرمتون لاسرسی هم ټاکلای شي.",
    inventory: "زېرمتون ته لاسرسی",
    inventoryHint:
      "محدود رولونه زېرمتون نشي پرانیستلای. د توکو د شمېر بدلول او د توکو انځورونه د غړي خپل طلایي ګډون ته اړتیا لري.",
    legacyHint:
      "دا غړی د خپل پخواني رول له مخې زېرمتون ته لاسرسی لري. د نوي لاسرسي د ټاکلو لپاره یوه کچه وټاکئ.",
    books: "نغدي، بېلونه، عاید او لګښتونه",
    booksHint:
      "دا امستنه درې واړو دفترونو ته لاسرسی ټاکي. د غړي رول ټاکي چې ثبتونه زیاتول، سمول یا ړنګولای شي که نه.",
    booksSaved: "دفترونو ته لاسرسی بدل شو.",
    inventorySaved: "زېرمتون ته لاسرسی بدل شو.",
    hidden: "پټ",
    hiddenHint: "د توکو نوملړ او شمېر پټ وي.",
    view: "کتل",
    viewHint: "توکي او د زېرمتون شمېر کتلای شي.",
    use: "توکي په ثبت کې کارول",
    useHint:
      "له طلایي ګډون سره شته توکي په هغو راکړو ورکړو او بېلونو کې کارولای شي چې اجازه یې لري.",
    manage: "د زېرمتون اداره",
    manageHint: "له طلایي ګډون سره توکي کارول، زیاتول او سمولای شي او د توکو شمېر بدلولای شي.",
  },
};
