import type { Lang } from "../lib/i18n";

const en = {
  title: "At the end of the day, your books balance",
  ask: "Hello, I have a question about the hawala journal in Kaata.",
  demo: {
    label: "A day at the counter",
    scenes: ["Sent", "Received", "End of day"],
    kabul: "Kabul",
    herat: "Herat",
    hawala: "Hawala",
    sent: { who: "Ahmad", pays: "Ahmad pays", gets: "Farid gets" },
    received: { who: "Zahra", pays: "Sent from Herat", gets: "Zahra gets" },
    commission: "Your commission",
    book: "Cash book",
    till: "In the till",
    colleague: "Herat sarraf’s kaata",
    owe: "You owe",
    owed: "Owes you",
    day: "Today",
    closed: "It balances",
    equation: "The till holds what you owe Herat and your commission.",
    errors: {
      pays: "Type what the sender pays.",
      gets: "Type what the recipient gets.",
      excess: "The recipient can’t get more than the sender pays.",
    },
    note: "An example. Kaata keeps your books. It doesn’t send money.",
  },
  pictures: {
    commission: "Commission today",
    accounts: ["Herat sarraf", "Mazar sarraf", "Dubai sarraf"],
    dollar: "USD",
  },
  gains: {
    title: "What it does for your office",
    points: [
      {
        title: "You never work out commission",
        body: "Type what the sender pays and what the recipient gets. The difference is yours, and it adds up for the day.",
      },
      {
        title: "You know where you stand with every sarraf",
        body: "Herat, Mazar or Dubai: each sarraf and each currency has its own balance.",
      },
      {
        title: "A slip with your name and logo",
        body: "A numbered slip in Dari, on WhatsApp or on paper. Your commission is not on it.",
      },
    ],
  },
  steps: {
    title: "How it works",
    points: [
      { title: "Write the hawala", body: "The sender, the recipient and the two amounts." },
      {
        title: "Choose cash or an account",
        body: "Cash goes in the cash book. The rest goes on the account of the sarraf or the customer.",
      },
      {
        title: "Send the slip",
        body: "Your customer gets it on WhatsApp while they’re still at the counter.",
      },
    ],
  },
  questions: [
    [
      "Is it really free?",
      "Yes. The hawala journal is free. Sign in to keep your hawalas in your own book. Kaata never moves money.",
    ],
    [
      "Can I record cash and credit together?",
      "Yes. Choose cash or a saved account for each person. If the sender pays cash and you credit the recipient’s account, Kaata records the cash and updates that account.",
    ],
    [
      "How is commission counted?",
      "Enter both amounts as in the example, or enter a flat fee and choose whether to deduct it or charge it separately. Only the commission counts as income.",
    ],
    [
      "Can I correct a hawala?",
      "Yes. Open it to correct or cancel it. Kaata keeps the reason and the first version in its history.",
    ],
    [
      "What does my customer see?",
      "The number, the route, the names and the amount to pay out. Your commission and your balances stay with you.",
    ],
  ],
  closing: {
    title: "Write today’s hawalas in Kaata.",
    body: "It’s free, and your first one takes a minute.",
  },
};

const fa: typeof en = {
  title: "آخر روز، حساب صرافی‌تان جور است",
  ask: "سلام، دربارهٔ دفتر حوالهٔ کاتا یک سوال دارم.",
  demo: {
    label: "یک روز در صرافی",
    scenes: ["حوالهٔ رفت", "حوالهٔ آمد", "آخر روز"],
    kabul: "کابل",
    herat: "هرات",
    hawala: "حواله",
    sent: { who: "احمد", pays: "احمد می‌دهد", gets: "فرید می‌گیرد" },
    received: { who: "زهرا", pays: "از هرات آمد", gets: "زهرا می‌گیرد" },
    commission: "کمیشن شما",
    book: "روزنامچه",
    till: "در صندوق",
    colleague: "کاتای صراف هرات",
    owe: "قرض شما",
    owed: "طلب شما",
    day: "امروز",
    closed: "جور است",
    equation: "پول صندوق برابر است با قرض هرات و کمیشن شما.",
    errors: {
      pays: "بنویسید فرستنده چند می‌دهد.",
      gets: "بنویسید گیرنده چند می‌گیرد.",
      excess: "گیرنده نمی‌تواند بیشتر از پول فرستنده بگیرد.",
    },
    note: "این یک نمونه است. کاتا حساب‌تان را نگه می‌دارد و پول نمی‌فرستد.",
  },
  pictures: {
    commission: "کمیشن امروز",
    accounts: ["صراف هرات", "صراف مزار", "صراف دوبی"],
    dollar: "دالر",
  },
  gains: {
    title: "چه به درد صرافی شما می‌خورد؟",
    points: [
      {
        title: "کمیشن را دیگر نمی‌شمارید",
        body: "بنویسید فرستنده چند داد و گیرنده چند می‌گیرد. فرقش از شماست و کمیشن تمام روز خودش جمع می‌شود.",
      },
      {
        title: "می‌دانید با هر صراف چند هستید",
        body: "هرات، مزار یا دوبی؛ حساب هر صراف و هر واحد پول جدا می‌ماند.",
      },
      {
        title: "رسید با نام و لوگوی خودتان",
        body: "رسید نمبردار دری را در واتساپ بفرستید یا چاپ کنید. کمیشن شما در آن دیده نمی‌شود.",
      },
    ],
  },
  steps: {
    title: "طرز کارش ساده است",
    points: [
      { title: "حواله را بنویسید", body: "فرستنده، گیرنده و دو مبلغ." },
      {
        title: "نقد یا حساب را انتخاب کنید",
        body: "پول نقد به روزنامچه می‌رود و باقی به حساب صراف یا مشتری.",
      },
      { title: "رسید را بفرستید", body: "مشتری هنوز پیش دخل است که رسید در واتساپش می‌رسد." },
    ],
  },
  questions: [
    [
      "واقعاً رایگان است؟",
      "بلی. دفتر حواله رایگان است. وارد حساب‌تان شوید تا حواله‌ها در دفتر خودتان بماند. کاتا هیچ وقت پول انتقال نمی‌دهد.",
    ],
    [
      "می‌توانم نقد و حساب را در یک حواله ثبت کنم؟",
      "بلی. برای هر طرف، نقد یا حساب ثبت‌شده را انتخاب کنید. اگر فرستنده نقد بدهد و مبلغ را به حساب گیرنده بگذارید، کاتا پول نقد را ثبت و حساب گیرنده را تازه می‌کند.",
    ],
    [
      "کمیشن چطور حساب می‌شود؟",
      "مانند نمونه هر دو مبلغ را بنویسید، یا کمیشن را تعیین کنید و آن را از مبلغ کم کنید یا جدا بگیرید. تنها کمیشن به عاید می‌رود.",
    ],
    [
      "می‌توانم حواله را اصلاح کنم؟",
      "بلی. حواله را باز کنید و آن را اصلاح یا لغو کنید. کاتا دلیل و ثبت اول را در تاریخچه نگه می‌دارد.",
    ],
    [
      "مشتری چه می‌بیند؟",
      "نمبر، مسیر، نام‌ها و مبلغی را که گیرنده می‌گیرد. کمیشن و بیلانس شما نزد خودتان می‌ماند.",
    ],
  ],
  closing: {
    title: "حواله‌های امروز را در کاتا بنویسید.",
    body: "رایگان است و اولین حواله یک دقیقه وقت می‌گیرد.",
  },
};

const ps: typeof en = {
  title: "د ورځې په پای کې مو د صرافۍ حساب برابر وي",
  ask: "سلام، د کاټې د حوالو د دفتر په اړه یوه پوښتنه لرم.",
  demo: {
    label: "په صرافۍ کې یوه ورځ",
    scenes: ["لېږل شوې", "راغلې", "د ورځې پای"],
    kabul: "کابل",
    herat: "هرات",
    hawala: "حواله",
    sent: { who: "احمد", pays: "احمد ورکوي", gets: "فرید اخلي" },
    received: { who: "زهرا", pays: "له هراته راغلې", gets: "زهرا اخلي" },
    commission: "ستاسو کمېشن",
    book: "ورځنی دفتر",
    till: "په صندوق کې",
    colleague: "د هرات د صراف کاټه",
    owe: "ستاسو پور",
    owed: "ستاسو طلب",
    day: "نن",
    closed: "برابر دی",
    equation: "د صندوق پیسې د هرات له پور او ستاسو له کمېشن سره برابرې دي.",
    errors: {
      pays: "ولیکئ چې لېږونکی څومره ورکوي.",
      gets: "ولیکئ چې اخیستونکی څومره اخلي.",
      excess: "اخیستونکی د لېږونکي له پیسو زیاتې نه شي اخیستی.",
    },
    note: "دا یوه بېلګه ده. کاټه مو حساب ساتي او پیسې نه لېږي.",
  },
  pictures: {
    commission: "د نن کمېشن",
    accounts: ["د هرات صراف", "د مزار صراف", "د دوبۍ صراف"],
    dollar: "ډالر",
  },
  gains: {
    title: "ستاسو د صرافۍ لپاره یې ګټه",
    points: [
      {
        title: "کمېشن نور نه شمېرئ",
        body: "ولیکئ چې لېږونکي څومره درکړې او اخیستونکی څومره اخلي. توپیر یې ستاسو دی او د ټولې ورځې کمېشن په خپله جمع کېږي.",
      },
      {
        title: "پوهېږئ له هر صراف سره څومره یاست",
        body: "هرات، مزار یا دوبۍ؛ د هر صراف او هر اسعارو حساب جلا پاتې کېږي.",
      },
      {
        title: "ستاسو د نوم او لوګو رسید",
        body: "شمېره لرونکی دري رسید په واټساپ کې ولېږئ یا یې چاپ کړئ. ستاسو کمېشن پکې نه ښکاري.",
      },
    ],
  },
  steps: {
    title: "کار یې اسانه دی",
    points: [
      { title: "حواله ولیکئ", body: "لېږونکی، اخیستونکی او دوه مبلغونه." },
      {
        title: "نغدې یا حساب وټاکئ",
        body: "نغدې پیسې ورځني دفتر ته ځي او پاتې د صراف یا پېرودونکي حساب ته.",
      },
      {
        title: "رسید ولېږئ",
        body: "پېرودونکی لا ستاسو په مخ کې ولاړ وي چې رسید یې واټساپ ته ورسېږي.",
      },
    ],
  },
  questions: [
    [
      "رښتیا وړیا دی؟",
      "هو. د حوالو دفتر وړیا دی. خپل حساب ته ننوځئ چې حوالې مو په خپل دفتر کې پاتې شي. کاټه هېڅکله پیسې نه لېږدوي.",
    ],
    [
      "نغدې پیسې او حساب په یوه حواله کې ثبتولی شم؟",
      "هو. د هر لوري لپاره نغدې پیسې یا خوندي شوی حساب وټاکئ. که لېږونکی نغدې پیسې درکړي او تاسو یې د اخیستونکي حساب ته واچوئ، کاټه نغدې پیسې ثبتوي او د اخیستونکي حساب تازه کوي.",
    ],
    [
      "کمېشن څنګه حسابېږي؟",
      "د بېلګې په څېر دواړه مبلغونه ولیکئ، یا ثابت کمېشن وټاکئ او له مبلغ څخه یې کم کړئ یا یې جلا واخلئ. یوازې کمېشن په عاید کې حسابېږي.",
    ],
    [
      "حواله سمولی شم؟",
      "هو. حواله پرانیزئ او سمه یا لغوه یې کړئ. کاټه دلیل او لومړی ثبت په تاریخچه کې ساتي.",
    ],
    [
      "پېرودونکی څه ویني؟",
      "شمېره، لار، نومونه او هغه مبلغ چې اخیستونکی یې اخلي. ستاسو کمېشن او بیلانس له تاسو سره پاتې کېږي.",
    ],
  ],
  closing: {
    title: "د نن حوالې په کاټه کې ولیکئ.",
    body: "وړیا ده او لومړۍ حواله یوه دقیقه وخت نیسي.",
  },
};

export const counterCopy: Record<Lang, typeof en> = { en, fa, ps };
