import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Product } from "../inventory-model";
import { validateSizes } from "../inventory-units";
import {
  growLadder,
  insertUnit,
  heldSizes,
  keptSize,
  ladderSizes,
  likelyName,
  nameChoices,
  openLadder,
  removeUnit,
  startLadder,
  stepHeld,
  suggestedSizePrice,
  unevenMilli,
} from "../size-ladder";
import {
  altogetherText,
  balanceText,
  changeText,
  countOf,
  howManyText,
  say,
  sizeSentence,
  stockText,
} from "../stock-text";

const plain = (text: string) =>
  text.replace(/[\u200e\u200f\u2066-\u2069]/g, "").replace(/\u00a0/g, " ");
const eggs: Product = {
  id: randomUUID(),
  mutation_id: randomUUID(),
  revision: 1,
  status: "saved",
  kind: "product",
  name: "تخم مرغ",
  sku: "",
  unit: "کارتن",
  category: "",
  currency: "AFN",
  price_minor: 180000,
  cost_minor: 155000,
  opening_milli: 2000,
  low_milli: 1000,
  archived: false,
  on_hand_milli: 2000,
};
const unit = (name: string, price = "") => ({ id: randomUUID(), name, price });

// A product without sizes starts with its own unit and nothing to save yet.
let ladder = openLadder(eggs, randomUUID);
assert.deepEqual(
  ladder.units.map((u) => u.name),
  ["کارتن"],
);
// The setup itself opens with the question most shops answer.
const opened = (name: string) => {
  const start = startLadder({ ...eggs, unit: name }, randomUUID, ["کارتن", "پتنوس", "قطی", "دانه"]);
  assert.deepEqual(start.steps, [""]);
  return start.units.map((u) => u.name);
};
assert.deepEqual(opened("کارتن"), ["کارتن", "دانه"]);
assert.deepEqual(opened("دانه"), ["کارتن", "دانه"]);
assert.deepEqual(opened("بوتل"), ["کارتن", "بوتل"], "any other unit comes in cartons");
assert.deepEqual(opened("بوجی"), ["بوجی", "کیلو"], "but a sack is opened by the kilo");
assert.deepEqual(opened("کیلو"), ["بوجی", "کیلو"]);
assert.equal(plain(howManyText("fa", "کارتن", "دانه")), "در 1 کارتن چند دانه است؟");
assert.equal(plain(howManyText("en", "carton", "piece")), "How many pieces are in 1 carton?");
ladder = growLadder(ladder, "smaller", unit("پتنوس"));
assert.equal(ladderSizes(ladder, eggs), null, "a step without a number is not finished");
ladder = growLadder(ladder, "smaller", unit("دانه", "11"));
ladder = { ...ladder, steps: ["6", "۳۰"] };
const sizes = ladderSizes(ladder, eggs)!;
assert.deepEqual(
  sizes.map(({ name, factor, price_minor }) => [name, factor, price_minor]),
  [
    ["دانه", 1, 1100],
    ["پتنوس", 30, undefined],
    ["کارتن", 180, undefined],
  ],
  "smallest first, and the original unit keeps its price on the product",
);
assert.ok(validateSizes({ ...eggs, sizes }));
assert.equal(suggestedSizePrice(eggs, sizes, ladder.units[1].id), 30000);
assert.equal(suggestedSizePrice(eggs, sizes, ladder.units[2].id), 1000, "typed prices are ignored");

// The sentence and the stock, with English digits in every language.
assert.equal(plain(sizeSentence("fa", sizes)), "1 کارتن = 6 پتنوس = 180 دانه");
assert.equal(plain(stockText("fa", { ...eggs, sizes }, 395000)), "2 کارتن، 1 پتنوس، 5 دانه");
assert.equal(plain(stockText("fa", { ...eggs, sizes }, 0)), "0 دانه");
assert.equal(plain(countOf("fa", "کیلو", 1250500)), "1,250.5 کیلو");
assert.equal(plain(countOf("en", "box", 2000)), "2 boxes");
assert.equal(plain(countOf("en", "box", 1000)), "1 box");
assert.equal(plain(countOf("en", "bottle", 4000)), "4 bottles");
assert.match(countOf("fa", "دانه", 5000), /5\u00a0دانه/, "a line never breaks inside a count");
assert.equal(plain(countOf("en", "بوجی", 2000)), "2 بوجی", "a typed name stays as it is");

// Android 14 and older draw a line wrong as soon as its pieces have to be swapped
// (lib/bidi.ts). «− 1 پتنوس» came out as «پتنوس1 −», and a wrapped «28 دانه» as «28دانه».
// So a line tells its direction first, text of that direction stands in it without an
// isolate, and an isolate never holds a letter of it.
{
  const persian = /[\u0620-\u065f\u066e-\u06ef]/;
  const inOrder = (text: string, rtl: boolean) => {
    const bare = text.replace(/\u2066[^\u2066-\u2069]*\u2069/g, (part) => {
      assert.ok(rtl && !persian.test(part), `isolated for nothing: ${JSON.stringify(text)}`);
      return "";
    });
    assert.doesNotMatch(bare, /[\u2066-\u2069]/, `nested: ${JSON.stringify(text)}`);
    assert.match(bare, rtl ? /^[\u200f\u0620-\u06ef]/ : /^[\u200eA-Za-z]/, "its direction first");
    if (rtl) assert.doesNotMatch(bare, /[A-Za-z]/, `Latin loose in it: ${JSON.stringify(text)}`);
    // A number behind a Persian word would be drawn to its left.
    else assert.doesNotMatch(bare, /[\u0620-\u06ef][^A-Za-z\u200e]*\d/, JSON.stringify(text));
  };
  const latin = sizes.map((size, i) => ({ ...size, name: ["piece", "tray", "carton"][i] }));
  const all: Product[] = [
    { ...eggs, sizes },
    { ...eggs, unit: "carton", sizes: latin },
    { ...eggs, unit: "دانه" },
  ];
  for (const goods of all)
    for (const locale of ["fa", "ps", "en"] as const) {
      const rtl = locale !== "en";
      const change = (delta_milli: number) =>
        changeText(locale, goods, {
          kind: "adjustment",
          id: randomUUID(),
          product_id: eggs.id,
          date: "2026-12-28",
          note: "",
          delta_milli,
          source_milli: 1000,
          size: goods.sizes?.[1].name,
          status: "saved",
        });
      inOrder(change(-30000), rtl);
      inOrder(change(30000), rtl);
      if (goods.sizes === sizes) assert.equal(plain(change(-30000)), "− 1 پتنوس");
      inOrder(balanceText(locale, goods, 418000), rtl);
      inOrder(balanceText(locale, goods, -418000), rtl);
      inOrder(altogetherText(locale, { ...goods, on_hand_milli: 418000 }).trim(), rtl);
      if (goods.sizes) {
        inOrder(sizeSentence(locale, goods.sizes), rtl);
        inOrder(say(locale, "dayEnd", { count: stockText(locale, goods, 418000) }), rtl);
      }
    }
}

// An English phone with Dari units showed "دانه19 ,1 کارتن". Between left-to-right marks
// each number belongs to the unit behind it, and every Dari word is turned by itself.
{
  const goods = {
    ...eggs,
    unit: "دانه",
    sizes: [
      { id: randomUUID(), name: "دانه", factor: 1 },
      { id: randomUUID(), name: "کارتن", factor: 180 },
    ],
  };
  const mark = "\u200e";
  assert.equal(
    stockText("en", goods, 199000),
    `${mark}${mark}1\u00a0کارتن${mark}, ${mark}19\u00a0دانه${mark}${mark}`,
  );
  assert.equal(plain(balanceText("en", goods, -199000)), "Below zero 1 کارتن, 19 دانه");
}

// Opening what is saved gives the same ladder back, and the ends come off again.
const again = openLadder({ ...eggs, sizes }, randomUUID);
assert.deepEqual(again.steps, ["6", "30"]);
assert.deepEqual(ladderSizes(again, eggs), sizes);
assert.deepEqual(
  removeUnit(again, 2).units.map((u) => u.name),
  ["کارتن", "پتنوس"],
);

// A larger unit above the original one.
const soap = { ...eggs, unit: "دانه", opening_milli: 7000 };
let up = growLadder(openLadder(soap, randomUUID), "bigger", unit("قطی"));
up = { ...up, steps: ["48"] };
assert.deepEqual(
  ladderSizes(up, soap)!.map((s) => s.factor),
  [1, 48],
);

// Refused: one of a kind, two of a name, no whole pieces in the opening stock.
for (const steps of [["1"], ["0"], ["2.5"], ["-3"], ["1000001"], [" "]])
  assert.equal(ladderSizes({ ...up, steps }, soap), null, steps[0]);
assert.equal(ladderSizes({ ...up, units: [unit("دانه"), up.units[1]] }, soap), null);
assert.equal(ladderSizes(up, { ...soap, opening_milli: 500 }), null);

// What was sold in a size holds it, and every size above the one that it is made of.
const [pc, tr, ct] = [randomUUID(), randomUUID(), randomUUID()];
const sized: Product = {
  ...eggs,
  opening_milli: 0,
  on_hand_milli: 0,
  sizes: [
    { id: pc, name: "دانه", factor: 1 },
    { id: tr, name: "پتنوس", factor: 30 },
    { id: ct, name: "کارتن", factor: 180 },
  ],
};
const moved = (size_id?: string, source_milli = 1000) => ({
  product_id: eggs.id,
  size_id,
  source_milli,
  delta_milli: -source_milli,
});
assert.equal(heldSizes(eggs, [moved()]).size, 0, "before the first size nothing is fixed");
assert.equal(heldSizes(sized, []).size, 0);
assert.deepEqual([...heldSizes({ ...sized, opening_milli: 1000 }, [])], [ct]);
assert.deepEqual([...heldSizes(sized, [moved(tr)])].sort(), [ct, tr].sort());
assert.deepEqual([...heldSizes(sized, [moved()])], [ct]);
// Without the Daybook nobody sees the sales, but there is stock.
assert.deepEqual([...heldSizes({ ...sized, on_hand_milli: 360000 }, [])], [ct]);
assert.deepEqual([...heldSizes({ ...sized, on_hand_milli: -5000 }, [])], [ct]);
// The server remembers a sale that was deleted since, so a size it has seen always stays.
const none: ReadonlySet<string> = new Set();
const [, trays] = sized.sizes!;
assert.equal(keptSize({ ...sized, revision: 1, status: "saved" }, none, tr), trays);
assert.equal(
  keptSize({ ...sized, revision: 1, status: "pending", server: sized }, none, tr),
  trays,
);
assert.equal(
  keptSize({ ...sized, revision: 1, status: "pending", server: eggs }, none, tr),
  undefined,
  "a size that was never sent leaves no trace",
);
assert.equal(keptSize({ ...sized, status: "pending" }, new Set([tr]), tr), trays);
assert.equal(keptSize({ ...sized, revision: 1, status: "saved" }, none, "new"), undefined);
const open = openLadder(sized, randomUUID);
const held = heldSizes(sized, [moved()]);
assert.deepEqual([stepHeld(open, held, 0), stepHeld(open, held, 1)], [true, true]);
const larger = growLadder(open, "bigger", unit("بوجی"));
assert.equal(stepHeld(larger, held, 0), false, "a new bigger size is still free");
larger.steps[0] = "10";
assert.equal(ladderSizes(larger, sized)?.at(-1)?.factor, 1800);
// Taking a sold size away keeps it for the old bills.
const wide: Product = { ...sized, unit: "دانه", opening_milli: 0 };
const without = removeUnit(openLadder(wide, randomUUID), 0, wide.sizes![2]);
assert.deepEqual(
  ladderSizes(without, wide)?.map((s) => [s.name, s.retired]),
  [
    ["دانه", undefined],
    ["پتنوس", undefined],
    ["کارتن", true],
  ],
);
// One in the middle goes too. Its neighbours keep what they hold, and so do old bills.
const middle = removeUnit(openLadder(wide, randomUUID), 1, wide.sizes![1]);
assert.deepEqual(middle.steps, ["180"]);
assert.deepEqual(
  ladderSizes(middle, wide)?.map((s) => [s.name, s.factor, s.retired]),
  [
    ["دانه", 1, undefined],
    ["کارتن", 180, undefined],
    ["پتنوس", 30, true],
  ],
);
// A saved unit goes while a new one stands beside it: the carton still holds 180.
const beside = removeUnit(insertUnit(openLadder(wide, randomUUID), 0, unit("قطی")), 2);
assert.deepEqual([beside.steps, beside.units[1].within], [["", ""], { count: "180" }]);

// The likely name for a new unit, from large to small.
const order = ["کارتن", "پتنوس", "قطی", "دانه"];
const likely = (above: string | undefined, below: string | undefined, ...taken: string[]) =>
  likelyName(above, below, taken, order);
assert.equal(likely("کارتن", "دانه"), "پتنوس");
assert.equal(likely("کارتن", "دانه", "پتنوس"), "قطی");
assert.equal(likely("پتنوس", "دانه"), "قطی");
assert.equal(likely(undefined, "قطی"), "کارتن", "a pack comes in cartons, not in trays");
assert.equal(likely(undefined, "بوتل"), "کارتن");
assert.equal(likely("بوتل", undefined), "دانه", "nothing larger below a bottle");
assert.equal(likely(undefined, "کارتن"), "", "nobody knows what comes above a carton");
assert.equal(likely("دانه", undefined), "");
assert.equal(likely("بوجی", undefined), "کیلو");
assert.equal(likely(undefined, "کیلو"), "بوجی");
for (const [above, below] of [
  ["بوجی", "کیلو"],
  ["کارتن", "کیلو"],
  ["کیلو", undefined],
  [undefined, "بوجی"],
])
  assert.equal(likely(above, below), "", `${above} ${below}`);
assert.deepEqual(nameChoices(["کارتن", "دانه"], order), ["پتنوس", "قطی"]);
assert.deepEqual(nameChoices(["کیلو"], order), ["بوجی", ...order]);

// 2.5 cartons are 15 trays of a carton of 6, and no whole number of a carton of 7.
const half = (step: string) => {
  const next = growLadder(openLadder(eggs, randomUUID), "smaller", unit("پتنوس"));
  next.steps[0] = step;
  return unevenMilli(next, eggs, [moved(undefined, 2500)]);
};
assert.equal(half("6"), undefined);
assert.equal(half("7"), 2500);
assert.equal(half(""), undefined);
{
  // The same for somebody who sees what is left and not what was sold.
  const next = growLadder(openLadder(eggs, randomUUID), "smaller", unit("پتنوس"));
  next.steps[0] = "7";
  assert.equal(unevenMilli(next, { ...eggs, on_hand_milli: 2500 }, []), 2500);
}

console.log("size ladder: factors, sentence, prices and limits ok");
