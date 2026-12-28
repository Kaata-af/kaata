import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Product } from "../inventory-model";
import { validateSizes } from "../inventory-units";
import {
  growLadder,
  ladderSizes,
  openLadder,
  shrinkLadder,
  startLadder,
  suggestedSizePrice,
} from "../size-ladder";
import { countOf, howManyText, sizeSentence, stockText } from "../stock-text";

const plain = (text: string) => text.replace(/[\u2066-\u2069]/g, "").replace(/\u00a0/g, " ");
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
assert.deepEqual(opened("بوجی"), ["بوجی", ""], "for a word of the shop's own nobody can guess");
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
assert.match(stockText("fa", { ...eggs, sizes }, 395000), /^\u2067/, "counts run from the right");
assert.match(sizeSentence("fa", sizes), /^\u2067/, "and so does the sentence");
assert.equal(plain(countOf("fa", "کیلو", 1250500)), "1,250.5 کیلو");
assert.equal(plain(countOf("en", "box", 2000)), "2 boxes");
assert.equal(plain(countOf("en", "box", 1000)), "1 box");
assert.equal(plain(countOf("en", "bottle", 4000)), "4 bottles");
assert.match(countOf("fa", "دانه", 5000), /5\u00a0دانه/, "a line never breaks inside a count");
assert.equal(plain(countOf("en", "بوجی", 2000)), "2 بوجی", "a typed name stays as it is");

// Opening what is saved gives the same ladder back, and the ends come off again.
const again = openLadder({ ...eggs, sizes }, randomUUID);
assert.deepEqual(again.steps, ["6", "30"]);
assert.deepEqual(ladderSizes(again, eggs), sizes);
assert.deepEqual(
  shrinkLadder(again, "smaller").units.map((u) => u.name),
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

console.log("size ladder: factors, sentence, prices and limits ok");
