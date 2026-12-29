import type { Lang } from "../lib/i18n";

const en = {
  title: "Write the bill. Kaata does the rest.",
  ask: "Hello, I have a question about bills and stock in Kaata.",
  demo: {
    label: "A bill in Kaata",
    bill: "Bill",
    scenes: ["Part cash", "All cash", "All credit"],
    items: {
      rice: {
        name: "Rice",
        unit: "bag",
        plural: "bags",
        customer: "Farid",
        account: "Farid’s kaata",
      },
      cloth: {
        name: "Fabric",
        unit: "metre",
        plural: "metres",
        customer: "Laila",
        account: "Laila’s kaata",
      },
      bricks: {
        name: "Bricks",
        unit: "brick",
        plural: "bricks",
        customer: "Hamid",
        account: "Hamid’s kaata",
      },
    },
    less: "Decrease quantity",
    more: "Increase quantity",
    quantity: "Quantity",
    stock: "In stock",
    total: "Total",
    cash: "Paid in cash",
    left: "Left to pay",
    book: "Cash book",
    sales: "Cash sales",
    today: "Cash today",
    before: "From before",
    owes: "Owes you",
    clear: "Nothing owed",
    note: "Change any number and see where it goes.",
  },
  pictures: {
    oil: { name: "Oil", count: "bottles" },
    sugar: { name: "Sugar", count: "kg" },
    low: "Running low",
    till: "In the till",
    equal: "They match",
    reply: "That’s right.",
  },
  gains: {
    title: "What it does for your shop",
    points: [
      {
        title: "You know what’s left",
        body: "Every bill takes the goods out of your stock. Whatever is running low shows up at the top.",
      },
      {
        title: "Cash and credit never mix",
        body: "Cash goes in the cash book and credit on the customer’s account. In the evening, just compare the book with your till.",
      },
      {
        title: "No more “I never took that”",
        body: "Send the bill on WhatsApp. Your customer sees the goods, the payment and the balance without installing Kaata.",
      },
    ],
  },
  steps: {
    title: "How it works",
    points: [
      { title: "Add your goods once", body: "Name, unit, price and how many you have." },
      {
        title: "Write the bill",
        body: "Pick the goods and the customer, and type how much they paid in cash.",
      },
      {
        title: "Send it on WhatsApp",
        body: "Your stock, your cash book and the customer’s account are already up to date.",
      },
    ],
  },
  price:
    "Customers and the cash book are free forever, and so are bills in the phone app. Stock comes with Kaata Gold:",
  month: "a month",
  questions: [
    [
      "What if the customer pays only a part?",
      "Type what they paid in cash. The cash book counts that amount, and only the rest goes on the customer’s account. When they pay later, record it there and the balance goes down.",
    ],
    [
      "Can I sell by weight or length?",
      "Yes. Set a unit for each item, such as bags, metres or kilograms. Quantities can have up to three decimal places, and you can set a low-stock level for each product.",
    ],
    [
      "What can my customers see?",
      "Only their own bill, payments and balance. Your stock levels and buying prices stay in your own kaata.",
    ],
    [
      "Can my son or an employee use it too?",
      "Yes. Add them to your kaata and choose what each person can do: only look, only add new entries, or correct entries as well. To sell from your stock or change it, they need their own Kaata Gold.",
    ],
    [
      "What does it cost?",
      "Customer accounts, the cash book and bills in the phone app are free. Adding products, counting stock and writing bills on the web need Kaata Gold. You pay once for a month or a year, and nothing renews by itself.",
    ],
  ],
  closing: {
    title: "Write your first bill today.",
    body: "You need no bank card to start.",
  },
};

const fa: typeof en = {
  title: "بل بنویسید، باقی‌اش را کاتا حساب می‌کند",
  ask: "سلام، دربارهٔ بل و گدام در کاتا یک سوال دارم.",
  demo: {
    label: "یک بل در کاتا",
    bill: "بل",
    scenes: ["قسمتی نقد", "تمام نقد", "تمام قرض"],
    items: {
      rice: { name: "برنج", unit: "بوجی", plural: "بوجی", customer: "فرید", account: "کاتای فرید" },
      cloth: { name: "تکه", unit: "متر", plural: "متر", customer: "لیلا", account: "کاتای لیلا" },
      bricks: { name: "خشت", unit: "خشت", plural: "خشت", customer: "حمید", account: "کاتای حمید" },
    },
    less: "کم کردن تعداد",
    more: "زیاد کردن تعداد",
    quantity: "تعداد",
    stock: "در گدام",
    total: "جمله",
    cash: "نقد داد",
    left: "باقی ماند",
    book: "روزنامچه",
    sales: "فروش نقدی",
    today: "نقد امروز",
    before: "از قبل",
    owes: "طلب شما",
    clear: "قرضی نماند",
    note: "هر عدد را تغییر بدهید و ببینید کجا می‌رود.",
  },
  pictures: {
    oil: { name: "روغن", count: "بوتل" },
    sugar: { name: "بوره", count: "کیلو" },
    low: "رو به اتمام",
    till: "در صندوق",
    equal: "برابر است",
    reply: "درست است.",
  },
  gains: {
    title: "چه به درد دکان شما می‌خورد؟",
    points: [
      {
        title: "می‌دانید در گدام چه مانده",
        body: "هر بل جنس را خودش از گدام کم می‌کند. هر چه رو به تمام شدن باشد، پیش چشم‌تان می‌آید.",
      },
      {
        title: "نقد و قرض گد نمی‌شود",
        body: "پول نقد در روزنامچه و قرض در حساب مشتری می‌رود. شب فقط صندوق را با روزنامچه برابر کنید.",
      },
      {
        title: "کسی نمی‌گوید «من نگرفته‌ام»",
        body: "بل را در واتساپ بفرستید. مشتری جنس، پرداخت و باقی‌مانده را بدون نصب کاتا می‌بیند.",
      },
    ],
  },
  steps: {
    title: "طرز کارش ساده است",
    points: [
      { title: "جنس‌ها را یک بار اضافه کنید", body: "نام، واحد، قیمت و این‌که چند دانه دارید." },
      { title: "بل بنویسید", body: "جنس و مشتری را انتخاب کنید و بنویسید چقدر نقد داد." },
      { title: "در واتساپ بفرستید", body: "گدام، روزنامچه و حساب مشتری دیگر جور است." },
    ],
  },
  price:
    "Customers and the cash book are free forever, and so are bills in the phone app. Stock comes with Kaata Gold:",
  month: "در یک ماه",
  questions: [
    [
      "اگر مشتری فقط یک قسمت پول را بدهد؟",
      "بنویسید چقدر نقد داد. همان مبلغ در روزنامچه می‌رود و فقط باقی‌مانده به حساب مشتری اضافه می‌شود. وقتی بعداً پول داد، در حساب خودش ثبت کنید تا قرضش کم شود.",
    ],
    [
      "جنس را به وزن یا متر فروخته می‌توانم؟",
      "بلی. برای هر جنس واحدی مانند بوجی، متر یا کیلوگرام انتخاب کنید. مقدار تا سه رقم اعشار می‌گیرد و برای هر جنس می‌توانید حد کمبود را تعیین کنید.",
    ],
    [
      "مشتری چه می‌بیند؟",
      "فقط بل، پرداخت و باقی‌ماندهٔ خودش را. موجودی و قیمت خرید جنس‌ها در کاتای خودتان می‌ماند.",
    ],
    [
      "پسرم یا شاگرد دکان هم کار کرده می‌تواند؟",
      "Yes. Add them to your kaata and choose what each person can do: only look, only add new entries, or correct entries as well. To sell from your stock or change it, they need their own Kaata Gold.",
    ],
    [
      "قیمتش چند است؟",
      "Customer accounts, the cash book and bills in the phone app are free. Adding products, counting stock and writing bills on the web need Kaata Gold. You pay once for a month or a year, and nothing renews by itself.",
    ],
  ],
  closing: {
    title: "اولین بل‌تان را همین امروز بنویسید.",
    body: "برای شروع به کارت بانکی نیاز ندارید.",
  },
};

const ps: typeof en = {
  title: "بل ولیکئ، پاتې حساب کاټه کوي",
  ask: "سلام، په کاټه کې د بل او ګدام په اړه یوه پوښتنه لرم.",
  demo: {
    label: "په کاټه کې یو بل",
    bill: "بل",
    scenes: ["یوه برخه نغدې", "ټولې نغدې", "ټول پور"],
    items: {
      rice: {
        name: "وریجې",
        unit: "بوجۍ",
        plural: "بوجۍ",
        customer: "فرید",
        account: "د فرید کاټه",
      },
      cloth: {
        name: "ټوکر",
        unit: "متر",
        plural: "متره",
        customer: "لیلا",
        account: "د لیلا کاټه",
      },
      bricks: {
        name: "خښتې",
        unit: "خښته",
        plural: "خښتې",
        customer: "حمید",
        account: "د حمید کاټه",
      },
    },
    less: "شمېر کم کړئ",
    more: "شمېر زیات کړئ",
    quantity: "شمېر",
    stock: "په ګدام کې",
    total: "ټول",
    cash: "نغدې یې ورکړې",
    left: "پاتې شوې",
    book: "ورځنی دفتر",
    sales: "نغد پلور",
    today: "د نن نغدې",
    before: "له مخکې",
    owes: "ستاسو طلب",
    clear: "پور نه دی پاتې",
    note: "هر عدد بدل کړئ او وګورئ چېرته ځي.",
  },
  pictures: {
    oil: { name: "غوړي", count: "بوتله" },
    sugar: { name: "بوره", count: "کیلو" },
    low: "خلاصېدونکي",
    till: "په صندوق کې",
    equal: "برابر دي",
    reply: "سمه ده.",
  },
  gains: {
    title: "ستاسو د دوکان لپاره یې ګټه",
    points: [
      {
        title: "پوهېږئ په ګدام کې څه پاتې دي",
        body: "هر بل توکي په خپله له ګدامه کموي. هر څه چې د خلاصېدو په حال کې وي، ستاسو مخې ته راځي.",
      },
      {
        title: "نغدې او پور نه ګډېږي",
        body: "نغدې پیسې ورځني دفتر ته او پور د پېرودونکي حساب ته ځي. ماښام یوازې صندوق له دفتر سره پرتله کړئ.",
      },
      {
        title: "څوک نه وایي «ما نه دي اخیستي»",
        body: "بل په واټساپ کې ولېږئ. پېرودونکی توکي، ورکړه او پاتې پور د کاټې له نصبولو پرته ویني.",
      },
    ],
  },
  steps: {
    title: "کار یې اسانه دی",
    points: [
      { title: "توکي یو ځل ورزیات کړئ", body: "نوم، واحد، بیه او دا چې څو دانې لرئ." },
      { title: "بل ولیکئ", body: "توکي او پېرودونکی وټاکئ او ولیکئ چې څومره نغدې یې درکړې." },
      {
        title: "په واټساپ کې یې ولېږئ",
        body: "ګدام، ورځنی دفتر او د پېرودونکي حساب نور برابر دي.",
      },
    ],
  },
  price:
    "Customers and the cash book are free forever, and so are bills in the phone app. Stock comes with Kaata Gold:",
  month: "په یوه میاشت کې",
  questions: [
    [
      "که پېرودونکی یوازې یوه برخه پیسې راکړي؟",
      "ولیکئ چې څومره نغدې یې درکړې. هماغه مبلغ ورځني دفتر ته ځي او یوازې پاتې پیسې د پېرودونکي حساب ته ورزیاتېږي. چې وروسته پیسې درکړي، په خپل حساب کې یې ثبت کړئ چې پور یې کم شي.",
    ],
    [
      "په وزن یا اوږدوالي توکي پلورلی شم؟",
      "هو. د هر توکي لپاره بوجۍ، متر یا کیلوګرام غوندې واحد وټاکئ. مقدار تر درېیو اعشاري رقمونو پورې اخلي او د هر توکي لپاره د کمې حد ټاکلی شئ.",
    ],
    [
      "پېرودونکی څه ویني؟",
      "یوازې خپل بل، ورکړې او پاتې پور. ستاسو د توکو موجودي او د پېر بیې ستاسو په کاټه کې پاتې کېږي.",
    ],
    [
      "زما زوی یا د دوکان شاګرد هم کار کولی شي؟",
      "Yes. Add them to your kaata and choose what each person can do: only look, only add new entries, or correct entries as well. To sell from your stock or change it, they need their own Kaata Gold.",
    ],
    [
      "بیه یې څومره ده؟",
      "Customer accounts, the cash book and bills in the phone app are free. Adding products, counting stock and writing bills on the web need Kaata Gold. You pay once for a month or a year, and nothing renews by itself.",
    ],
  ],
  closing: {
    title: "خپل لومړی بل همدا نن ولیکئ.",
    body: "د پیل لپاره بانکي کارت ته اړتیا نه لرئ.",
  },
};

export const stockCopy: Record<Lang, typeof en> = { en, fa, ps };
