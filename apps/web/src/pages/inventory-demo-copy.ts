import type { Lang } from "../lib/i18n";

const en = {
  title: "What’s left. What’s owed.",
  intro:
    "Record a credit sale once. Kaata updates your stock and your customer’s balance together.",
  start: "Open Inventory",
  ready: "Try a credit sale",
  sold: "Sold on credit",
  paid: "Paid in full",
  reset: "Reset",
  product: "Sample product",
  items: {
    rice: { name: "Rice", unit: "bag", plural: "bags", account: "Farid’s kaata" },
    cloth: { name: "Fabric", unit: "metre", plural: "metres", account: "Laila’s kaata" },
    bricks: { name: "Bricks", unit: "brick", plural: "bricks", account: "Hamid’s kaata" },
  },
  less: "Decrease quantity",
  more: "Increase quantity",
  quantity: "Quantity",
  left: "In stock",
  was: "Before",
  cash: "Cash book",
  noCash: "The customer owes the full amount. No cash yet.",
  settled: "The balance is clear. Stock stays the same.",
  sell: "Sell on credit",
  collect: "Record cash payment",
  note: "Free demo. Manage stock with Kaata Gold.",
  heading: "From the stockroom to the cash book",
  about:
    "Choose the goods in your customer’s kaata. When they pay later, record the amount there too. Kaata updates your cash book automatically.",
  questions: [
    [
      "How do I sell on credit?",
      "Open the customer’s account, choose “I gave” and add products from Inventory. Check the quantities and the amount, then save once. The goods leave your stock and the customer owes the total.",
    ],
    [
      "What if the customer pays part now?",
      "On your phone, make a bill for a private customer. Add the products and enter how much you received in cash. The cash book counts the payment and only the unpaid amount goes on the customer’s account.",
    ],
    [
      "Can I sell by weight or length?",
      "Yes. Set a unit for each item, such as bags, metres or kilograms. You can enter quantities with up to three decimal places and set a low-stock level for each product.",
    ],
    [
      "What can my customers see?",
      "A shared account shows the agreed entry and balance. Your stock levels and cost prices stay in your own kaata.",
    ],
    [
      "Do I need Kaata Gold?",
      "Anyone can try this sample. Adding products and managing stock require Kaata Gold and the right access to the book. The everyday ledger is free.",
    ],
  ],
};

const fa: typeof en = {
  title: "چقدر مانده؟ چقدر طلب دارید؟",
  intro:
    "فروش نسیه را یک‌بار ثبت کنید. کاتا هم موجودی جنس را کم می‌کند و هم حساب مشتری را به‌روز می‌کند.",
  start: "باز کردن موجودی",
  ready: "فروش نسیه را امتحان کنید",
  sold: "فروش نسیه ثبت شد",
  paid: "حساب تصفیه شد",
  reset: "از نو",
  product: "جنس نمونه",
  items: {
    rice: { name: "برنج", unit: "بوجی", plural: "بوجی", account: "حساب فرید" },
    cloth: { name: "تکه", unit: "متر", plural: "متر", account: "حساب لیلا" },
    bricks: { name: "خشت", unit: "خشت", plural: "خشت", account: "حساب حمید" },
  },
  less: "کم کردن مقدار",
  more: "زیاد کردن مقدار",
  quantity: "مقدار",
  left: "موجودی",
  was: "قبلاً",
  cash: "روزنامچه",
  noCash: "نسیه است، هنوز پولی نگرفته‌اید",
  settled: "موجودی تغییر نکرد",
  sell: "فروش نسیه",
  collect: "ثبت دریافت نقد",
  note: "نمونه رایگان است. مدیریت موجودی با کاتا گولد.",
  heading: "از گدام تا روزنامچه",
  about:
    "در حساب مشتری، جنس را از موجودی انتخاب کنید. وقتی مشتری بعداً پول می‌دهد، مبلغ را در همان حساب ثبت کنید. کاتا روزنامچه را خودکار به‌روز می‌کند.",
  questions: [
    [
      "فروش نسیه را چطور ثبت کنم؟",
      "حساب مشتری را باز کنید، «دادم» را بزنید و جنس را از موجودی انتخاب کنید. مقدار و مبلغ را ببینید و یک‌بار ثبت کنید. جنس از موجودی کم می‌شود و مبلغ به قرض مشتری اضافه می‌شود.",
    ],
    [
      "اگر مشتری بخشی از پول را حالا بدهد؟",
      "در موبایل برای یک مشتری با حساب خصوصی بل بسازید. اجناس و مبلغ نقد دریافتی را وارد کنید. پول نقد در روزنامچه و تنها باقی‌مانده در حساب مشتری ثبت می‌شود.",
    ],
    [
      "جنس را به وزن یا متر فروخته می‌توانم؟",
      "بلی. برای هر جنس واحدی مانند بوجی، متر یا کیلوگرام انتخاب کنید. مقدار را تا سه رقم اعشار وارد کنید و برای هر جنس حد کمبود موجودی را تعیین کنید.",
    ],
    [
      "مشتری چه می‌بیند؟",
      "در حساب مشترک، مشتری ثبت و بیلانس حساب را می‌بیند. موجودی و قیمت خرید اجناس در کاتای خودتان می‌ماند.",
    ],
    [
      "به کاتا گولد نیاز دارم؟",
      "همه می‌توانند این نمونه را امتحان کنند. افزودن جنس و مدیریت موجودی به کاتا گولد و اجازهٔ لازم در دفتر نیاز دارد. دفتر حساب روزمره رایگان است.",
    ],
  ],
};

const ps: typeof en = {
  title: "څومره پاتې دي؟ څومره طلب لرئ؟",
  intro: "په پور پلور یو ځل ثبت کړئ. کاټه په یو وخت کې د توکو موجودي او د پېرودونکي حساب تازه کوي.",
  start: "توکي پرانیزئ",
  ready: "په پور پلور وازمویئ",
  sold: "په پور پلور ثبت شو",
  paid: "حساب تصفیه شو",
  reset: "له سره",
  product: "د نمونې توکي",
  items: {
    rice: { name: "وریجې", unit: "بوجۍ", plural: "بوجۍ", account: "د فرید حساب" },
    cloth: { name: "ټوکر", unit: "متر", plural: "متره", account: "د لیلا حساب" },
    bricks: { name: "خښتې", unit: "خښته", plural: "خښتې", account: "د حمید حساب" },
  },
  less: "مقدار کم کړئ",
  more: "مقدار زیات کړئ",
  quantity: "مقدار",
  left: "موجودي",
  was: "مخکې",
  cash: "د نغدو کتاب",
  noCash: "په پور پلور، لا مو پیسې نه دي اخیستې",
  settled: "موجودي بدله نه شوه",
  sell: "په پور پلورل",
  collect: "نغدې پیسې ثبت کړئ",
  note: "بېلګه وړیا ده. توکي په کاټه ګولډ کې اداره کړئ.",
  heading: "له ګدامه تر ورځني دفتره",
  about:
    "د پېرودونکي په حساب کې توکي له زېرمې وټاکئ. کله چې پېرودونکی وروسته پیسې درکوي، اندازه یې په هماغه حساب کې ثبت کړئ. کاټه په خپله د نغدو کتاب تازه کوي.",
  questions: [
    [
      "په پور پلور څنګه ثبت کړم؟",
      "د پېرودونکي حساب پرانیزئ، «ور مې کړل» وټاکئ او توکي له زېرمې ورزیات کړئ. مقدار او مبلغ وګورئ او یو ځل یې ثبت کړئ. توکي له زېرمې کمېږي او مبلغ د پېرودونکي پور ته ورزیاتېږي.",
    ],
    [
      "که پېرودونکی اوس ځینې پیسې راکړي؟",
      "په موبایل کې د شخصي حساب لرونکي پېرودونکي لپاره بل جوړ کړئ. توکي او اخیستل شوې نغدې پیسې ولیکئ. د نغدو کتاب ورکړه حسابوي او یوازې پاتې مبلغ د پېرودونکي حساب ته ځي.",
    ],
    [
      "په وزن یا اوږدوالي توکي پلورلی شم؟",
      "هو. د هر توکي لپاره بوجۍ، متر یا کیلوګرام غوندې واحد وټاکئ. مقدار تر درېیو اعشاري رقمونو پورې ولیکئ او د هر توکي لپاره د کمې موجودۍ حد وټاکئ.",
    ],
    [
      "پېرودونکی څه لیدلی شي؟",
      "په ګډ حساب کې ثبت او بیلانس لیدلی شي. ستاسو د توکو موجودي او د پېر بیې یوازې ستاسو په کاټه کې پاتې کېږي.",
    ],
    [
      "کاټه ګولډ ته اړتیا لرم؟",
      "هر څوک دا بېلګه ازمویلی شي. توکي ورزیاتول او د موجودۍ اداره کاټه ګولډ او په دفتر کې لازمې اجازې غواړي. د ورځني حساب دفتر وړیا دی.",
    ],
  ],
};

export const stockCopy: Record<Lang, typeof en> = { en, fa, ps };
