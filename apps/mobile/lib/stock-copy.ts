import type { LocaleCode } from "./i18n";

// The words of the new Inventory, Dari first: short, plain, and the same verb for
// the same thing on every screen. Counts, prices and number fields have English
// digits in all three languages (lib/stock-text.ts).
//
// Pashto to check with a native speaker: qalam (قلمه), per (في), cashTaken,
// turnOn, belowZero, goods (زېرمه, because the page itself is already called توکي). The unit names پتنوس and قطۍ are listed in inventory-units.ts.
const words = {
  // dari, english, pashto
  sell: ["فروش", "Sell", "پلور"],
  buy: ["خرید", "Buy", "پېرود"],
  correct: ["اصلاح موجودی", "Correct stock", "زېرمه سمول"],
  goods: ["اجناس", "Products", "زېرمه"],
  product: ["جنس", "Product", "توکی"],
  search: ["نام یا بارکُد جنس", "Product name or barcode", "د توکي نوم یا بارکوډ"],
  clear: ["پاک کردن", "Clear", "پاکول"],
  openProduct: ["دیدن جنس", "View product", "توکی کتل"],
  addProduct: ["افزودن جنس", "Add product", "توکی زیاتول"],
  per: ["فی {unit}", "per {unit}", "في {unit}"],
  noPrice: ["بدون قیمت", "No price", "بې بیې"],
  close: ["بستن", "Close", "بندول"],
  more: ["بیشتر", "More", "نور"],
  needsGold: ["با کاتا گولد", "with Kaata Gold", "له کاټه ګولډ سره"],

  // What is left
  left: ["مانده", "Left", "پاتې"],
  all: ["همه", "All", "ټول"],
  low: ["کم مانده", "Low", "لږ پاتې"],
  out: ["تمام شده", "Sold out", "خلاص شوی"],
  belowZero: ["زیر صفر", "Below zero", "تر صفر ښکته"],
  removed: ["حذف‌شده از فهرست", "Removed from the list", "له لېسته لرې شوی"],
  altogether: ["همه با هم {count}", "{count} altogether", "ټول {count}"],
  lowAt: ["کم مانده یعنی {count} یا کمتر", "Low means {count} or less", "لږ یعنې {count} یا کم"],
  value: ["ارزش موجودی", "Stock value", "د زېرمې ارزښت"],
  valueWithout: [
    "بدون {count} جنس که قیمت خرید ندارد",
    "Without {count} that have no purchase cost",
    "پرته له {count} توکو چې د پېرود بیه نه لري",
  ],
  valueBelow: [
    "بدون {count} جنس که زیر صفر است",
    "Without {count} below zero",
    "پرته له {count} توکو چې تر صفر ښکته دي",
  ],
  valueNone: [
    "قیمت خرید اجناس را بنویسید تا ارزش موجودی را ببینید.",
    "Write what your products cost you to see their value.",
    "د توکو د پېرود بیه ولیکئ چې د زېرمې ارزښت ووینئ.",
  ],
  sort: ["ترتیب اجناس", "Sort products", "د توکو ترتیب"],
  pinned: ["سنجاق شده", "Pinned", "ټینګ شوی"],
  pin: ["سنجاق کردن در بالا", "Pin to top", "په سر کې ټینګول"],
  unpin: ["برداشتن سنجاق", "Unpin", "له سر څخه لرې کول"],

  // Selling
  add: ["افزودن به بل", "Add to bill", "بل ته زیاتول"],
  fewer: ["یکی کمتر", "One less", "یو کم"],
  oneMore: ["یکی بیشتر", "One more", "یو زیات"],
  quantity: ["مقدار", "Quantity", "اندازه"],
  inBill: ["در بل: {count}", "In the bill: {count}", "په بل کې: {count}"],
  bill: ["بل", "Bill", "بل"],
  billTitle: ["بل فروش", "Sales bill", "د پلور بل"],
  items: ["{n} قلم", "{n} items", "{n} قلمه"],
  oneItem: ["{n} قلم", "{n} item", "{n} قلم"],
  onlyLeft: ["فقط {count} مانده", "Only {count} left", "یوازې {count} پاتې"],
  amountOnly: ["فروش بدون جنس", "Sell without a product", "بې توکي پلور"],
  amountLine: ["فقط مبلغ", "Amount only", "یوازې مبلغ"],
  amountOnlyHint: [
    "فقط مبلغ را بنویسید. موجودی تغییر نمی‌کند.",
    "Just write the amount. Your stock stays as it is.",
    "یوازې اندازه ولیکئ. زېرمه نه بدلېږي.",
  ],
  addHint: ["نام و قیمت بس است.", "A name and a price are enough.", "نوم او بیه بس دي."],
  sellEmpty: ["هنوز جنسی ندارید", "No products yet", "تر اوسه توکي نه لرئ"],
  sellEmptyHint: [
    "با یکی از این دو شروع کنید.",
    "Start with one of these.",
    "له دې دواړو په یوه پیل وکړئ.",
  ],
  noneHere: ["هیچ جنسی اینجا نیست", "Nothing here", "دلته هېڅ توکی نشته"],
  showAll: ["دیدن همه", "Show all", "ټول کتل"],
  notFound: ["«{text}» در فهرست نیست", "“{text}” is not in your list", "«{text}» په لېست کې نشته"],
  price: ["قیمت", "Price", "بیه"],
  removeLine: ["حذف از بل", "Remove from bill", "له بل لرې کول"],
  addLine: ["جنس دیگر", "Another product", "بل توکی"],
  discount: ["تخفیف", "Discount", "تخفیف"],
  total: ["جمله", "Total", "ټول"],
  cashTaken: ["نقد گرفتم", "Cash received", "نغدې مې واخیستې"],
  onlineTaken: ["آنلاین گرفتم", "Paid online", "آنلاین مې واخیستې"],
  onAccount: ["به حساب مشتری", "On account", "د پېرودونکي پر حساب"],
  customer: ["مشتری", "Customer", "پېرودونکی"],
  billMore: ["شماره و یادداشت", "Number and note", "شمېره او یادښت"],
  emptyBill: ["خالی کردن بل", "Empty the bill", "بل تشول"],
  billEmptied: ["بل خالی شد", "The bill is empty now", "بل تش شو"],
  writePrice: ["قیمت {name} را بنویسید.", "Write the price of {name}.", "د {name} بیه ولیکئ."],
  writeQuantity: [
    "مقدار {name} را بنویسید.",
    "Write the quantity of {name}.",
    "د {name} اندازه ولیکئ.",
  ],
  listPrice: ["قیمت در فهرست: {price}", "Price in your list: {price}", "په لېست کې بیه: {price}"],
  lineName: ["نام، اگر بخواهید", "Name, if you like", "نوم، که غواړئ"],
  soldOut: ["تمام شده است", "None left", "خلاص شوی دی"],
  paidNow: ["همین حالا چقدر گرفتید؟", "How much did you get now?", "همدا اوس مو څومره واخیستل؟"],
  goesOnAccount: [
    "به حساب {name} می‌ماند",
    "Goes on {name}’s account",
    "د {name} پر حساب پاتې کېږي",
  ],
  cash: ["نقد", "Cash", "نغدې"],
  online: ["آنلاین", "Online", "آنلاین"],

  // One product
  unitsAndPrices: ["واحدها و قیمت‌ها", "Sizes and prices", "واحدونه او بیې"],
  sellingPrice: ["قیمت فروش", "Selling price", "د پلور بیه"],
  purchaseCost: ["قیمت خرید", "Purchase cost", "د پېرود بیه"],
  addUnits: [
    "کارتن و دانه را جدا می‌فروشید؟",
    "Do you sell cartons and single pieces?",
    "کارتن او دانې جلا پلورئ؟",
  ],
  change: ["تغییر", "Change", "بدلول"],
  history: ["سابقه", "History", "مخینه"],
  wholeHistory: ["همهٔ سابقه", "Whole history", "ټوله مخینه"],
  dayEnd: ["آخر روز: {count}", "End of day: {count}", "د ورځې پای: {count}"],

  // Sizes
  sizes: ["واحدهای فروش", "Sizes", "د پلور واحدونه"],
  howManyIn: [
    "در {big} چند {small} است؟",
    "How many {small} are in {big}?",
    "په {big} کې څو {small} دي؟",
  ],
  howMany: ["چند تا؟", "How many?", "څو؟"],
  unitName: ["نام واحد", "Size name", "د واحد نوم"],
  original: ["واحد اصلی", "Original unit", "اصلي واحد"],
  smaller: ["واحد خردتر از {unit}", "Smaller than {unit}", "تر {unit} کوچنی واحد"],
  bigger: ["واحد کلان‌تر از {unit}", "Bigger than {unit}", "تر {unit} لوی واحد"],
  nameIt: ["نام واحد را انتخاب کنید.", "Choose a name for the size.", "د واحد نوم وټاکئ."],
  removeUnit: ["حذف {unit}", "Remove {unit}", "{unit} لرې کول"],
  soItIs: ["پس", "So", "نو"],
  stockThen: ["موجودی شما: {count}", "Your stock: {count}", "ستاسو زېرمه: {count}"],
  unitPrices: ["قیمت فروش هر واحد", "Selling price of each", "د هر واحد د پلور بیه"],
  workedOut: [
    "اگر خالی بماند، کاتا خودش حساب می‌کند.",
    "Leave it empty and Kaata works it out.",
    "که تش پاتې شي، کاټه یې پخپله حسابوي.",
  ],
  fixedAfter: [
    "بعد از ذخیره، {sentence} دیگر عوض نمی‌شود.",
    "Once saved, {sentence} can’t change any more.",
    "له خوندي کولو وروسته {sentence} نور نه بدلېږي.",
  ],
  unfinished: [
    "تعداد هر واحد را بنویسید، از 2 به بالا.",
    "Write how many are in each, 2 or more.",
    "د هر واحد شمېر ولیکئ، له 2 پورته.",
  ],
  uneven: [
    "{count} ثبت شده است، و با این تعداد {small} پوره نمی‌شود.",
    "{count} is recorded, and with this number that isn’t a whole {small}.",
    "{count} ثبت شوي، او په دې شمېر {small} پوره نه کېږي.",
  ],
  save: ["ذخیره", "Save", "خوندي کول"],
  sizesSaved: ["واحدها ذخیره شد", "Sizes saved", "واحدونه خوندي شول"],
  counted: [
    "با این واحدها خرید و فروش شده است. مقدار آن‌ها دیگر عوض نمی‌شود.",
    "These sizes were already bought or sold. How much they hold can’t change any more.",
    "په دې واحدونو پېر او پلور شوی. د هغو اندازه نور نه بدلېږي.",
  ],

  // Before the first size
  turnOnTitle: [
    "کارتن و دانه در این کاتا روشن شود؟",
    "Turn on sizes for this kaata?",
    "کارتن او دانه په دې کاټه کې چالان شي؟",
  ],
  turnOnSync: [
    "اول کاتا را در هر تلفون باز کنید تا همهٔ ثبت‌ها فرستاده شود.",
    "First open Kaata on every phone, so that everything is sent.",
    "لومړی کاټه په هر ټیلیفون کې پرانیزئ چې ټول ثبتونه ولېږل شي.",
  ],
  turnOnClosed: [
    "تا وقتی یک تلفون به‌روز نشود، {inventory} و {daybook} این کاتا در آن بسته می‌ماند. حساب‌های شما محفوظ است.",
    "Until a phone is updated, {inventory} and {daybook} of this kaata stay closed on it. Your records are safe.",
    "تر هغه چې یو ټیلیفون نوی نه شي، د دې کاټې {inventory} او {daybook} پکې تړلي وي. ستاسو حسابونه خوندي دي.",
  ],
  phones: ["تلفون‌های این کاتا", "Phones of this kaata", "د دې کاټې ټیلیفونونه"],
  mustUpdate: ["باید به‌روز شود", "Must be updated", "باید نوی شي"],
  lookYourself: ["خودتان ببینید", "Check it yourself", "پخپله یې وګورئ"],
  ready: ["آماده", "Ready", "چمتو"],
  noVersion: ["نسخه معلوم نیست", "Version not known", "نسخه نه ده معلومه"],
  checking: ["تلفون‌ها دیده می‌شود…", "Checking the phones…", "ټیلیفونونه کتل کېږي…"],
  checkFailed: [
    "تلفون‌ها دیده نشد. انترنت را ببینید. معلوم نیست که همه آماده باشند.",
    "The phones couldn’t be checked. Check your internet. We don’t know if all are ready.",
    "ټیلیفونونه ونه کتل شول. انټرنېټ وګورئ. نه ده معلومه چې ټول چمتو دي.",
  ],
  checkAgain: ["دیدن دوباره", "Check phones again", "بیا کتل"],
  turnOn: ["روشن کردن و ذخیره", "Turn on and save", "چالان او خوندي کول"],
  noWayBack: ["این کار برگشت ندارد.", "This can’t be taken back.", "دا کار بېرته نه ګرځي."],
  askOwnerTitle: [
    "اول مالک کاتا این را روشن می‌کند",
    "The owner turns this on first",
    "لومړی د کاټې مالک دا چالانوي",
  ],
  askOwner: [
    "از {name} بخواهید برای یک جنس، کارتن و دانه بسازد. بعد از آن شما هم برای هر جنس می‌توانید.",
    "Ask {name} to set up carton and piece for one product. After that you can do it too.",
    "له {name} وغواړئ چې د یوه توکي لپاره کارتن او دانه جوړه کړي. بیا یې تاسو هم کولای شئ.",
  ],
  ownerOf: ["مالک این کاتا", "Owner of this kaata", "د دې کاټې مالک"],
  understood: ["درست است", "OK", "سمه ده"],

  // Adding
  name: ["نام جنس", "Product name", "د توکي نوم"],
  otherUnit: ["واحد دیگر", "Other unit", "بل واحد"],
  ifYouLike: ["اگر بخواهید", "If you like", "که غواړئ"],
  stockNow: ["موجودی فعلی", "In stock now", "اوسنۍ زېرمه"],
  barcode: ["بارکُد", "Barcode", "بارکوډ"],
  category: ["دسته", "Category", "ډله"],
  warnLow: ["خبر وقتی کم شد", "Tell me when low", "خبر، کله چې لږ شي"],
  cartonPiece: ["کارتن و دانه", "Carton and piece", "کارتن او دانه"],
  photo: ["عکس", "Photo", "انځور"],
  sizesNext: [
    "بعد از ذخیره، کارتن و دانهٔ این جنس را می‌سازید.",
    "After saving you set up carton and piece for it.",
    "له خوندي کولو وروسته د دې توکي کارتن او دانه جوړوئ.",
  ],
  saveAndGoOn: ["ذخیره و ادامه", "Save and go on", "خوندي کول او دوام"],
  productSaved: ["«{name}» ذخیره شد", "“{name}” is saved", "«{name}» خوندي شو"],
} as const;

export type StockWord = keyof typeof words;
type Copy = Record<StockWord, string>;
const language = (index: 0 | 1 | 2) =>
  Object.fromEntries(Object.entries(words).map(([key, said]) => [key, said[index]])) as Copy;

export const stockCopy: Record<LocaleCode, Copy> = {
  fa: language(0),
  en: language(1),
  ps: language(2),
};
