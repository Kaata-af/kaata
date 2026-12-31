import type { LocaleCode } from "./i18n";

// Every word of "Debts after me", in the three languages. It is read by somebody who
// thinks about their own death, and later perhaps by their family: plain and calm.
// Nothing here promises anything, and nothing sounds like a contract or a will.
const en = {
  title: "Debts after me",
  question: "Who will pay my debts after I die?",
  intro:
    "Choose one person you trust to pay your debts from your own money. Only you see their name, their number and your words. We can’t see them.",
  onboardingIntro:
    "Choose one person you trust to pay your debts from your own money. Only you see their name and number. We can’t see them, and we don’t send that person anything. You can choose someone else later in your profile.",
  invite: "Choose a person",

  // The person
  choose: "Choose a person",
  person: "The person I chose",
  change: "Change the name or number",
  name: "Name",
  phone: "WhatsApp number",
  phoneHint: "You can leave this empty.",
  noPhone: "No number",
  contacts: "Choose from contacts",
  save: "Save",
  later: "Later",
  remove: "Delete",
  removeTitle: "Delete {name} from this page?",
  removeText:
    "We delete the name, the number and your words from this page. Your debts stay in Kaata. A list you have already sent stays with that person.",

  // The debts
  debts: "My debts",
  none: "You have no debts to pay in Kaata. Every debt you record appears here too.",
  waiting: "Some of your accounts are not on this phone yet. Some debts may be missing from this list.",
  failed: "We couldn’t open the list of your debts.",
  all: "Show all ({n})",

  // The words
  words: "My words for this person",
  wordsHint: "Where are the papers? Whom should they pay first? If a debt is not in Kaata, write it here.",
  wordsSaved: "We save your words automatically.",

  // Sending
  send: "Send to {name}",
  pdf: "Save PDF",
  long:
    "The WhatsApp message shows only the first {n} debts. To send the whole list, send the PDF separately.",
  opened: "You opened this list in WhatsApp on {date}.",
  changed: "Your debts have changed since then. You can send the new list.",
  phoneOnly:
    "The name, the number and your words stay on this phone. On a new phone, choose the person again.",
  byHand: "We never send this list to anyone ourselves. You send it in WhatsApp.",
  notWill: "This is not an official will.",

  // The message and the page to print
  hello: "Hello {name},",
  please: "If I die, please pay my debts from my own money.",
  mine: "My debts on {date}:",
  mineNone: "On {date} I have no debts to pay in Kaata.",
  missing: "Some of my accounts are not in this list yet.",
  number: "number {phone}",
  total: "Total: {amount}",
  rest: "And {n} more. The full list is in the PDF.",
  from: "From",
  to: "For",
  date: "Date",
  amount: "Amount",
  since: "Since",
  totals: "Total",
  myWords: "My words",
  signature: "Signature",
};

export type DebtsAfterCopy = typeof en;

export const debtsAfterCopy: Record<LocaleCode, DebtsAfterCopy> = {
  en,
  fa: {
    title: "قرض‌هایم بعد از من",
    question: "بعد از وفاتم چه کسی قرض‌هایم را می‌پردازد؟",
    intro:
      "کسی را انتخاب کنید که به او اعتماد دارید تا قرض‌هایتان را از پول خودتان بپردازد. نام و شمارهٔ او و حرف‌هایتان را فقط شما می‌بینید. ما آن‌ها را دیده نمی‌توانیم.",
    onboardingIntro:
      "کسی را انتخاب کنید که به او اعتماد دارید تا قرض‌هایتان را از پول خودتان بپردازد. نام و شمارهٔ او را فقط شما می‌بینید. ما آن‌ها را دیده نمی‌توانیم و به او پیام نمی‌فرستیم. بعداً در پروفایل می‌توانید کس دیگری را انتخاب کنید.",
    invite: "یک نفر را انتخاب کنید",

    choose: "یک نفر را انتخاب کنید",
    person: "کسی که انتخاب کرده‌ام",
    change: "تغییر نام یا شماره",
    name: "نام",
    phone: "شمارهٔ واتساپ",
    phoneHint: "می‌توانید خالی بگذارید.",
    noPhone: "بدون شماره",
    contacts: "انتخاب از مخاطبین",
    save: "ذخیره",
    later: "بعداً",
    remove: "حذف",
    removeTitle: "نام {name} از این صفحه حذف شود؟",
    removeText:
      "نام، شماره و حرف‌هایتان را از این صفحه حذف می‌کنیم. قرض‌هایتان در کاتا می‌ماند. اگر قبلاً فهرست را فرستاده‌اید، پیش همان شخص می‌ماند.",

    debts: "قرض‌های من",
    none: "در کاتا قرضی برای پرداخت ندارید. هر قرضی را که ثبت کنید، اینجا هم می‌بینید.",
    waiting: "بعضی از حساب‌های شما هنوز در این تلفون نیست. شاید بعضی قرض‌ها در فهرست نباشد.",
    failed: "نتوانستیم فهرست قرض‌هایتان را باز کنیم.",
    all: "دیدن همه ({n})",

    words: "حرف‌های من برای او",
    wordsHint: "اسناد کجاست؟ اول به چه کسی پول بدهند؟ اگر قرضی در کاتا ثبت نیست، اینجا بنویسید.",
    wordsSaved: "حرف‌هایتان را خودکار ذخیره می‌کنیم.",

    send: "فرستادن به {name}",
    pdf: "ذخیرهٔ PDF",
    long: "پیام واتساپ فقط {n} قرض اول را نشان می‌دهد. برای فرستادن تمام فهرست، PDF را جداگانه بفرستید.",
    opened: "این فهرست را در {date} در واتساپ باز کردید.",
    changed: "از آن وقت قرض‌های شما تغییر کرده است. می‌توانید فهرست تازه را بفرستید.",
    phoneOnly: "نام، شماره و حرف‌هایتان در همین تلفون می‌ماند. در تلفون نو دوباره یک نفر را انتخاب کنید.",
    byHand: "ما این فهرست را خودکار به کسی نمی‌فرستیم. در واتساپ خودتان آن را می‌فرستید.",
    notWill: "این وصیت‌نامهٔ رسمی نیست.",

    hello: "سلام {name}،",
    please: "اگر از دنیا رفتم، لطفاً قرض‌هایم را از پول خودم بپردازید.",
    mine: "قرض‌های من در {date}:",
    mineNone: "تا {date} در کاتا قرضی برای پرداخت ندارم.",
    missing: "بعضی حساب‌های من هنوز در این فهرست نیست.",
    number: "شمارهٔ {phone}",
    total: "مجموع: {amount}",
    rest: "و {n} قرض دیگر. فهرست کامل در PDF است.",
    from: "از طرف",
    to: "برای",
    date: "تاریخ",
    amount: "مبلغ",
    since: "از تاریخ",
    totals: "مجموع",
    myWords: "حرف‌های من",
    signature: "امضا",
  },
  ps: {
    title: "له ما وروسته زما پورونه",
    question: "که له دې دنیا لاړم، پورونه به مې څوک ادا کړي؟",
    intro:
      "داسې یو کس وټاکئ چې باور پرې لرئ، څو پورونه مو ستاسو له پیسو ادا کړي. یوازې تاسې د هغه کس نوم، شمېره او خپلې خبرې لیدلی شئ. موږ یې نه شو لیدلی.",
    onboardingIntro:
      "داسې یو کس وټاکئ چې باور پرې لرئ، څو پورونه مو ستاسو له پیسو ادا کړي. د هغه کس نوم او شمېره یوازې تاسې لیدلی شئ. موږ یې نه شو لیدلی او هغه کس ته پیغام نه لېږو. وروسته په پروفایل کې بل کس ټاکلی شئ.",
    invite: "یو کس وټاکئ",

    choose: "یو کس وټاکئ",
    person: "هغه کس چې ما ټاکلی دی",
    change: "د نوم یا شمېرې بدلول",
    name: "نوم",
    phone: "د واټساپ شمېره",
    phoneHint: "تش یې پرېښودلی شئ.",
    noPhone: "شمېره نشته",
    contacts: "د ټیلیفون له اړیکو څخه وټاکئ",
    save: "خوندي کړئ",
    later: "وروسته",
    remove: "ړنګ کړئ",
    removeTitle: "د {name} نوم له دې پاڼې ړنګ شي؟",
    removeText:
      "نوم، شمېره او ستاسو خبرې له دې پاڼې ړنګوو. پورونه مو په کاټه کې پاتې کېږي. که لېست مو ورلېږلی وي، له هماغه کس سره پاتې کېږي.",

    debts: "زما پورونه",
    none: "په کاټه کې مو کوم پور نه ښکاري. چې پور ثبت کړئ، دلته هم ښکاري.",
    waiting: "ستاسو ځینې حسابونه لا په دې ټیلیفون کې نشته. ښايي ځینې پورونه په لېست کې نه وي.",
    failed: "موږ ونه شو کولای چې ستاسو د پورونو لېست خلاص کړو.",
    all: "ټول وګورئ ({n})",

    words: "دې کس ته زما خبرې",
    wordsHint: "اسناد چېرته دي؟ لومړی د چا پور ادا شي؟ که کوم پور په کاټه کې ثبت نه وي، دلته یې ولیکئ.",
    wordsSaved: "ستاسو خبرې پخپله خوندي کوو.",

    send: "{name} ته یې ولېږئ",
    pdf: "PDF خوندي کړئ",
    long: "د واټساپ په پیغام کې یوازې لومړي {n} پورونه ښکاري. د ټول لېست د لېږلو لپاره PDF جلا ولېږئ.",
    opened: "دا لېست مو په {date} په واټساپ کې پرانیست.",
    changed: "له هغه وروسته ستاسو پورونه بدل شوي دي. نوی لېست لېږلی شئ.",
    phoneOnly: "نوم، شمېره او ستاسو خبرې په همدې ټیلیفون کې پاتې کېږي. په نوي ټیلیفون کې بیا یو کس وټاکئ.",
    byHand: "موږ دا لېست پخپله هېچا ته نه لېږو. په واټساپ کې یې تاسې لېږئ.",
    notWill: "دا رسمي وصیت‌لیک نه دی.",

    hello: "سلام {name}،",
    please: "که له دې دنیا لاړم، مهرباني وکړئ پورونه مې زما له پیسو ادا کړئ.",
    mine: "په {date} زما پورونه:",
    mineNone: "په {date} په کاټه کې زما کوم پور نه ښکاري.",
    missing: "زما ځینې حسابونه لا په دې لېست کې نشته.",
    number: "شمېره {phone}",
    total: "ټول: {amount}",
    rest: "پاتې پورونه: {n}. ټول لېست په PDF کې دی.",
    from: "د چا له خوا",
    to: "د چا لپاره",
    date: "نېټه",
    amount: "اندازه",
    since: "له نېټې",
    totals: "ټول",
    myWords: "زما خبرې",
    signature: "لاسلیک",
  },
};

export const fillDebtsAfter = (text: string, values: Record<string, string | number>) =>
  text.replace(/\{(\w+)\}/g, (all, key: string) => String(values[key] ?? all));
