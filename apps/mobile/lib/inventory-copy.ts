import type { LocaleCode } from "./i18n";

export const inventoryHomeCopy = {
  en: { title: "Inventory", hint: "Products & stock" },
  fa: { title: "موجودی", hint: "اجناس و موجودی" },
  ps: { title: "توکي", hint: "توکي او زېرمه" },
};

const labels = {
  create: ["Add product", "افزودن جنس", "توکی زیاتول"],
  edit: ["Edit product", "ویرایش جنس", "د توکي سمون"],
  empty: ["No products yet", "هنوز جنسی ثبت نشده", "تر اوسه توکي نشته"],
  intro: [
    "Enter the stock you have now. Choose products on a sale, purchase or tally to update the count.",
    "موجودی فعلی را وارد کنید. برای تغییر خودکار موجودی، هنگام فروش، خرید یا ثبت حساب جنس را انتخاب کنید.",
    "اوسنۍ زېرمه ثبت کړئ. د پلور، پېرود یا حساب ثبت پر وخت توکي وټاکئ چې شمېر یې پخپله بدل شي.",
  ],
  readOnly: [
    "An editor can add products here.",
    "ویرایشگر می‌تواند اینجا جنس اضافه کند.",
    "سموونکی دلته توکي زیاتولی شي.",
  ],
  noResults: ["No matching products", "جنس مورد نظر یافت نشد", "ورته توکي ونه موندل شول"],
  search: ["Search name, code or category", "جستجوی نام، کُد یا دسته", "نوم، کوډ یا ډله ولټوئ"],
  active: ["Products", "اجناس", "توکي"],
  low: ["Low stock", "رو به اتمام", "لږ پاتې"],
  out: ["Out of stock", "تمام شده", "خلاص شوي"],
  below: ["Negative stock", "موجودی منفی", "منفي زېرمه"],
  archived: ["Archived", "آرشیف‌شده", "آرشیف شوي"],
  archive: ["Archive product", "آرشیف جنس", "توکی آرشیف کړئ"],
  restore: ["Restore product", "بازگرداندن جنس", "توکی بېرته راګرځول"],
  archiveHint: [
    "This hides the product from new entries. Its stock and history stay in this Kaata.",
    "جنس از فهرست ثبت جدید پنهان می‌شود. موجودی و سابقهٔ آن در این کاته باقی می‌ماند.",
    "دا توکی د نوي ثبت له لېست څخه پټېږي. زېرمه او مخینه یې په دې کاټه کې پاتې کېږي.",
  ],
  name: ["Product name", "نام جنس", "د توکي نوم"],
  unit: ["Unit", "واحد", "واحد"],
  piece: ["piece", "عدد", "دانه"],
  unitHint: ["piece, kg, box…", "عدد، کیلو، کارتن…", "دانه، کیلو، کارټن…"],
  sku: ["Product code (optional)", "کُد جنس (اختیاری)", "د توکي کوډ (اختیاري)"],
  duplicate: [
    "This code is already in use.",
    "این کُد قبلاً استفاده شده است.",
    "دا کوډ مخکې کارول شوی.",
  ],
  opening: ["Opening stock", "موجودی اولیه", "لومړنۍ زېرمه"],
  openingHint: [
    "The unit and opening stock stay fixed. Use a stock adjustment for later corrections.",
    "واحد و موجودی اولیه ثابت می‌مانند. برای اصلاح موجودی از تنظیم موجودی استفاده کنید.",
    "واحد او لومړنۍ زېرمه ثابت پاتې کېږي. د سمون لپاره زېرمه تنظیم کړئ.",
  ],
  lowLevel: ["Low stock at", "حد کمبود موجودی", "د کمې زېرمې کچه"],
  prices: ["Default unit prices", "قیمت پیش‌فرض هر واحد", "د هر واحد لومړنۍ بیې"],
  salePrice: ["Selling price", "قیمت فروش", "د پلور بیه"],
  costPrice: ["Purchase cost", "قیمت خرید", "د پېرود بیه"],
  currencyHint: [
    "Enter prices in the new currency.",
    "قیمت‌ها را به ارز جدید وارد کنید.",
    "بیې په نوي اسعارو کې ولیکئ.",
  ],
  invalidProduct: [
    "Check the name, unit and field lengths.",
    "نام، واحد و طول متن‌ها را بررسی کنید.",
    "نوم، واحد او د متن اوږدوالی وګورئ.",
  ],
  invalidQty: [
    "Use up to 999,999.999 and three decimal places.",
    "حداکثر 999,999.999 با سه رقم اعشاری وارد کنید.",
    "تر 999,999.999 پورې په درې اعشاریه ځایونو کې ولیکئ.",
  ],
  invalidPrice: [
    "Use a valid price with up to two decimal places.",
    "قیمت معتبر با حداکثر دو رقم اعشاری وارد کنید.",
    "سمه بیه تر دوو اعشاریه ځایونو ولیکئ.",
  ],
  onHand: ["In stock", "موجودی فعلی", "شته زېرمه"],
  negative: [
    "Stock will be negative. Check the quantity or record a missing delivery.",
    "موجودی منفی می‌شود. تعداد را بررسی کنید یا جنس ورودی ثبت‌نشده را اضافه کنید.",
    "زېرمه به منفي شي. شمېر وګورئ یا ناثبت شوي ورغلي توکي ثبت کړئ.",
  ],
  adjust: ["Adjust stock", "تنظیم موجودی", "زېرمه تنظیم کړئ"],
  adjustment: ["Stock adjustment", "تنظیم موجودی", "د زېرمې سمون"],
  stockIn: ["Stock in", "ورود جنس", "ننوتلي توکي"],
  stockOut: ["Stock out", "خروج جنس", "وتلي توکي"],
  qty: ["Quantity", "مقدار", "اندازه"],
  reason: ["Reason", "دلیل", "لامل"],
  reasonHint: [
    "Damage, returns, recount…",
    "خرابی، برگشت، شمارش مجدد…",
    "خرابي، بېرته راتګ، بیا شمېرنه…",
  ],
  changeHint: [
    "This only changes stock. Record sales and purchases in Transactions.",
    "فقط موجودی تغییر می‌کند. فروش و خرید را در معاملات ثبت کنید.",
    "یوازې زېرمه بدلېږي. پلور او پېرود په راکړو ورکړو کې ثبت کړئ.",
  ],
  needReason: [
    "Add a reason, up to 250 characters.",
    "دلیل را تا 250 حرف وارد کنید.",
    "تر 250 تورو پورې لامل ولیکئ.",
  ],
  after: ["After saving", "پس از ذخیره", "له خوندي کولو وروسته"],
  history: ["Stock history", "سابقهٔ موجودی", "د زېرمې مخینه"],
  private: ["Customer tally", "حساب مشتری", "د پېرېدونکي حساب"],
  shared: ["Shared tally", "حساب مشترک", "ګډ حساب"],
  privacy: [
    "Stock details stay in this Kaata.",
    "جزئیات موجودی فقط در این کاته می‌ماند.",
    "د زېرمې جزئیات په همدې کاټه کې پاتې کېږي.",
  ],
  select: ["Choose products", "انتخاب اجناس", "توکي وټاکئ"],
  products: ["Products (optional)", "اجناس (اختیاری)", "توکي (اختیاري)"],
  untracked: ["No products selected", "جنسی انتخاب نشده", "هېڅ توکي نه دي غوره شوي"],
  price: ["Unit price", "قیمت واحد", "د واحد بیه"],
  apply: ["Apply selection", "اعمال انتخاب", "ټاکنه عملي کړئ"],
  total: ["Product total", "مجموع اجناس", "د توکو ټولیزه بیه"],
  useTotal: ["Use product total", "استفاده از مجموع اجناس", "د توکو ټولیزه بیه وکاروئ"],
  tooLarge: [
    "The product total exceeds the amount limit.",
    "مجموع اجناس از حد مبلغ بیشتر است.",
    "د توکو ټولیزه بیه له ټاکلي حد څخه لوړه ده.",
  ],
  missingPrice: [
    "No price set. Enter the amount manually.",
    "قیمت تعیین نشده است. مبلغ را وارد کنید.",
    "بیه نه ده ټاکل شوې. اندازه په لاس ولیکئ.",
  ],
  selectHint: [
    "Choose only products that change stock. Leave this empty for money alone.",
    "فقط اجناسی را که موجودی‌شان تغییر می‌کند انتخاب کنید. برای پول نقد این بخش را خالی بگذارید.",
    "یوازې هغه توکي وټاکئ چې زېرمه یې بدلېږي. یوازې د پیسو لپاره یې تش پرېږدئ.",
  ],
  remove: ["Remove product", "حذف از انتخاب", "توکی لرې کړئ"],
  limit: ["Choose up to 50 products.", "حداکثر 50 جنس انتخاب کنید.", "تر 50 توکو ټاکلی شئ."],
  invalidLine: [
    "Check quantities and prices.",
    "مقدار و قیمت اجناس را بررسی کنید.",
    "اندازې او بیې وګورئ.",
  ],
  newCurrency: [
    "Review product prices in the new currency before saving.",
    "پیش از ذخیره قیمت‌ها را به ارز جدید بررسی کنید.",
    "له خوندي کولو مخکې د توکو بیې په نوي اسعارو کې وګورئ.",
  ],
  unmatch: [
    "Only sales and purchases change stock. Remove products to save this type.",
    "فقط فروش و خرید موجودی را تغییر می‌دهند. برای ثبت این نوع، اجناس را از انتخاب حذف کنید.",
    "یوازې پلور او پېرود زېرمه بدلوي. د دې ډول د ثبت لپاره توکي لرې کړئ.",
  ],
  missing: ["Unavailable product", "جنس در دسترس نیست", "توکی نشته"],
  failed: ["Couldn't load inventory.", "دریافت موجودی ممکن نشد.", "زېرمه رانغله."],
  unavailable: [
    "Inventory is unavailable for this Kaata.",
    "موجودی برای این کاته در دسترس نیست.",
    "د دې کاټې زېرمه نشته.",
  ],
  saveFailed: [
    "Couldn't save. Refresh and check your access and the current stock.",
    "ذخیره نشد. تازه کنید و دسترسی و موجودی فعلی را بررسی کنید.",
    "خوندي نه شو. بیا تازه کړئ او خپل لاسرسی او اوسنۍ زېرمه وګورئ.",
  ],
  review: ["Review inventory changes", "بررسی تغییرات موجودی", "د زېرمې بدلونونه وګورئ"],
  reviewHint: [
    "These changes are on this phone. They affect the counts shown here.",
    "این تغییرات روی این گوشی است و در موجودی نمایش‌داده‌شده حساب می‌شود.",
    "دا بدلونونه په دې موبایل کې دي او دلته په ښکاره شوې زېرمه کې شمېرل کېږي.",
  ],
  discard: [
    "Discard this unsynced inventory change? The synced version will be kept.",
    "تغییر همگام‌نشدهٔ موجودی لغو شود؟ نسخهٔ همگام‌شده باقی می‌ماند.",
    "د زېرمې نالېږل شوی بدلون لرې شي؟ همغږې شوې بڼه به پاتې وي.",
  ],
} as const;

type InventoryCopy = Record<keyof typeof labels, string>;
function language(index: 0 | 1 | 2): InventoryCopy {
  return Object.fromEntries(
    Object.entries(labels).map(([key, values]) => [key, values[index]]),
  ) as InventoryCopy;
}
export const inventoryCopy: Record<LocaleCode, InventoryCopy> = {
  en: language(0),
  fa: language(1),
  ps: language(2),
};
