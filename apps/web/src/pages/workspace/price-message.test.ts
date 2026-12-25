import assert from "node:assert/strict";
import { test } from "node:test";
import { readPriceMessage } from "./price-message";

// Nothing is known about today's rates, so the rough ones have to do.
const unknown = () => null;
const read = (message: string, reference: Parameters<typeof readPriceMessage>[2] = unknown) => {
  const { prices, unread } = readPriceMessage(message, "AFN", reference);
  return {
    prices: Object.fromEntries(
      prices.map(({ unit, count, other, buy, sell }) => [
        `${count} ${unit} in ${other}`,
        buy === sell ? buy : `${buy} ${sell}`,
      ]),
    ),
    unread,
  };
};

test("reads a board with buying and selling prices", () => {
  assert.deepEqual(
    read(`نرخ اسعار سرای شهزاده
📅 پنجشنبه ۳ جدی ۱۴۰۵  ⏰ 11:39
🇺🇸 دالر امریکایی  خرید: ۶۷٫۵۵  فروش: ۶۷٫۶۰
🇪🇺 یورو  72.20 - 72.40
🇬🇧 پوند 86.00/86.30
🇵🇰 کلدار پاکستانی 236 237
🇮🇷 تومان ۰.۲۳ ۰.۲۴
🇸🇦 ریال سعودی ۱۷.۹۷ ۱۷.۹۸
🇶🇦 ریال 18.54 18.55
🇮🇳 کلدار هندی 727
📞 0799 123 456 , +93 700 123 456`),
    {
      prices: {
        "1 USD in AFN": "67.55 67.6",
        "1 EUR in AFN": "72.2 72.4",
        "1 GBP in AFN": "86 86.3",
        "1000 PKR in AFN": "236 237",
        "1000 IRT in AFN": "0.23 0.24",
        "1 SAR in AFN": "17.97 17.98",
        "1 QAR in AFN": "18.54 18.55",
        "1000 INR in AFN": "727",
      },
      unread: [],
    },
  );
});

test("reads prices for a hundred or a thousand as such", () => {
  assert.deepEqual(
    read(`💵 صد دالر امریکایی = 6755 افغانی
💶 100 یورو = 7230 افغانی
🇵🇰 هزار کلدار پاکستانی = 236 افغانی
🇮🇷 یک هزار تومان ایرانی = 0.23 افغانی
ده هزار روپیه هند 7270 افغانی`).prices,
    {
      "1 USD in AFN": "67.55",
      "1 EUR in AFN": "72.3",
      "1000 PKR in AFN": "236",
      "1000 IRT in AFN": "0.23",
      "1000 INR in AFN": "727",
    },
  );
  // Nobody says for how many. The size of the price does.
  assert.deepEqual(read("USD 6755\nPKR 0.236\nTOMAN 2.3").prices, {
    "1 USD in AFN": "67.55",
    "1000 PKR in AFN": "236",
    "1000 IRT in AFN": "0.23",
  });
});

test("reads names above their prices, English boards and Pashto names", () => {
  assert.deepEqual(
    read(`🇺🇸 USD
Buy 67.55
Sell 67.60
🇦🇪 AED
Buy 18.39
Sell 18.41`).prices,
    { "1 USD in AFN": "67.55 67.6", "1 AED in AFN": "18.39 18.41" },
  );
  assert.deepEqual(
    read("USDAFN 67.55 67.60 ▲0.05 (+0.07%)\nEUR/AFN: 72.40 | 72.20\nTRY 1.31\nCHF 78,07").prices,
    {
      "1 USD in AFN": "67.55 67.6",
      "1 EUR in AFN": "72.2 72.4",
      "1 TRY in AFN": "1.31",
      "1 CHF in AFN": "78.07",
    },
  );
  assert.deepEqual(
    read("امریکايي ډالر اخیستل ۶۷/۵۵ خرڅول ۶۷/۶۰\nزر پاکستانۍ کلدارې ۲۳۶\nسعودي ريال ۱۷.۹۷").prices,
    { "1 USD in AFN": "67.55 67.6", "1000 PKR in AFN": "236", "1 SAR in AFN": "17.97" },
  );
});

test("reads the dollar in toman, and several prices on a line", () => {
  assert.deepEqual(
    read(`دالر به تومان 284,500 285,000
USD/IRR 284500
دالر 67.55 یورو 72.30 کلدار 236`).prices,
    {
      "1 USD in IRT": "284500 285000",
      "1 USD in AFN": "67.55",
      "1 EUR in AFN": "72.3",
      "1000 PKR in AFN": "236",
    },
  );
  assert.deepEqual(read("67.55 67.60 دالر").prices, { "1 USD in AFN": "67.55 67.6" });
  assert.deepEqual(read("دالر به تومان ۲۸۴ هزار").prices, { "1 USD in IRT": "284000" });
  assert.deepEqual(read("یک ملیون تومان 236 238\nPKR 236/237\nEUR 72/30").prices, {
    "1000 IRT in AFN": "0.236 0.238",
    "1000 PKR in AFN": "236 237",
    "1 EUR in AFN": "72.3",
  });
});

test("never takes an unlikely number for a price, and says which line it was", () => {
  assert.deepEqual(read("دالر 670.5\nدالر 1405\nیورو 72.30\nسلام دوستان\nکلدار"), {
    prices: { "1 EUR in AFN": "72.3" },
    unread: ["دالر 670.5", "دالر 1405"],
  });
  // The market's own price knows better than the rough one.
  const market = (unit: string) => (unit === "USD" ? 670 : null);
  assert.deepEqual(read("دالر 670.5", market).prices, { "1 USD in AFN": "670.5" });
  // The first of two different prices, for example cash before cheques.
  assert.deepEqual(read("دالر نقد 67.55\nدالر چک 66.10").prices, { "1 USD in AFN": "67.55" });
  assert.deepEqual(read("USD 67.55 284500").prices, { "1 USD in AFN": "67.55" });
  assert.deepEqual(read("try all our new prices today\nall 5 shops are open").prices, {});
  assert.deepEqual(read(""), { prices: {}, unread: [] });
});
