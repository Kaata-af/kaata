// The number a shop gives a customer, usually the page in its paper book. In Dari and
// Pashto the label says «در دفتر» and «په کتابچه کې», because «شمارهٔ مشتری» alone is
// also how people ask for somebody's phone number.
//
// Only words, no imports: the website shows the same ones.

const en = {
  label: "Customer number (optional)",
  hint: "If the customer is on page 25 of your paper book, write 25.",
  short: "Customer number",
  invalid: "Write only a number from 1 to 999999.",
  without: "No number",
  keep: "Keep {number}",
  taken: "Number {number} is already in use:",
  removed: "removed from the list",
  takenHow: "You can still use it, or write another number.",
  addSame: "Add with the same number",
  saveSame: "Save with the same number",
  full: "Automatic numbers end at 999999. Write a number yourself if you want one.",
  got: "This customer got number {number}.",
  autoLabel: "Give new customers a number",
  autoHint: "Each new customer gets the next number, and you can change or clear it.",
  autoOn: "New customers now get a number.",
  autoOff: "New customers no longer get a number.",
  autoFailed: "This could not be saved. Try again.",
  given: "Customer number changed",
  cleared: "Customer number removed",
};
export type CustomerNumberWord = keyof typeof en;
type Copy = Record<CustomerNumberWord, string>;

const fa: Copy = {
  label: "شمارهٔ مشتری در دفتر (اختیاری)",
  hint: "اگر مشتری در صفحهٔ 25 دفتر کاغذی شما است، 25 بنویسید.",
  short: "شمارهٔ مشتری در دفتر",
  invalid: "فقط یک عدد از 1 تا 999999 بنویسید.",
  without: "بدون شماره",
  keep: "همان {number} بماند",
  taken: "شمارهٔ {number} از قبل استفاده شده است:",
  removed: "حذف‌شده از فهرست",
  takenHow: "می‌توانید همین شماره را بدهید یا شمارهٔ دیگری بنویسید.",
  addSame: "افزودن با همین شماره",
  saveSame: "ذخیره با همین شماره",
  full: "شماره‌های خودکار در 999999 تمام می‌شود. اگر شماره می‌خواهید، خودتان بنویسید.",
  got: "شمارهٔ این مشتری در دفتر {number} شد.",
  autoLabel: "شمارهٔ خودکار برای مشتری جدید",
  autoHint: "هر مشتری جدید شمارهٔ بعدی دفتر را می‌گیرد و می‌توانید آن را تغییر دهید یا پاک کنید.",
  autoOn: "مشتری‌های جدید حالا شماره می‌گیرند.",
  autoOff: "مشتری‌های جدید دیگر شماره نمی‌گیرند.",
  autoFailed: "ذخیره نشد. دوباره تلاش کنید.",
  given: "شمارهٔ مشتری در دفتر تغییر کرد",
  cleared: "شمارهٔ مشتری در دفتر پاک شد",
};

const ps: Copy = {
  label: "په کتابچه کې د پېرودونکي شمېره (اختیاري)",
  hint: "که پېرودونکی ستاسو د کاغذي کتابچې په 25 مخ کې وي، 25 ولیکئ.",
  short: "په کتابچه کې د پېرودونکي شمېره",
  invalid: "یوازې له 1 تر 999999 پورې یو عدد ولیکئ.",
  without: "بې شمېرې",
  keep: "{number} دې پاتې شي",
  taken: "{number} شمېره له مخکې کارول شوې ده:",
  removed: "له لېسته لرې شوی",
  takenHow: "همدا شمېره ورکولی شئ، یا بله شمېره ولیکئ.",
  addSame: "په همدې شمېره یې زیات کړئ",
  saveSame: "په همدې شمېره یې خوندي کړئ",
  full: "اتومات شمېرې په 999999 کې پای ته رسېږي. که شمېره غواړئ، پخپله یې ولیکئ.",
  got: "په کتابچه کې د دې پېرودونکي شمېره {number} شوه.",
  autoLabel: "نوي پېرودونکي ته اتومات شمېره",
  autoHint: "هر نوی پېرودونکی د کتابچې راتلونکې شمېره اخلي او تاسو یې بدلولی یا پاکولی شئ.",
  autoOn: "نوي پېرودونکي اوس شمېره اخلي.",
  autoOff: "نوي پېرودونکي نور شمېره نه اخلي.",
  autoFailed: "خوندي نه شو. بیا هڅه وکړئ.",
  given: "په کتابچه کې د پېرودونکي شمېره بدله شوه",
  cleared: "په کتابچه کې د پېرودونکي شمېره پاکه شوه",
};

export const customerNumberCopy = { en, fa, ps };
