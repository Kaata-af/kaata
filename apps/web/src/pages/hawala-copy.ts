import type { Lang } from "../lib/i18n";

const en = {
  title: "Every hawala in one book.",
  intro:
    "Enter what the sender pays and the recipient gets. Kaata calculates your commission and prepares a Dari slip.",
  start: "Open Hawala for free",
  demo: "Try a hawala",
  sample: "This example stays on your device. Kaata doesn’t send money.",
  reset: "Reset",
  currency: "Currency",
  kabul: "Kabul",
  herat: "Herat",
  reverse: "Reverse the route",
  sender: "Sender",
  recipient: "Recipient",
  senderAmount: "Sender pays",
  recipientAmount: "Recipient gets",
  commission: "Your commission",
  preview: "Preview slip",
  edit: "Edit",
  receipt: "Customer slip",
  privacy: "Your commission and account balances stay off the slip.",
  copy: "Copy sample text",
  copied: "Copied",
  copyError: "Select the sample text below to copy it.",
  errors: {
    sender: "Enter a name for the sender.",
    recipient: "Enter a name for the recipient.",
    senderAmount: "Enter a positive sender amount with up to two decimal places.",
    recipientAmount: "Enter a positive payout with up to two decimal places.",
    excess: "The recipient can’t get more than the sender pays.",
  },
  heading: "Inside your hawala journal",
  about:
    "Find a hawala by number, name or route. See what came in, what went out and what you earned in each currency.",
  questions: [
    [
      "What can I share with a customer?",
      "Share a numbered Dari slip as an image or text on WhatsApp, or print a copy. Add your office name, logo and phone number. The customer sees the payout. Your commission and balances stay private.",
    ],
    [
      "Can I record cash and credit together?",
      "Yes. Choose cash or a saved account for each person. If the sender pays cash and you credit the recipient’s account, Kaata records the cash received and updates that account.",
    ],
    [
      "How do I track commission?",
      "Enter both amounts as in the example, or enter a flat fee and choose whether to deduct it or charge it separately. Only the commission counts as income. Check cash received and paid out in the Daybook.",
    ],
    [
      "Can I correct a hawala?",
      "Open the record to correct or cancel it. Kaata keeps the reason and the original entry in its history. If you already shared a slip, send the customer an updated copy.",
    ],
    [
      "Do I need Kaata Gold?",
      "No. The hawala journal is free. Sign in to Kaata Web to keep records in your own book. Kaata does not transfer money.",
    ],
  ],
};

const fa: typeof en = {
  title: "همهٔ حواله‌ها در یک دفتر",
  intro:
    "مبلغ پرداختی فرستنده و مبلغ دریافتی گیرنده را بنویسید. کاتا کمیشن شما را حساب می‌کند و رسید را به دری می‌سازد.",
  start: "دفتر حواله را رایگان باز کنید",
  demo: "یک حواله را امتحان کنید",
  sample: "این نمونه در دستگاه شما می‌ماند. کاتا پول نمی‌فرستد.",
  reset: "از نو",
  currency: "واحد پول",
  kabul: "کابل",
  herat: "هرات",
  reverse: "جای مبدأ و مقصد را عوض کنید",
  sender: "فرستنده",
  recipient: "گیرنده",
  senderAmount: "پرداخت فرستنده",
  recipientAmount: "دریافت گیرنده",
  commission: "کمیشن شما",
  preview: "دیدن رسید",
  edit: "ویرایش",
  receipt: "رسید مشتری",
  privacy: "کمیشن و بیلانس حساب‌های شما در رسید دیده نمی‌شود.",
  copy: "کاپی متن نمونه",
  copied: "کاپی شد",
  copyError: "برای کاپی کردن، متن نمونه را در پایین انتخاب کنید.",
  errors: {
    sender: "نام فرستنده را بنویسید.",
    recipient: "نام گیرنده را بنویسید.",
    senderAmount: "مبلغ فرستنده باید بیشتر از صفر و حداکثر دو رقم اعشار داشته باشد.",
    recipientAmount: "مبلغ گیرنده باید بیشتر از صفر و حداکثر دو رقم اعشار داشته باشد.",
    excess: "مبلغ گیرنده نمی‌تواند بیشتر از پرداخت فرستنده باشد.",
  },
  heading: "در دفتر حوالهٔ شما",
  about:
    "حواله را با نمبر، نام یا مسیر پیدا کنید. دریافتی، پرداختی و عایدتان را برای هر واحد پول جداگانه ببینید.",
  questions: [
    [
      "چه چیزهایی را با مشتری شریک کرده می‌توانم؟",
      "رسید نمبردار دری را به شکل عکس یا متن در واتساپ بفرستید یا آن را چاپ کنید. نام، لوگو و شمارهٔ تماس دفترتان را اضافه کنید. مشتری مبلغ پرداخت به گیرنده را می‌بیند. کمیشن و بیلانس شما خصوصی می‌ماند.",
    ],
    [
      "می‌توانم نقد و حساب را در یک حواله ثبت کنم؟",
      "بلی. برای هر طرف، نقد یا حساب ثبت‌شده را انتخاب کنید. اگر فرستنده نقد بدهد و مبلغ را به حساب گیرنده بگذارید، کاتا پول نقد دریافتی را ثبت و حساب گیرنده را به‌روز می‌کند.",
    ],
    [
      "کمیشن چطور حساب می‌شود؟",
      "مانند نمونه هر دو مبلغ را بنویسید، یا کمیشن را تعیین کنید و آن را از مبلغ کم کنید یا جداگانه بگیرید. تنها کمیشن به عاید می‌رود. پول نقد دریافتی و پرداختی را در روزنامچه ببینید.",
    ],
    [
      "می‌توانم حواله را اصلاح کنم؟",
      "حواله را باز کنید تا آن را اصلاح یا لغو کنید. کاتا دلیل و ثبت اصلی را در تاریخچه نگه می‌دارد. اگر رسید را قبلاً فرستاده‌اید، نسخهٔ تازه را به مشتری بفرستید.",
    ],
    [
      "به کاتا گولد نیاز دارم؟",
      "نخیر. دفتر حواله رایگان است. برای ثبت حواله‌ها در دفتر خود به کاتای وب وارد شوید. کاتا پول انتقال نمی‌دهد.",
    ],
  ],
};

const ps: typeof en = {
  title: "ټولې حوالې په یوه دفتر کې",
  intro:
    "د لېږونکي د ورکړې او د اخیستونکي د ترلاسه کولو مبلغونه ولیکئ. کاټه مو کمېشن حسابوي او په دري ژبه رسید جوړوي.",
  start: "د حوالو دفتر وړیا پرانیزئ",
  demo: "یوه حواله وازمویئ",
  sample: "دا بېلګه ستاسو پر وسیله پاتې کېږي. کاټه پیسې نه لېږي.",
  reset: "له سره",
  currency: "اسعار",
  kabul: "کابل",
  herat: "هرات",
  reverse: "د لېږلو او ترلاسه کولو ځایونه بدل کړئ",
  sender: "لېږونکی",
  recipient: "اخیستونکی",
  senderAmount: "لېږونکی ورکوي",
  recipientAmount: "اخیستونکی اخلي",
  commission: "ستاسو کمېشن",
  preview: "رسید وګورئ",
  edit: "سمون",
  receipt: "د پېرودونکي رسید",
  privacy: "ستاسو کمېشن او د حسابونو بیلانس په رسید کې نه ښکاري.",
  copy: "د بېلګې متن کاپي کړئ",
  copied: "کاپي شو",
  copyError: "د کاپي کولو لپاره لاندې متن وټاکئ.",
  errors: {
    sender: "د لېږونکي نوم ولیکئ.",
    recipient: "د اخیستونکي نوم ولیکئ.",
    senderAmount: "د لېږونکي مبلغ باید له صفره زیات وي او تر دوو پورې اعشاري رقمونه ولري.",
    recipientAmount: "د اخیستونکي مبلغ باید له صفره زیات وي او تر دوو پورې اعشاري رقمونه ولري.",
    excess: "اخیستونکی د لېږونکي له ورکړې زیاتې پیسې نشي اخیستلی.",
  },
  heading: "ستاسو د حوالو دفتر",
  about:
    "حواله د شمېرې، نوم یا لارې له مخې ومومئ. د هر اسعارو اخیستل شوې پیسې، ورکړې او عاید جلا وګورئ.",
  questions: [
    [
      "له پېرودونکي سره څه شریکولی شم؟",
      "شمېره لرونکی دري رسید د عکس یا متن په بڼه په واټس‌اپ کې ولېږئ یا یې چاپ کړئ. د دفتر نوم، لوګو او د ټیلیفون شمېره ورزیاته کړئ. پېرودونکی د ورکړې مبلغ ویني. ستاسو کمېشن او بیلانس شخصي پاتې کېږي.",
    ],
    [
      "نغدې پیسې او حساب په یوه حواله کې ثبتولی شم؟",
      "هو. د هر لوري لپاره نغدې پیسې یا خوندي شوی حساب وټاکئ. که لېږونکی نغدې پیسې درکړي او تاسو یې د اخیستونکي حساب ته واچوئ، کاټه نغدې پیسې ثبتوي او د اخیستونکي حساب تازه کوي.",
    ],
    [
      "کمېشن څنګه حسابېږي؟",
      "د بېلګې په څېر دواړه مبلغونه ولیکئ، یا ثابت کمېشن وټاکئ او له مبلغ څخه یې کم کړئ یا یې جلا واخلئ. یوازې کمېشن په عاید کې حسابېږي. د نغدو پیسو راکړه ورکړه په ورځني دفتر کې وګورئ.",
    ],
    [
      "حواله سمولی شم؟",
      "د سمون یا لغوه کولو لپاره حواله پرانیزئ. کاټه دلیل او اصلي ثبت په تاریخچه کې ساتي. که رسید مو مخکې لېږلی وي، نوې کاپي یې پېرودونکي ته ولېږئ.",
    ],
    [
      "کاټه ګولډ ته اړتیا لرم؟",
      "نه. د حوالو دفتر وړیا دی. په خپل دفتر کې د حوالو د ثبت لپاره کاټه وېب ته ننوځئ. کاټه پیسې نه لېږدوي.",
    ],
  ],
};

export const counterCopy: Record<Lang, typeof en> = { en, fa, ps };
